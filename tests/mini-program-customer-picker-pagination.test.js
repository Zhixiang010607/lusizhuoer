"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const mini = path.join(root, "miniprogram-app", "miniprogram");

function read(...parts) {
  return fs.readFileSync(path.join(mini, ...parts), "utf8");
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function loadPicker(callFace) {
  let definition;
  vm.runInNewContext(read("components", "customer-picker", "index.js"), {
    Component(value) { definition = value; },
    require(id) {
      if (id === "../../services/api") return { callFace };
      if (id === "../../services/query-tools") return { businessToday: () => "2099-12-31" };
      throw new Error(`unexpected customer-picker dependency ${id}`);
    },
    console, Date, Math, Promise, String, Number, Boolean, Object, Array, Set, setTimeout, clearTimeout
  }, { filename: "components/customer-picker/index.js" });
  assert.ok(definition);
  return definition;
}

function pickerInstance(definition, storeId = "7") {
  const events = [];
  const instance = Object.assign({}, definition.methods, {
    properties: { storeId },
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) { Object.assign(this.data, patch); },
    triggerEvent(name, detail) { events.push({ name, detail }); }
  });
  return { instance, events };
}

function row(customerCode, customerName, birthDate = "2000-01-01") {
  return { customerCode, customerName, birthDate };
}

test("unified chooser confirms before photo completion and clears a customer when typing starts", async () => {
  const pending = deferred(); const calls = [];
  const definition = loadPicker(async (action) => { calls.push(action); return pending.promise; });
  const { instance, events } = pickerInstance(definition);
  Object.assign(instance.properties, { singleSearch: true, requirePhoto: false });
  await instance.reload(); assert.equal(calls.length, 0);
  const selected = instance.unifiedCustomerChanged({ detail: { customer: row("C-1", "王女士") } });
  instance.confirm(); assert.equal(events.at(-1).detail.customer.customerCode, "C-1");
  instance.unifiedCustomerChanged({ detail: { customerName: "", birthDate: "" } });
  assert.equal(instance.data.candidate, null);
  pending.resolve({ customer: row("C-1", "王女士"), photoUrl: "https://example.test/old.jpg" });
  await selected; assert.equal(instance.data.candidate, null); assert.equal(instance.data.photoUrl, "");
});

test("active customer dropdown reads every cursor page and deduplicates customer codes", async () => {
  const calls = [];
  const firstCursor = { customerName: "乙", birthDate: "2000-01-02", customerCode: "C-2" };
  const definition = loadPicker(async (action, payload) => {
    assert.equal(action, "listActiveStoreCustomers");
    calls.push(JSON.parse(JSON.stringify(payload)));
    if (!payload.cursor) {
      return {
        customers: [row("C-1", "甲", "2000-01-01"), row("C-2", "乙", "2000-01-02")],
        hasMore: true,
        nextCursor: firstCursor
      };
    }
    return {
      customers: [row("C-2", "乙", "2000-01-02"), row("C-3", "丙", "2000-01-03")],
      hasMore: false,
      nextCursor: null
    };
  });
  const { instance } = pickerInstance(definition);

  await instance.reload();
  assert.deepEqual(Array.from(instance.data.customers, (item) => item.customerCode), ["C-1", "C-2", "C-3"]);
  assert.deepEqual(Array.from(instance.data.customerLabels), [
    "请选择现有客户（共 3 位）", "甲 · 2000-01-01", "乙 · 2000-01-02", "丙 · 2000-01-03"
  ]);
  assert.equal(instance.data.customerPickerIndex, 0);
  assert.deepEqual(calls, [
    { storeId: "7", limit: 100 },
    { storeId: "7", limit: 100, cursor: firstCursor }
  ]);
});

test("store and mode changes clear the list and ignore late pagination responses", async () => {
  const latePage = deferred();
  const latePageStarted = deferred();
  const cursor = { customerName: "甲", birthDate: "2000-01-01", customerCode: "C-1" };
  const definition = loadPicker(async (action, payload) => {
    assert.equal(action, "listActiveStoreCustomers");
    if (payload.storeId === "7" && payload.cursor) {
      latePageStarted.resolve();
      return latePage.promise;
    }
    if (payload.storeId === "7") return { customers: [row("C-1", "甲")], hasMore: true, nextCursor: cursor };
    if (payload.storeId === "8") return { customers: [row("C-8", "新门店客户")], hasMore: false, nextCursor: null };
    throw new Error(`unexpected store ${payload.storeId}`);
  });
  const { instance, events } = pickerInstance(definition);

  const oldLoad = instance.reload();
  await latePageStarted.promise;
  instance.properties.storeId = "8";
  await instance.reload();
  latePage.resolve({ customers: [row("C-OLD", "旧响应")], hasMore: false, nextCursor: null });
  await oldLoad;
  assert.deepEqual(Array.from(instance.data.customers, (item) => item.customerCode), ["C-8"]);

  instance.changeMode({ currentTarget: { dataset: { mode: "manual" } } });
  assert.deepEqual(Array.from(instance.data.customers), []);
  assert.deepEqual(Array.from(instance.data.customerLabels), ["请选择现有客户"]);
  assert.equal(instance.data.customerPickerIndex, 0);
  assert.equal(instance.data.selectedCustomerCode, "");
  assert.equal(events.at(-1).name, "change");
  assert.equal(events.at(-1).detail.customer, null);
});

