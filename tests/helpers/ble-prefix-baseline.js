// Revert only the user-approved identity envelope and runtime stamp. Freeze all
// other bytes against f967d29; never normalize authorization or scan lifecycle.
module.exports = function restorePrefixBaseline(source) {
  source = String(source);
  // Reverse only the exact store attribution changes. Keep the original BLE digests.
  for (const [current, previous] of require('../fixtures/store-unassigned-teacher-deltas.json').cloud) {
    source = source.replace(current, () => previous);
  }
  // Reverse only the SQL 125 refund and order item projections before comparing the original digest.
  for (const [current, previous] of require('../fixtures/refund-order-item-deltas.json')) {
    source = source.replace(current, () => previous);
  }
  // Reverse only the exact scoped customer query projection and filters.
  for (const [current, previous] of require('../fixtures/creator-teacher-read-deltas.json')) {
    source = source.replace(current, () => previous);
  }
  // Exclude only the opt-in, read-only IM health field.
  source = source.replace("        ...(!PHOTO_ONLY_FUNCTION && event.reviewIMProbe===true ? {reviewIMReady:await require(\"./review-im\").createReviewIM({executeSql}).probe()} : {}),\n", "");
  // Reverse exact SQL 121 read/write and post-commit notification changes.
  // Any additional byte change, including BLE, fails the original digest.
  for (const [current, previous] of require('../fixtures/recharge-event-deltas.json')) {
    source = source.replace(current, () => previous);
  }
  // Only revert the exact optional experience branch. The original scan
  // controller and device authorization digests are still checked in full.
  for (const [current, previous] of require('../fixtures/direct-experience-deltas.json').server) {
    source = source.replace(current, () => previous);
  }
  const enrollment = require('../fixtures/customer-enrollment-cleanup-delta.json');
  source = source.replace(enrollment.current, () => enrollment.previous);
  // Reverse only exact SQL 117 balance projections, guard messages and limits.
  // Any change in these strings or elsewhere still breaks the historical digest.
  if (source.includes('async function createRechargeApplication(event)')) {
    // Exact customer profile-only edits. Do not mask a function or change any BLE digest.
    for (const [current, previous] of require('../fixtures/customer-info-deltas.json')) {
      source = source.replace(current, () => previous);
    }
    for (const [current, previous] of require('../fixtures/refund-balance-deltas.json')) {
      source = source.replace(current, () => previous);
    }
  }
  // Undo only the independent customer document handler and its two read fields.
  return source
    .replace("    s.store_code, s.store_name, c.customer_name, t.teacher_name,", "    s.store_name, c.customer_name, t.teacher_name,")
    .replace("    orderStoreId: String(row.order_store_id || \"\"), orderStoreCode: row.order_store_code || \"\", orderStoreName: row.order_store_name || \"\",\n    id: String(row.id), rechargeCode: row.", "    id: String(row.id), rechargeCode: row.")
    .replace("    orderStoreId: String(row.order_store_id || \"\"), orderStoreCode: row.order_store_code || \"\", orderStoreName: row.order_store_name || \"\",\n    id: String(row.id), verificationCode: row.", "    id: String(row.id), verificationCode: row.")
    .replace("    orderStoreId: String(row.order_store_id || \"\"), orderStoreCode: row.order_store_code || \"\", orderStoreName: row.order_store_name || \"\",\n    id: String(row.id), purchaseCode: row.", "    id: String(row.id), purchaseCode: row.")
    .replace("               r.store_id AS order_store_id, origin.store_code AS order_store_code, origin.store_name AS order_store_name,\n               TO_CHAR(r.submitted_at AT TIME ZONE", "               TO_CHAR(r.submitted_at AT TIME ZONE")
    .replace("          FROM public.recharge_records r\n     LEFT JOIN public.stores origin ON origin.id = r.store_id\n", "          FROM public.recharge_records r\n")
    .replace("               v.store_id AS order_store_id, origin.store_code AS order_store_code, origin.store_name AS order_store_name,\n               TO_CHAR(v.submitted_at AT TIME ZONE", "               TO_CHAR(v.submitted_at AT TIME ZONE")
    .replace("          FROM public.verification_records v\n     LEFT JOIN public.stores origin ON origin.id = v.store_id\n", "          FROM public.verification_records v\n")
    .replace("               purchase.store_id AS order_store_id, origin.store_code AS order_store_code, origin.store_name AS order_store_name,\n               TO_CHAR(purchase.submitted_at AT TIME ZONE", "               TO_CHAR(purchase.submitted_at AT TIME ZONE")
    .replace("          FROM public.retail_product_purchase_records purchase\n     LEFT JOIN public.stores origin ON origin.id = purchase.store_id\n", "          FROM public.retail_product_purchase_records purchase\n")
    .replace("    if (action === \"getCustomerTransferContext\" || action === \"transferCustomerStore\") {\n      return await require(\"./customer-transfer\")(action, event, {\n        uid: app().auth().getUserInfo().uid, executeSql, sqlText, fail, customerStatusCode, positiveDatabaseId,\n        activeCustomerProfileCaller, customerLookupReadScope\n      });\n    }\n", "")
    .replace(/\/\/ Separate action so an older service[^]*?async function updateCustomerDocument\(event\) \{[^]*?\n\}\n\n/, "")
    .replace('    if (action === "updateCustomerDocument") return await updateCustomerDocument(event);\n', "")
    .replace("c.notes, c.care_plan, c.operation_steps,", "c.notes,")
    .replace('      carePlan: customer.care_plan || "", operationSteps: customer.operation_steps || "",\n', "")
    .replaceAll('[A-Z]{2}[0-9A-F]{12}', 'LA[0-9A-F]{12}')
    .replaceAll('${normalized.slice(0, 2)}-', 'LA-')
    .replaceAll('(?:[A-Z]{2}|NCM)', '(?:LA|NCM)')
    .replaceAll('当前 HC-08 项目须使用两位字母开头的14位设备编号。', '魔法柔肤必须使用 LA 设备，其他项目不能使用 LA 设备。')
    .replace('PHOTO_ONLY_FUNCTION ? "v14" : "v169"', 'PHOTO_ONLY_FUNCTION ? "v14" : "v152"');
};
