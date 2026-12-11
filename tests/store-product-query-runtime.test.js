const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "cloudfunctions/staffAccount/index.js"), "utf8");
function service() {
  const sql = [];
  const fail = (message, code) => { throw Object.assign(new Error(message), { code }); };
  const code = source.slice(source.indexOf("async function listRetailProductPurchaseReviews("), source.indexOf("async function reviewRetailProductPurchase("));
  const query = vm.runInNewContext(`(${code.trim()})`, {
    requireReviewer: caller => { if (caller.profile?.role !== "hq") fail("HQ only", "FORBIDDEN"); },
    requireRetailProductPurchaseSchema: async () => {}, hasRechargeProductGiftSchema: async () => true,
    numericId: (value) => { if (!/^\d+$/.test(String(value)) || Number(value) <= 0) fail("bad id", "BAD_REQUEST"); return String(Number(value)); },
    strictDashboardDate: value => value, sqlText: value => "'" + String(value).replaceAll("'", "''") + "'", fail,
    executeSql: async text => { sql.push(text); if (text.includes("AS total")) return [{ total: 0 }]; return []; }
  });
  return { query, sql };
}
const store = { uid: "synthetic", profile: { role: "store", storeId: "7" } };
test("store query scopes both sources, counts, summaries and store directory to the UID binding", async () => {
  const { query, sql } = service(); await query(store, { status: "", limit: 10, pageNumber: 2 }, true);
  const records = sql.filter(text => text.includes("product_entries")); assert.equal(records.length, 3);
  for (const text of records) {
    assert.match(text, /purchase\.store_id = 7/); assert.match(text, /gift\.store_id = 7/);
  }
  assert.match(sql.find(text => text.includes("AS store_id, store_code")), /WHERE id = 7/);
  assert.ok(sql.every(text => !/\b(?:INSERT|UPDATE|DELETE)\b/.test(text)));
});
test("cross-store overrides and teachers are refused before any database query", async () => {
  for (const [caller, event] of [[store, { storeId: "8" }], [{ profile: { role: "teacher", storeId: "7" } }, {}], [{ profile: { role: "hq" } }, {}], [{ profile: { role: "store" } }, {}]]) {
    const { query, sql } = service(); await assert.rejects(query(caller, event, true), error => error.code === "FORBIDDEN"); assert.equal(sql.length, 0);
  }
});
test("the old HQ action never accepts a store or an event-supplied scope switch", async () => {
  const { query, sql } = service();
  await assert.rejects(query(store, { ownStoreQuery: true }), error => error.code === "FORBIDDEN"); assert.equal(sql.length, 0);
  await query({ profile: { role: "hq" } }, { storeId: "8", status: "" });
  assert.match(sql[0], /purchase\.store_id = 8/);
});
test("store export and exact purchase details retain the same mandatory store constraint", async () => {
  for (const payload of [{ exportAll: true, status: "" }, { sourceType: "PURCHASE", purchaseCode: "PP20261212000001", limit: 1, pageNumber: 1 }]) {
    const { query, sql } = service(); await query(store, payload, true);
    for (const text of sql.filter(text => text.includes("product_entries"))) {
      assert.match(text, /purchase\.store_id = 7/);
      if (payload.exportAll) assert.match(text, /gift\.store_id = 7/);
      else assert.match(text, /purchase_code = 'PP20261212000001'/);
    }
  }
});
test("store query, detail and export choose the scoped route; the new action flag is internal", () => {
  assert.match(source, /action === "queryStoreRetailProductRecords"[\s\S]*?listRetailProductPurchaseReviews\(caller, event, true\)/);
  for (const file of ["pages/records/index.js", "pages/product-purchase-detail/index.js", "services/query-report-export.js"]) {
    const client = fs.readFileSync(path.join(root, "miniprogram-app/miniprogram", file), "utf8");
    assert.match(client, /queryStoreRetailProductRecords/); assert.match(client, /listRetailProductPurchaseReviews/);
  }
});
