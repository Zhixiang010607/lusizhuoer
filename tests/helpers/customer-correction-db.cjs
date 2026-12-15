"use strict";
// Disposable PostgreSQL only. Use actual list/profile queries with real trigger-backed orders.
const vm = require("node:vm");
const assert = require("node:assert/strict");
module.exports = async function ({ query, check, main, child, ownerB, hq, portal, summary, staff, stats, slice }) {
  const copy = value => JSON.parse(JSON.stringify(value));
  const customerCode = "QA-C-1";
  const original = { customerName: "合成客户一", birthDate: "1990-01-01" };
  const changed = { customerName: "修正示例", birthDate: "2000-02-29" };
  const edit = (api, before, after, extra = {}) => api.exports.main({
    action: "correctCustomerInfo", customerCode, expectedStoreId: "1",
    expectedName: before.customerName, expectedBirthDate: before.birthDate, ...after, ...extra
  });
  // Reuse the HQ and store product projection. The fixture already has both tables.
  stats.requireRetailProductPurchaseSchema = async () => {};
  stats.hasRechargeProductGiftSchema = async () => true;
  vm.runInContext(slice(staff, "function numericId(", "function storeInputFromEvent(") +
    slice(staff, "function requireReviewer(", "function requireStore(") +
    slice(staff, "async function listRetailProductPurchaseReviews(", "async function reviewRetailProductPurchase("), stats);
  const readers = [["总部", hq], ["本店", main, "1"], ["员工", child, "1"], ["另一门店", ownerB, "2"], ["品牌商", null]];
  const project = async name => {
    const result = {};
    for (const [label, api, storeId] of readers) {
      const filter = { mode: "manual", customerName: name, exportAll: true };
      for (const [kind, recordType, rechargeType] of [["充值","RECHARGE","NEW"],["退费","RECHARGE","REFUND"],["核销","VERIFICATION","ALL"]]) {
        const args = { ...filter, recordType, rechargeType };
        const page = api ? await api.queryStoreBusinessRecords(args) : await portal("queryStoreBusinessRecords", args);
        assert.ok(Array.isArray(page.records), label + kind);
        assert.ok(page.records.every(r => r.customerName === name && r.customerCode === customerCode));
        result[label + kind] = { summary: page.summary, records: page.records.map(({customerName, birthDate, ...r}) => r) };
      }
      const args = { ...filter, status: "" };
      const retail = filter => api ? stats.listRetailProductPurchaseReviews({profile: {role: storeId ? "store" : "hq", storeId}}, filter, !!storeId)
        : portal("queryStoreRetailProductRecords", filter);
      const products = await retail({...args, exportAll: false});
      const exported = await retail(args);
      assert.ok(products.orders.every(r => r.customer_name === name && r.customer_code === customerCode));
      assert.deepEqual(copy(exported.orders.map(r=>r.record_code)), copy(products.orders.map(r=>r.record_code)));
      result[label + "产品"] = { summary: products.summary, records: products.orders.map(({customer_name,birth_date,...r}) => r) };
    }
    return copy(result);
  };
  const raw = async () => {
    const rows = {};
    for (const table of ["recharge_records", "verification_records", "retail_product_purchase_records",
      "recharge_product_gifts", "customer_product_balances", "customer_store_transfers"]) {
      rows[table] = await query("SELECT * FROM " + table + " WHERE customer_id=1 ORDER BY 1,2,3");
    }
    return copy(rows);
  };
  const before = await raw(), report = await summary(), pages = await project(original.customerName);
  const profile = await main.getCustomerProfile({customerCode});
  for (const kind of ["充值","退费","核销","产品"]) assert.ok(pages["总部"+kind].records.length > 0);
  for (const type of ["NORMAL","SUPPLEMENT","EXPERIENCE"]) {
    check("original "+type, pages["总部核销"].records.some(r => r.originalType === type), true);
  }
  for (const type of ["GIFT","PURCHASE"]) check("original "+type, pages["总部产品"].records.some(r => r.source_type === type), true);
  check("no foreign edit", (await edit(ownerB, original, changed)).ok, false);
  check("no brand edit", (await portal("correctCustomerInfo", {customerCode,...changed})).ok, false);
  check("stale store", (await edit(hq, original, changed, {expectedStoreId:"2"})).ok, false);
  for (const date of ["2025-02-29","2024-13-01","2999-01-01",""]) {
    check("bad date "+date, (await edit(main, original, changed, {birthDate:date})).ok, false);
  }
  check("empty name", (await edit(main, original, changed, {customerName:"  "})).ok, false);
  const raced = await Promise.all(Array.from({length:8}, (_,i) => edit([main,child,hq][i%3],original,changed)));
  check("one correction winner",raced.filter(r=>r.ok).length,1);
  const corrected = await main.getCustomerProfile({customerCode});
  check("new display",corrected.customer.customerName,changed.customerName);
  for (const field of ["recharges","refunds","verifications","experiences","productPurchases","balances","retailProductSummary"]) {
    check("same profile "+field,corrected[field],copy(profile[field]));
  }
  const after = await project(changed.customerName);
  for (const key of Object.keys(pages)) check("same orders "+key,after[key],pages[key]);
  check("former name is not an alias",Object.values(await project(original.customerName)).every(v=>!v.records.length),true);
  check("summary across all scopes",await summary(),report);
  check("all persisted order fields",await raw(),before);
  const twin = {customerName:"合成客户二",birthDate:"2000-01-01"};
  check("same name and birthday", (await edit(hq,changed,twin)).ok,true);
  check("same name history isolated",(await main.getCustomerProfile({customerCode})).verifications,copy(profile.verifications));
  check("same name orders still have two codes",new Set((await hq.queryStoreBusinessRecords({mode:"manual",recordType:"RECHARGE",customerName:twin.customerName,exportAll:true})).records.map(r=>r.customerCode)).size,2);
  check("restore name only",(await edit(child,twin,{...twin,customerName:original.customerName})).ok,true);
  check("restore birthday only",(await edit(main,{...twin,customerName:original.customerName},original)).ok,true);
  check("order rows still identical",await raw(),before);
};
