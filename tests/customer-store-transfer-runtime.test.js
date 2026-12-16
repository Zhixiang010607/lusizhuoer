"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const pageSource = fs.readFileSync(require.resolve("../miniprogram-app/miniprogram/pages/customer-detail/index.js"), "utf8");

function fixture(role = "store") {
  const calls = [], dialogs = [], routes = [];
  let page;
  const api = { callFace: async (action, payload) => {
    calls.push({ action, payload });
    return { ok: true, completed: true };
  }};
  vm.runInNewContext(pageSource, {
    require: id => id.endsWith("/api") ? api : {},
    Page: p => { page = p; },
    wx: { showModal: options => dialogs.push(options), showToast() {}, navigateTo:r=>routes.push(r.url), reLaunch: r => routes.push(r.url) }
  });
  page.setData = changes => Object.assign(page.data, changes);
  page._profileEpoch = 1;
  page.setData({
    session: { role, storeId: "1" }, customerCode: "C1",
    profile: { customerCode: "C1", customerName: "示例客户", storeId: "1", storeLabel: "甲店", customerStatus: "ACTIVE" },
    transfer: { fromStoreId: "1", brandId: "4", revision: "2", stores: [{ id: "2", name: "乙店" }], history: [] }
  });
  return { page, calls, dialogs, routes, api };
}
function choose(page, value = 1) { page.selectTransferStore({ detail: { value } }); }

test("transfer requires a separate target and confirmation, cancel or clear does not write", async () => {
  const { page, dialogs, calls } = fixture();
  assert.equal(page.data.transferOpen, false);
  page.toggleTransfer();
  page.confirmTransfer();
  assert.equal(dialogs.length, 0);
  choose(page);
  page.confirmTransfer();
  assert.match(dialogs[0].content, /甲店.*乙店.*已提交的工单仍归原门店/);
  await dialogs[0].success({ confirm: false });
  choose(page, 0);
  page.confirmTransfer();
  assert.equal(dialogs.length, 1);
  assert.equal(calls.length, 0);
});
for (const role of ["store", "distributor", "hq", "teacher"]) {
  test(role + " sends exactly one transfer, then discards the former profile", async () => {
    const { page, dialogs, calls, routes } = fixture(role);
    page.load = async () => routes.push("reload");
    page.toggleTransfer(); choose(page);
    page.confirmTransfer(); page.confirmTransfer();
    assert.equal(dialogs.length, 1);
    await dialogs[0].success({ confirm: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, "transferCustomerStore");
    const { requestId, ...payload } = calls[0].payload;
    assert.match(requestId, /^move_[a-z0-9]+_[a-z0-9]+$/);
    assert.deepEqual(payload, { customerCode: "C1", fromStoreId: "1", toStoreId: "2", brandId: "4", revision: "2" });
    assert.equal(page.data.profile, null);
    assert.deepEqual(routes, [role === "store" ? "/pages/home/index" : "reload"]);
  });
}
test("read-only audit and archived customers cannot submit a transfer", () => {
  const { page, dialogs } = fixture("hq");
  page.data.transfer.brandId = "";
  page.data.transfer.history = [{ from: "甲店", to: "乙店" }];
  page.toggleTransfer(); choose(page); page.confirmTransfer();
  assert.equal(page.data.transferOpen, true);
  page.data.transfer.brandId = "4";
  page.data.profile.customerStatus = "ARCHIVED";
  page.confirmTransfer();
  assert.equal(dialogs.length, 0);
});
test("a delayed transfer response cannot populate another profile", async () => {
  const { page, api } = fixture();
  page.data.transfer = null;
  api.callFace = async () => ({ fromStoreId: "1", brandId: "10" });
  await page.loadTransfer(0);
  assert.equal(page.data.transfer, null);
  api.callFace = async () => ({ fromStoreId: "3", brandId: "10" });
  await page.loadTransfer(1);
  assert.equal(page.data.transfer, null);
  assert.match(page.data.transferError, /所属门店已变化/);
});
test("former store order stays readable as a summary without opening another store's order route", () => {
  const { page, dialogs } = fixture();
  page.data.visibleHistory = [{id:"8", recordCode:"RC-8", orderStoreId:"2", orderStoreCode:"S002", orderStoreName:"乙店"}];
  page.openOrder({currentTarget:{dataset:{id:"8",code:"RC-8"}}});
  assert.match(dialogs[0].content,/乙店\n门店编号 S002/);
});
for(const role of ['hq','teacher','store','distributor'])test(role+' transfer history remains collapsed until explicitly opened',()=>{
 const {page}=fixture(role);
 page.data.transfer.history=[{from:'甲店',to:'乙店',actor:'操作人',at:'2026-12-16 11:00'}];
 assert.equal(page.data.transferOpen,false);
 page.toggleTransfer();assert.equal(page.data.transferOpen,true);
 page.toggleTransfer();assert.equal(page.data.transferOpen,false);
 assert.equal(page.data.transfer.history[0].actor,'操作人');
 const template=fs.readFileSync(require.resolve('../miniprogram-app/miniprogram/pages/customer-detail/index.wxml'),'utf8');
 assert.match(template,/wx:if="\{\{transferOpen && transfer.history.length\}\}"/);
});
test('a store subaccount uses the existing explicit transfer confirmation and returns to its own home',async()=>{
 const {page,dialogs,calls,routes}=fixture('store');page.data.session.isPrimary=false;
 page.toggleTransfer();choose(page);page.confirmTransfer();
 assert.equal(dialogs.length,1);assert.equal(calls.length,0);
 await dialogs[0].success({confirm:true});
 assert.equal(calls[0].action,'transferCustomerStore');assert.deepEqual(routes,['/pages/home/index']);
});

test('return from an order refreshes the customer while preserving an unfinished information correction',async()=>{
 const {page,routes}=fixture('hq');let reads=0;page.load=async()=>{reads++;};
 page.openOrder({currentTarget:{dataset:{id:'8',code:'RC-8'}}});assert.equal(routes.length,1);
 await page.onShow();assert.equal(reads,1);await page.onShow();assert.equal(reads,1);
 page.data.correction={name:'未保存'};page._orderNeedsRefresh=true;await page.onShow();assert.equal(reads,1);assert.equal(page.data.correction.name,'未保存');
 page.data.correction=null;await page.onShow();assert.equal(reads,2);
});
