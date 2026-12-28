const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const mini = path.resolve(__dirname, "../miniprogram-app/miniprogram");
const row = (code, name = "王女士") => ({ customerCode: code, customerName: name, birthDate: "1990-01-02", storeName: "示例门店" });
function instance(callFace, activeOnly = false) {
  let spec, timer;
  vm.runInNewContext(fs.readFileSync(path.join(mini, "components/query-customer-search/index.js"), "utf8"), {
    Component: value => spec = value,
    require: id => id.endsWith("/api") ? { callFace } : { displayDateAny: value => String(value).slice(0, 10) },
    wx: { getWindowInfo: () => ({ windowWidth: 390 }) },
    setTimeout: callback => { timer = callback; return 1; }, clearTimeout: () => { timer = null; }
  });
  const events = [];
  const page = Object.assign({ data: { ...JSON.parse(JSON.stringify(spec.data)), storeId: "7", activeOnly },
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent(name, detail) { events.push({ name, detail }); }
  }, spec.methods);
  spec.lifetimes.attached.call(page);
  return { page, events, runTimer: () => timer?.(), detach: () => spec.lifetimes.detached.call(page) };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test("opening the HQ chooser reads a scoped dropdown including archived customers without text", async () => {
  const calls = [];
  const { page, events } = instance(async (action, payload) => {
    calls.push({ action, payload }); return { customers: [{ ...row("A"), customerStatus: "ARCHIVED" }], hasMore: false };
  });
  assert.equal(calls.length, 0);
  page.focus(); await flush();
  assert.equal(calls[0].action, "queryStoreCustomers");
  assert.equal(calls[0].payload.storeId, "7"); assert.equal(calls[0].payload.name, "");
  assert.equal(page.data.matches[0].archived, true);
  page.choose({ currentTarget: { dataset: { code: "A" } } });
  assert.equal(events.at(-1).detail.customerName, "王女士");
  assert.equal(events.at(-1).detail.birthDate, "1990-01-02"); assert.equal(page.data.expanded, false);
});

test("typing automatically searches a name substring and ignores a late unfiltered page", async () => {
  let resolve; const late = new Promise(done => resolve = done); const calls = [];
  const { page, runTimer } = instance(async (_, payload) => {
    calls.push(payload); return payload.name ? { customers: [row("new", "小王")], hasMore: false } : late;
  });
  page.focus(); page.input({ detail: { value: "王" } }); runTimer(); await flush();
  resolve({ customers: [row("old")], hasMore: false }); await flush();
  assert.equal(calls[1].name, "王"); assert.equal(page.data.matches.length, 1); assert.equal(page.data.matches[0].customerCode, "new");
});

test("business searches keep active-only authorization and cursor-load beyond 1000 without eager reads", async () => {
  const calls = []; let index = 0;
  const { page, runTimer } = instance(async (action, payload) => {
    calls.push({ action, payload }); index++;
    return { customers: [row(String(index))], hasMore: index < 1002, nextCursor: { customerName: "王", birthDate: "1990-01-02", customerCode: String(index) } };
  }, true);
  page.input({ detail: { value: "王" } }); runTimer(); await flush();
  assert.equal(calls.length, 1);
  for (let i = 1; i < 1002; i++) await page.more();
  assert.equal(page.data.matches.length, 1002);
  assert.ok(calls.every(c => c.action === "listActiveStoreCustomers" && c.payload.storeId === "7" && c.payload.nameMatch === "contains" && c.payload.limit === 20));
  assert.equal(calls[1].payload.cursor.customerCode, "1"); assert.equal(page.data.hasMore, false);
});

test("changing stores or leaving the component discards in-flight matches", async () => {
  let resolve; const pending = new Promise(done => resolve = done);
  const { page, detach } = instance(async () => pending, true);
  page.focus(); page.data.storeId = "8"; page.reset();
  resolve({ customers: [row("old")], hasMore: false }); await flush();
  assert.equal(page.data.matches.length, 0);
  page.focus(); detach(); await flush(); assert.equal(page.data.matches.length, 0);
});

test("failed later pages retain existing choices and retry the same cursor", async () => {
  let fail = true; const calls = [];
  const { page } = instance(async (_, payload) => {
    calls.push(payload);
    if (!payload.cursorCreatedAt) return { customers: [row("1")], hasMore: true, nextCursor: { createdAt: "2026-01-01", id: "1" } };
    if (fail) throw new Error("network");
    return { customers: [row("2")], hasMore: false };
  });
  page.focus(); await flush(); await page.more();
  assert.equal(page.data.matches.length, 1); assert.ok(page.data.error);
  fail = false; await page.retry(); assert.equal(page.data.matches.length, 2); assert.equal(calls[2].cursorId, "1");
});

test("repeated server cursor stops loading instead of looping forever", async () => {
  const { page } = instance(async () => ({ customers: [row("1")], hasMore: true, nextCursor: { createdAt: "2026-01-01", id: "1" } }));
  page.focus(); await flush(); await page.more(); assert.ok(page.data.error); assert.equal(page.data.matches.length, 1);
});

test("six business entries use one chooser while all query customer controls are unified", () => {
  for (const name of ["verification", "recharge", "product-purchase"]) {
    const source = fs.readFileSync(path.join(mini, `pages/${name}/index.wxml`), "utf8");
    assert.match(source, /<customer-picker[^>]*single-search="\{\{true\}\}"[^>]*require-photo="\{\{false\}\}"/);
  }
  const picker = fs.readFileSync(path.join(mini, "components/customer-picker/index.wxml"), "utf8");
  assert.match(picker, /query-customer-search[^>]*active-only="\{\{true\}\}"/);
  assert.doesNotMatch(picker, /class="tabs"|manual-fields|<picker/);
  assert.match(picker, /bindtap="confirm" disabled="\{\{requirePhoto && !photoReady\}\}"/);
  for (const name of ["customers", "records"]) {
    const source = fs.readFileSync(path.join(mini, `pages/${name}/index.wxml`), "utf8");
    assert.equal((source.match(/<store-search /g) || []).length, 2);
    assert.match(source, /<query-customer-search[^>]*bindchange="queryCustomerChanged"/);
  }
});

test("teachers still choose their store and store users see only a read-only unassigned field", () => {
  for (const name of ["verification", "recharge", "product-purchase"]) {
    const markup = fs.readFileSync(path.join(mini, `pages/${name}/index.wxml`), "utf8");
    assert.doesNotMatch(markup, /class="business-context"/);
    assert.match(markup, /<view wx:if="\{\{session.role === 'store'\}\}" class="field">\s*<text class="field-label">业务老师<\/text>\s*<view class="readonly-field">未指定/);
    assert.match(markup, /<store-search wx:if="\{\{session.role === 'teacher'\}\}"/);
    assert.doesNotMatch(markup, /bindchange="selectTeacher"/);
  }
});

test("a query store dropdown initially shows all options even when all stores is selected", () => {
  let definition;
  vm.runInNewContext(fs.readFileSync(path.join(mini, "components/store-search/index.js"), "utf8"), { Component: value => definition = value });
  const c = Object.assign({ data: { ...definition.data, compact: true, stores: [{id:"ALL",name:"全部门店"},{id:"7",name:"示例门店"}], selectedId:"ALL" },
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent() {}
  }, definition.methods);
  c.sync(); c.focus(); assert.equal(c.data.matches.length, 2);
  c.input({detail:{value:"示例"}}); assert.equal(c.data.matches.length, 1); assert.equal(c.data.matches[0].id, "7");
  c.data.hideAll=true;c._editing=false;c.sync();c.focus();assert.equal(c.data.matches.length,1);assert.equal(c.data.matches[0].value,2);
});

test("query name-only selection omits birthday, and an unselected HQ store disables reads", async () => {
  let calls=0; const { page, events }=instance(async()=>{calls++;return{customers:[row("A")],hasMore:false};});
  page.data.disabled=true; page.focus(); page.input({detail:{value:"王"}}); await page.fetch(false); assert.equal(calls,0);
  page.data.disabled=false; page.data.nameOnly=true; page.focus(); await flush();
  page.choose({currentTarget:{dataset:{code:"A"}}}); assert.equal(events.at(-1).detail.birthDate,""); assert.equal(page.data.keyword,"王女士");
});

test("HQ manual queries require a real store before requesting data, while stores use their own scope", async () => {
  for (const name of ["customers", "records"]) {
    let definition; const calls=[];
    vm.runInNewContext(fs.readFileSync(path.join(mini, `pages/${name}/index.js`), "utf8"), {
      Page: value => definition=value,
      require: id => id.endsWith("/api") ? {
        callFace: async (action,payload) => { calls.push({action,payload});return{customers:[],records:[],summary:{selectedTotal:0},total:0,totalPages:1}; },
        callStaff: async (action,payload) => { calls.push({action,payload});return{orders:[],summary:{total:0},total:0,totalPages:1}; }
      } : id.endsWith("/session") ? {requireSession:()=>null} : require(path.join(mini,"pages",name,id)),
      wx: {}, console
    });
    const p=Object.assign({},definition,{data:JSON.parse(JSON.stringify(definition.data)),setData(patch,done){Object.assign(this.data,patch);done?.();}});
    Object.assign(p.data,{session:{role:"hq"},mode:"manual",name:"王",customerName:"王",queryStoreId:""});
    await p.load(1);assert.equal(calls.length,0);assert.equal(p.data.message,"请先选择门店");
    Object.assign(p.data,{session:{role:"store"},recordType:"PRODUCT_PURCHASE"});
    await p.load(1);assert.equal(calls.length,1);
    assert.equal(calls[0].action,name==="customers"?"queryStoreCustomers":"queryStoreRetailProductRecords");
    assert.equal(calls[0].payload.storeId||"","");
  }
});

test('explicit enrollment metadata survives list selection before the photo request finishes', async()=>{
 let pickerSpec,resolvePhoto;const events=[];
 vm.runInNewContext(fs.readFileSync(path.join(mini,'components/customer-picker/index.js'),'utf8'),{Component:v=>pickerSpec=v,require:id=>id.endsWith('/api')?{callFace:()=>new Promise(r=>resolvePhoto=r)}:{businessToday:()=> '2026-12-12'}});
 const picker={...pickerSpec.methods,data:structuredClone(pickerSpec.data),properties:{storeId:'7',requirePhoto:false},setData:p=>Object.assign(picker.data,p),triggerEvent:(name,detail)=>events.push({name,detail})};
 for(const flag of [false,true,undefined]){
  const selected={...row('META'),...(flag===undefined?{}:{hasProfilePhoto:flag})};
  const {page,events:choices}=instance(async()=>({customers:[selected],hasMore:false}),true);
  page.focus();await flush();page.choose({currentTarget:{dataset:{code:'META'}}});
  const load=picker.unifiedCustomerChanged({detail:choices.at(-1).detail});picker.confirm();
  const actual=events.at(-1).detail.customer;assert.equal(actual.hasProfilePhoto,flag);assert.equal(picker.data.photoLoading,true);
  resolvePhoto({customer:{...selected,hasProfilePhoto:true},photoUrl:'https://example.invalid/metadata.jpg'});await load;
  assert.equal(picker.data.candidate.hasProfilePhoto,true);
 }
});

test('active customer server list reports enrollment without exposing a file reference',async()=>{
 const source=fs.readFileSync(path.resolve(mini,'../../cloudfunctions/faceRecognition/index.js'),'utf8');
 const a=source.indexOf('async function listActiveStoreCustomers('),b=source.indexOf('\nfunction scopedQueryCursorTimestamp',a);let sql;
 const method=vm.runInNewContext('('+source.slice(a,b)+')',{activeBusinessCaller:async()=>({storeId:7}),optionalBusinessQueryDate:()=>'',activeStoreCustomerCursor:()=>null,sqlText:()=>"''",fail:assert.fail,executeSql:async s=>{sql=s;return [null,'','  ','private-ref'].map((ref,i)=>({customer_code:'C'+i,customer_name:'示例',birth_date:'1990-01-01',profile_photo_file_id:ref}));}});
 const r=await method({});assert.match(sql,/profile_photo_file_id/);assert.deepEqual(Array.from(r.customers,x=>x.hasProfilePhoto),[false,false,false,true]);assert.ok(r.customers.every(x=>!('profile_photo_file_id'in x)&&!('photoFileId'in x)));
});
