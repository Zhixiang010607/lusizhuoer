"use strict";

// Synchronous enrollment with immutable completion receipts. Failed/uncertain
// writes never remove a committed face or a prior enrollment photo.
const crypto = require("node:crypto");

module.exports = function teacherFaceService(d) {
  const q = d.sqlText;
  async function target(event, mutate = false, hqOnly = false) {
    const uid = d.currentUid();
    if (!uid) d.fail("请先登录。", "UNAUTHENTICATED");
    const id = String(event.teacherId || "");
    if (id && !/^[1-9]\d{0,17}$/.test(id)) d.fail("老师编号无效。", "BAD_REQUEST");
    const rows = await d.executeSql(`SELECT t.id AS teacher_id, t.teacher_name,
      t.staff_account_id, t.teacher_status, a.account_status,
      actor.id AS actor_id, actor.role_code AS actor_role,
      p.id AS profile_id, p.face_person_id, p.profile_photo_file_id,
      p.updated_at, p.created_at, p.replacement_count
      FROM public.staff_accounts actor
      JOIN public.teachers t ON ${id ? `t.id = ${q(id)}::bigint` : "t.staff_account_id = actor.id"}
      JOIN public.staff_accounts a ON a.id = t.staff_account_id AND a.role_code = 'teacher'
      LEFT JOIN public.teacher_attendance_face_profiles p ON p.teacher_id = t.id AND p.staff_account_id = a.id
      WHERE actor.auth_uid = ${q(uid)} AND actor.account_status = 'ACTIVE'
        AND (actor.role_code = 'hq' OR (actor.role_code = 'teacher' AND actor.id = t.staff_account_id))
      LIMIT 1`);
    const row = rows[0];
    if (!row || (hqOnly && row.actor_role !== "hq")) d.fail("仅本人和总部可查看该老师的人脸档案。", "FORBIDDEN");
    if ((mutate || row.actor_role === "teacher") && (row.teacher_status !== "ACTIVE" || row.account_status !== "ACTIVE")) {
      d.fail("封存老师不能录入或更新人脸。", "ARCHIVED");
    }
    return row;
  }
  async function readReceipt(row, key) {
    return (await d.executeSql(`SELECT * FROM public.teacher_face_enrollment_receipts
      WHERE teacher_id = ${q(row.teacher_id)}::bigint AND client_request_id = ${q(key)} LIMIT 1`))[0];
  }
  function result(row, receipt, replay = false) {
    return { ok: true, teacherId: String(row.teacher_id), attendanceFaceEnrolled: true,
      replaced: receipt.enrollment_kind === "REPLACE", idempotent: replay, updatedAt: receipt.created_at };
  }
  function checkReceipt(row, receipt, digest) {
    if (String(receipt.actor_account_id) !== String(row.actor_id) || receipt.image_sha256 !== digest) {
      d.fail("这笔请求对应另一张照片，请刷新档案后重新拍摄。", "FACE_REQUEST_CONFLICT");
    }
    return result(row, receipt, true);
  }
  async function get(event) {
    const row = await target(event);
    const receipt = event.clientRequestId ? await readReceipt(row, d.requestKey(event.clientRequestId)) : null;
    const requestCompleted = Boolean(receipt && String(receipt.actor_account_id) === String(row.actor_id));
    if (!row.profile_id) return { ok: true, enrolled: false, teacherId: String(row.teacher_id), photoUrl: "", updatedAt: "", requestCompleted };
    const profile = { ok: true, enrolled: true, teacherId: String(row.teacher_id),
      photoUrl: "", expiresIn: 120, requestCompleted,
      updatedAt: row.updated_at || row.created_at, replacementCount: Number(row.replacement_count || 0) };
    try { profile.photoUrl = await d.signPhoto(row.profile_photo_file_id); }
    catch (_) { profile.photoError = "档案已录入，照片暂时无法读取，请重新读取。"; }
    return profile;
  }
  async function save(event, { hqOnly = false } = {}) {
    const row = await target(event, true, hqOnly);
    if (event.consent !== true) d.fail("请先同意录入并保存本人的人脸档案。", "CONSENT_REQUIRED");
    if (!event.clientRequestId) d.fail("缺少本次录入请求编号。", "BAD_REQUEST");
    const key = d.requestKey(event.clientRequestId);
    const image = d.cleanImage(event.imageBase64);
    const digest = crypto.createHash("sha256").update(image.buffer).digest("hex");
    const previous = await readReceipt(row, key);
    if (previous) return checkReceipt(row, previous, digest);
    // Each attempt owns its external resources, including concurrent retries.
    const personId = `ATS-${crypto.randomBytes(14).toString("hex").toUpperCase()}`;
    const api = d.faceClient();
    let photo, personAttempted = false, writeAttempted = false;
    try {
      const quality = await d.inspectFaceImage(api, image.base64);
      const live = await d.inspectLiveness(api, image.base64);
      personAttempted = true;
      const face = await api.CreatePerson({ GroupId: d.required("FACE_GROUP_ID"), PersonId: personId,
        PersonName: row.teacher_name, Image: image.base64, UniquePersonControl: 0, QualityControl: 3, NeedRotateDetection: 0 });
      if (!face?.FaceId) d.fail("人脸录入未完成，请重新拍照。", "FACE_ENROLLMENT_INCOMPLETE");
      photo = await d.uploadAttendancePhoto(personId, image.buffer);
      const kind = row.profile_id ? "REPLACE" : "INITIAL";
      const actorId = `${q(row.actor_id)}::bigint`, teacherId = `${q(row.teacher_id)}::bigint`;
      const fields = `${q(personId)}, ${q(face.FaceId)}, ${q(photo.reference)}, ${actorId}, CLOCK_TIMESTAMP(),
        ${Number(quality.qualityScore)}::numeric, ${live.score === null ? "NULL" : Number(live.score)}, ${q(face.RequestId || quality.requestId || "")}`;
      const matching = row.profile_id
        ? `p.face_person_id = ${q(row.face_person_id)}` : "p.id IS NULL";
      const changed = row.profile_id
        ? `UPDATE public.teacher_attendance_face_profiles p SET
          (face_person_id, face_id, profile_photo_file_id, enrolled_by_account_id, consent_at, quality_score, liveness_score, face_request_id)
          = (${fields}), replacement_count = p.replacement_count + 1
          FROM target WHERE p.id = target.profile_id AND p.face_person_id = ${q(row.face_person_id)} RETURNING p.*`
        : `INSERT INTO public.teacher_attendance_face_profiles
          (teacher_id, staff_account_id, face_person_id, face_id, profile_photo_file_id,
           enrolled_by_account_id, consent_at, quality_score, liveness_score, face_request_id)
          SELECT target.teacher_id, target.staff_account_id, ${fields} FROM target
          ON CONFLICT (teacher_id) DO NOTHING RETURNING *`;
      writeAttempted = true;
      await d.executeSql(`WITH target AS (
        SELECT t.id AS teacher_id, t.staff_account_id, p.id AS profile_id FROM public.teachers t
        JOIN public.staff_accounts a ON a.id = t.staff_account_id AND a.role_code = 'teacher'
        JOIN public.staff_accounts actor ON actor.id = ${actorId} AND actor.auth_uid = ${q(d.currentUid())}
        LEFT JOIN public.teacher_attendance_face_profiles p ON p.teacher_id = t.id
        WHERE t.id = ${teacherId} AND t.teacher_status = 'ACTIVE' AND a.account_status = 'ACTIVE'
          AND actor.account_status = 'ACTIVE'
          AND (actor.role_code = 'hq' OR (actor.role_code = 'teacher' AND actor.id = t.staff_account_id))
          AND ${matching} FOR UPDATE OF t
      ), changed AS (${changed})
      INSERT INTO public.teacher_face_enrollment_receipts
        (teacher_id, staff_account_id, actor_account_id, client_request_id, image_sha256, enrollment_kind,
         previous_face_person_id, previous_photo_reference, new_face_person_id, new_photo_reference)
      SELECT teacher_id, staff_account_id, ${actorId}, ${q(key)}, ${q(digest)}, ${q(kind)},
        ${row.face_person_id ? q(row.face_person_id) : "NULL"},
        ${row.profile_photo_file_id ? q(row.profile_photo_file_id) : "NULL"}, ${q(personId)}, ${q(photo.reference)} FROM changed`);
      const receipt = await readReceipt(row, key);
      if (!receipt) d.fail("档案已发生变化，请刷新后重新核对。", "FACE_PROFILE_CHANGED");
      checkReceipt(row, receipt, digest);
      return result(row, receipt, receipt.new_face_person_id !== personId);
    } catch (error) {
      if (writeAttempted) {
        // A database transport failure may follow a successful commit.
        try { const receipt = await readReceipt(row, key); if (receipt) return checkReceipt(row, receipt, digest); }
        catch (_) { /* Preserve all resources if the authoritative read is uncertain. */ }
        error.code = "FACE_SAVE_RESULT_UNCERTAIN";
        error.message = "录入结果需要核对，请保留本次照片并重新核对；不要重复新建档案。";
      } else {
        if (photo) await d.deleteAttendancePhoto(photo).catch(() => {});
        if (personAttempted) await d.deleteFacePerson(api, "", personId).catch(() => {});
      }
      throw error;
    }
  }
  return { get, save, target };
};