test("customer picker uses one searchable dropdown and retains its photo confirmation", () => {
  const markup = read("components", "customer-picker", "index.wxml");
  const chooser = read("components", "query-customer-search", "index.wxml");
  assert.match(markup, /query-customer-search[^>]*active-only="\{\{true\}\}"/);
  assert.doesNotMatch(markup, /class="tabs"|manual-fields|<picker/);
  assert.match(chooser, /bindfocus="focus"/);
  assert.match(chooser, /bindinput="input"/);
  assert.match(chooser, /bindscrolltolower="more"/);
  assert.match(chooser, /item.customerName.*item.birthDate/);
  assert.match(markup, /bindtap="confirm"/);
});

test("manual lookup accepts either name or birthday and reads every matching cursor page", async () => {
  const calls = [];
  const cursor = { customerName: "同名", birthDate: "2000-01-01", customerCode: "C-1" };
  const definition = loadPicker(async (action, payload) => {
    assert.equal(action, "listActiveStoreCustomers");
    calls.push(JSON.parse(JSON.stringify(payload)));
    if (!payload.cursor) {
      return { customers: [row("C-1", "同名")], hasMore: true, nextCursor: cursor };
    }
    return { customers: [row("C-2", "同名", "2001-02-02")], hasMore: false, nextCursor: null };
  });
  const { instance } = pickerInstance(definition);
  instance.data.manualName = "同名";

  await instance.manualSearch();

  assert.equal(instance.data.duplicateMatches.length, 2);
  assert.match(instance.data.message, /找到 2 位匹配客户/);
  assert.deepEqual(calls, [
    { storeId: "7", limit: 100, customerName: "同名" },
    { storeId: "7", limit: 100, customerName: "同名", cursor }
  ]);
});

test("manual lookup accepts birthday alone and rejects only a completely empty search", async () => {
  const calls = [];
  const definition = loadPicker(async (action, payload) => {
    assert.equal(action, "listActiveStoreCustomers");
    calls.push(JSON.parse(JSON.stringify(payload)));
    return {
      customers: [row("C-1", "甲", "2001-06-07"), row("C-2", "乙", "2001-06-07")],
      hasMore: false,
      nextCursor: null
    };
  });
  const { instance } = pickerInstance(definition);

  await instance.manualSearch();
  assert.equal(calls.length, 0);
  assert.equal(instance.data.error, true);
  assert.match(instance.data.message, /至少填写一项/);

  instance.data.manualBirthday = "2001-06-07";
  await instance.manualSearch();
  assert.deepEqual(calls, [{ storeId: "7", limit: 100, birthDate: "2001-06-07" }]);
  assert.equal(instance.data.duplicateMatches.length, 2);
  instance.clearBirthday();
  assert.equal(instance.data.manualBirthday, "");
});

test("dropdown selection resolves the selected customer and loads the same photo confirmation", async () => {
  const definition = loadPicker(async (action, payload) => {
    if (action === "listActiveStoreCustomers") {
      return { customers: [row("C-1", "甲"), row("C-2", "乙", "2000-02-02")], hasMore: false };
    }
    assert.equal(action, "getActiveStoreCustomerDetail");
    assert.equal(payload.customerCode, "C-2");
    return { customer: row("C-2", "乙", "2000-02-02"), photoUrl: "https://example.test/c-2.jpg" };
  });
  const { instance } = pickerInstance(definition);

  await instance.reload();
  await instance.selectListedCustomer({ detail: { value: "2" } });
  assert.equal(instance.data.customerPickerIndex, 2);
  assert.equal(instance.data.selectedCustomerCode, "C-2");
  assert.equal(instance.data.candidate.customerCode, "C-2");
  assert.equal(instance.data.photoUrl, "https://example.test/c-2.jpg");
});

test("background pagination never clears a customer selected from an already loaded page", async () => {
  const latePage = deferred();
  const latePageStarted = deferred();
  const cursor = { customerName: "甲", birthDate: "2000-01-01", customerCode: "C-1" };
  const definition = loadPicker(async (action, payload) => {
    if (action === "getActiveStoreCustomerDetail") {
      assert.equal(payload.customerCode, "C-1");
      return { customer: row("C-1", "甲"), photoUrl: "https://example.test/c-1.jpg" };
    }
    assert.equal(action, "listActiveStoreCustomers");
    if (!payload.cursor) {
      return { customers: [row("C-1", "甲")], hasMore: true, nextCursor: cursor };
    }
    latePageStarted.resolve();
    return latePage.promise;
  });
  const { instance } = pickerInstance(definition);

  const loading = instance.reload();
  await latePageStarted.promise;
  assert.equal(instance.data.listLoading, true);
  assert.deepEqual(Array.from(instance.data.customers, (item) => item.customerCode), ["C-1"]);

  await instance.selectListedCustomer({ detail: { value: "1" } });
  assert.equal(instance.data.selectedCustomerCode, "C-1");
  assert.equal(instance.data.candidate.customerCode, "C-1");

  latePage.resolve({ customers: [row("C-2", "乙")], hasMore: false, nextCursor: null });
  await loading;

  assert.deepEqual(Array.from(instance.data.customers, (item) => item.customerCode), ["C-1", "C-2"]);
  assert.equal(instance.data.customerPickerIndex, 1);
  assert.equal(instance.data.selectedCustomerCode, "C-1");
  assert.equal(instance.data.candidate.customerCode, "C-1");
  assert.equal(instance.data.photoUrl, "https://example.test/c-1.jpg");
});

