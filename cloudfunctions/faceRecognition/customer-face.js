"use strict";

// A photo and its 1:1 face identity move together. Completion receipts keep
// retries safe and retain earlier private resources used by historical orders.
const crypto = require("node:crypto");
const version = row => crypto.createHash("sha256").update(JSON.stringify([
  row.face_person_id || "", row.profile_photo_file_id || ""
])).digest("hex");

module.exports = function customerFaceService(d) {
  const q = d.sqlText;
  async function target(event) {
    const caller = await d.activeCaller();
    const code = d.customerCode(event);
    const rows = await d.executeSql(`SELECT c.id, c.customer_code, c.customer_name,
      c.customer_status, c.created_store_id, c.face_person_id, c.profile_photo_file_id
      FROM public.customers c WHERE c.customer_code = ${q(code)}
        ${d.scope(caller, "c")} LIMIT 1`);
    if (!rows[0]) d.fail("无权为该客户补录或替换照片。", "CUSTOMER_NOT_FOUND");
    if (rows[0].customer_status !== "ACTIVE") d.fail("非活跃状态，无法修改", "CUSTOMER_INACTIVE");
    return { caller, row: rows[0] };
  }
  async function receipt(row, key) {
    return (await d.executeSql(`SELECT * FROM public.customer_face_enrollment_receipts
      WHERE customer_id = ${q(row.id)}::bigint AND client_request_id = ${q(key)} LIMIT 1`))[0];
  }
  function response(row, saved, replay = false) {
    return { ok: true, completed: true, customerCode: row.customer_code,
      replaced: saved.enrollment_kind === "REPLACE", idempotentReplay: replay };
  }
  function check(row, caller, saved, digest) {
    if (String(saved.actor_account_id) !== String(caller.staffId) || saved.image_sha256 !== digest) {
      d.fail("本次请求已用于另一张照片，请重新核对客户。", "FACE_REQUEST_CONFLICT");
    }
    return response(row, saved, true);
  }
  async function get(event) {
    const { caller, row } = await target(event);
    const key = event.clientRequestId ? d.requestKey(event.clientRequestId) : "";
    const saved = key ? await receipt(row, key) : null;
    return { ok: true, customerCode: row.customer_code, customerName: row.customer_name,
      hasProfilePhoto: Boolean(row.profile_photo_file_id), enrolled: Boolean(row.face_person_id && row.profile_photo_file_id),
      faceVersion: version(row), requestCompleted: Boolean(saved && String(saved.actor_account_id) === String(caller.staffId)) };
  }
  async function save(event) {
    const { caller, row } = await target(event);
    if (event.consent !== true) d.fail("请先取得客户对照片和人脸采集的明确授权。", "CONSENT_REQUIRED");
    const key = d.requestKey(event.clientRequestId);
    if (!key) d.fail("缺少本次照片请求编号。", "BAD_REQUEST");
    const image = d.cleanImage(event.imageBase64);
    const digest = crypto.createHash("sha256").update(image.buffer).digest("hex");
    const previous = await receipt(row, key);
    if (previous) return check(row, caller, previous, digest);
    if (event.expectedFaceVersion !== version(row)) d.fail("客户照片已发生变化，请重新读取后再拍摄。", "FACE_PROFILE_CHANGED");
    // Different attempts own different resources, even with the same request ID.
    const personId = `CF-${crypto.randomBytes(14).toString("hex").toUpperCase()}`;
    const api = d.faceClient();
    let photo, attempted = false, writeAttempted = false;
    try {
      await d.inspectFaceImage(api, image.base64);
      await d.inspectLiveness(api, image.base64);
      attempted = true;
      const face = await api.CreatePerson({ GroupId: d.required("FACE_GROUP_ID"), PersonId: personId,
        PersonName: row.customer_name, Image: image.base64, UniquePersonControl: 0, QualityControl: 3, NeedRotateDetection: 0 });
      if (!face?.FaceId) d.fail("照片人脸录入未完成，请重新拍摄。", "FACE_ENROLLMENT_INCOMPLETE");
      photo = await d.uploadPhoto(row.created_store_id, personId, image.buffer);
      // Recheck the current role, customer relationship and store before writing.
      const fresh = await target(event);
      if (String(fresh.caller.staffId) !== String(caller.staffId)) d.fail("登录身份已变化，请重新进入客户主页。", "FORBIDDEN");
      writeAttempted = true;
      const written = await d.executeSql(`WITH changed AS (
        UPDATE public.customers AS c SET face_person_id = ${q(personId)},
          profile_photo_file_id = ${q(photo.reference)}, updated_at = CLOCK_TIMESTAMP()
        WHERE c.id = ${q(row.id)}::bigint ${d.scope(fresh.caller, "c")}
          AND c.customer_status = 'ACTIVE' AND c.created_store_id = ${q(row.created_store_id)}::bigint
          AND COALESCE(c.face_person_id, '') = ${q(row.face_person_id || "")}
          AND COALESCE(c.profile_photo_file_id, '') = ${q(row.profile_photo_file_id || "")}
          AND EXISTS (SELECT 1 FROM public.staff_accounts actor
            WHERE actor.id = ${q(caller.staffId)}::bigint AND actor.auth_uid = ${q(caller.uid)}
              AND actor.role_code = ${q(caller.role)} AND actor.account_status = 'ACTIVE')
        RETURNING c.id
      ) INSERT INTO public.customer_face_enrollment_receipts
        (customer_id, actor_account_id, client_request_id, image_sha256, enrollment_kind,
         previous_face_person_id, previous_photo_reference, new_face_person_id, new_photo_reference)
      SELECT id, ${q(caller.staffId)}::bigint, ${q(key)}, ${q(digest)},
        ${q(row.face_person_id || row.profile_photo_file_id ? "REPLACE" : "INITIAL")},
        ${row.face_person_id ? q(row.face_person_id) : "NULL"},
        ${row.profile_photo_file_id ? q(row.profile_photo_file_id) : "NULL"},
        ${q(personId)}, ${q(photo.reference)} FROM changed RETURNING *`);
      // RETURNING belongs to the atomic write. Zero rows proves this attempt wrote nothing.
      if (!Array.isArray(written)) throw new Error("Invalid photo write response");
      if (written.length === 0) {
        // A duplicate in-flight request can lose the row race after its twin committed.
        const committed = await receipt(row, key);
        if (committed) {
          const replay = check(row, caller, committed, digest);
          if (committed.new_face_person_id !== personId) {
            if (photo) await d.deletePhoto(photo).catch(() => {});
            if (attempted) await d.deletePerson(api, "", personId).catch(() => {});
          }
          return replay;
        }
        writeAttempted = false;
        let name = "";
        try {
          const operators = await d.executeSql(`SELECT op_actor.staff_name AS actor_name
            FROM public.customer_face_enrollment_receipts r
            JOIN public.customers c ON c.id=r.customer_id
            JOIN public.staff_accounts op_actor ON op_actor.id=r.actor_account_id
            WHERE c.id=${q(row.id)}::bigint AND c.customer_status='ACTIVE' ${d.scope(fresh.caller, "c")}
              AND r.new_face_person_id=c.face_person_id AND r.new_photo_reference=c.profile_photo_file_id
            ORDER BY r.created_at DESC LIMIT 1`);
          name = String(operators[0]?.actor_name || "").trim();
        } catch (_) { /* The proven conflict remains definitive if its display name cannot be read. */ }
        d.fail(name ? `${name}刚刚更新了照片，请稍后再试` : "客户照片或所属门店已变化，请稍后再试", "FACE_PROFILE_CHANGED");
      }
      const saved = written[0];
      check(row, caller, saved, digest);
      return response(row, saved, saved.new_face_person_id !== personId);
    } catch (error) {
      if (writeAttempted) {
        try { const saved = await receipt(row, key); if (saved) return check(row, caller, saved, digest); }
        catch (_) { /* Keep resources if the authoritative result is uncertain. */ }
        error.code = "FACE_SAVE_RESULT_UNCERTAIN";
        error.message = "照片保存结果需要核对，请点重新核对；原档案不会被删除。";
      } else {
        if (photo) await d.deletePhoto(photo).catch(() => {});
        if (attempted) await d.deletePerson(api, "", personId).catch(() => {});
      }
      throw error;
    }
  }
  return { get, save };
};
module.exports.version = version;
