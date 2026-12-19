"use strict";

// No device qualification, signal or photo. Both actions serialize on the same
// request key. Resolve may only return the existing order or close an unused key.
module.exports = async function directExperience(action, event, deps) {
  const { activeBusinessCaller, activeVerificationPhotoCaller, positiveDatabaseId, executeSql, sqlText, fail } = deps;
  const resolve = action === "resolveDirectExperience";
  const caller = resolve ? await activeVerificationPhotoCaller() : await activeBusinessCaller(event);
  if (caller.role !== "teacher" || !caller.teacherId
      || (!resolve && String(event.teacherId) !== String(caller.teacherId))) {
    fail("只能由当前老师本人办理体验核销。", "FORBIDDEN");
  }
  const key = String(event.clientRequestId || "");
  const store = positiveDatabaseId(resolve ? event.storeId : caller.storeId, "门店");
  const teacher = positiveDatabaseId(caller.teacherId, "老师");
  const actor = positiveDatabaseId(caller.staffId, "账号");
  if (!/^dx:[A-Za-z0-9_-]{12,60}$/.test(key)) fail("核销编号无效。", "DIRECT_INVALID");
  let args = "NULL,NULL,NULL,NULL";
  if (!resolve) {
    const code = String(event.customerCode || "").trim();
    const note = String(event.message || "").trim();
    if (event.verificationType !== "EXPERIENCE" || event.experienceMode !== "DIRECT"
        || !code || code.length > 96 || note.length > 500 || !Number.isInteger(event.unitCount)
        || event.unitCount < 1 || event.unitCount > 9 || event.faceRequestId || event.faceEvidenceToken
        || event.authorizationToken || event.qualificationToken || event.deviceId || event.deviceResult) {
      fail("请确认客户、体验项目和 1 至 9 次的体验次数。", "DIRECT_INVALID");
    }
    args = `${sqlText(code)},${positiveDatabaseId(event.productId, "项目")}::bigint,${event.unitCount},${sqlText(note)}`;
  }
  let result;
  try {
    const rows = await executeSql(`SELECT public.direct_experience_v120(
      ${actor}::bigint,${teacher}::bigint,${store}::bigint,${sqlText(key)},${resolve ? "TRUE" : "FALSE"},${args}) AS receipt`);
    const value = rows[0]?.receipt;
    result = typeof value === "string" ? JSON.parse(value) : value;
  } catch (error) {
    const messages = {
      DIRECT_QUOTA: "老师可用体验次数不足，部分次数可能正在扫码使用。",
      DIRECT_CUSTOMER: "客户已转店或封存，请重新选择客户。",
      DIRECT_PRODUCT: "体验项目已停用，请重新选择项目。",
      DIRECT_STORE: "门店已停用，请重新选择门店。",
      DIRECT_FORBIDDEN: "当前老师账号无法办理体验核销。",
      DIRECT_CONFLICT: "核销编号与原申请不一致，请核对原工单。"
    };
    for (const [code, message] of Object.entries(messages)) {
      if (String(error?.message || "").includes(code)) fail(message, code);
    }
    fail("暂时无法确认体验核销结果，请稍后再试。", "DIRECT_UNKNOWN");
  }
  if (result?.closed === true) return { ok: true, closed: true, clientRequestId: key };
  if (result?.complete !== true || result.recordStatus !== "APPROVED" || result.verificationType !== "EXPERIENCE" || !result.verificationCode
      || !result.verificationId || (!resolve && result.unitCount !== event.unitCount)) {
    fail("正在确认原核销结果，请勿重复办理。", "DIRECT_UNKNOWN");
  }
  return { ok: true, ...result, experienceMode: "DIRECT", clientRequestId: key };
};