test("verification fuzzy search reads matching pages on demand and clears stale results when the name changes", async () => {
 const calls=[],late=deferred();
 const c={customerName:'王小明',birthDate:'2000-01-01',customerCode:'C1'};
 const d=loadPicker(async(a,p)=>{calls.push({...p});if(p.customerName==='旧')return late.promise;return p.cursor?{customers:[row('C2','张小明')],hasMore:false}:{customers:[row('C1','王小明')],hasMore:true,nextCursor:c};});
 const {instance:p}=pickerInstance(d);p.properties.nameOnlySearch=true;p.data.mode='manual';p.data.manualName='小';
 await p.manualSearch();assert.equal(calls.length,1);assert.equal(p.data.duplicateMatches.length,1);assert.equal(p.data.candidate,null);
 assert.equal(calls[0].nameMatch,'contains');assert.equal(calls[0].limit,20);assert.equal(calls[0].birthDate,undefined);
 await p.loadMoreNameMatches();assert.equal(calls.length,2);assert.equal(p.data.duplicateMatches.length,2);
 p.data.manualName='旧';const pending=p.manualSearch();p.inputName({detail:{value:'新'}});assert.equal(p.data.loading,false);
 late.resolve({customers:[row('OLD','旧姓名')],hasMore:false});await pending;assert.equal(p.data.duplicateMatches.length,0);assert.equal(p.data.candidate,null);p.cancelNameSearch();
});
test("a fuzzy result can be confirmed while its photo is pending and after photo failure", async () => {
 const photo=deferred();
 const d=loadPicker(async(a)=>a==='listActiveStoreCustomers'?{customers:[row('C1','王小明')],hasMore:false}:photo.promise);
 const {instance:p,events}=pickerInstance(d);Object.assign(p.properties,{nameOnlySearch:true,requirePhoto:false});p.data.manualName='小';
 await p.manualSearch();const pending=p.chooseDuplicate({currentTarget:{dataset:{code:'C1'}}});await new Promise(r=>setImmediate(r));
 assert.equal(p.data.candidate.customerCode,'C1');assert.equal(p.data.photoLoading,true);p.confirm();assert.equal(events.at(-1).detail.customer.customerCode,'C1');
 photo.reject(Error('照片不可用'));await pending;p.confirm();assert.equal(events.at(-1).detail.customer.customerCode,'C1');assert.equal(p.data.photoReady,false);
});
test("fuzzy pagination rejects repeated cursors instead of looping or duplicating results", async () => {
 const c={customerName:'小明',birthDate:'2000-01-01',customerCode:'C1'};
 const d=loadPicker(async()=>({customers:[row('C1','小明')],hasMore:true,nextCursor:c}));const{instance:p}=pickerInstance(d);p.properties.nameOnlySearch=true;p.data.manualName='小';
 await p.manualSearch();await p.loadMoreNameMatches();assert.equal(p.data.error,true);assert.match(p.data.message,/分页信息无效/);assert.equal(p.data.duplicateMatches.length,1);
});

 test("typing a partial customer name automatically queries once and requires explicit result selection", async()=>{
 const calls=[];const d=loadPicker(async(a,p)=>{calls.push({...p});return {customers:[row('C1','王小明')],hasMore:false};});const {instance:p}=pickerInstance(d);p.properties.nameOnlySearch=true;p.data.mode='manual';
 p.inputName({detail:{value:'王'}});p.inputName({detail:{value:'小明'}});await new Promise(r=>setTimeout(r,300));
 assert.equal(calls.length,1);assert.equal(calls[0].customerName,'小明');assert.equal(calls[0].nameMatch,'contains');assert.equal(p.data.duplicateMatches.length,1);assert.equal(p.data.candidate,null);p.cancelNameSearch();
 });
 test("clear, store change and detach cancel a pending instant search without querying", async()=>{
 for(const stop of ['clear','store','detach']){const calls=[];const d=loadPicker(async(a,p)=>{calls.push(p);return{customers:[],hasMore:false};});const{instance:p}=pickerInstance(d);p.properties.nameOnlySearch=true;p.data.mode='manual';p.inputName({detail:{value:'小'}});
 if(stop==='clear')p.inputName({detail:{value:''}});if(stop==='store'){p.properties.storeId='8';await p.reload();}if(stop==='detach')d.lifetimes.detached.call(p);await new Promise(r=>setTimeout(r,280));assert.equal(calls.length,0,stop);
 }
 });
