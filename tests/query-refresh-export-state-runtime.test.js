"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const mini = path.resolve(__dirname, "../miniprogram-app/miniprogram");
function deferred() { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; }
function fixture(name, role) {
  let definition, respond; const exports = [];
  vm.runInNewContext(fs.readFileSync(path.join(mini, "pages", name, "index.js"), "utf8"), {
    Page(value) { definition=value; }, wx: {},
    require(id) {
      if (id.endsWith("/api")) return {callFace: (...args) => respond(...args), callStaff: (...args) => respond(...args)};
      if (id.endsWith("/session")) return {};
      if (id.endsWith("/query-report-export")) return {exportPage(...args) { exports.push(args); }};
      return require(path.join(mini,"services",path.basename(id)));
    }
  });
  const page = {...definition, data:structuredClone(definition.data), setData(value,done) { Object.assign(this.data,value); done?.(); }};
  page.data.session={role};
  return {page,exports,respond(value) { respond=value; }};
}
function result(name) { return name === "customers"
  ? {customers:[{customerCode:"QA-C",customerName:"示例客户"}],summary:{selectedTotal:1},hasMore:false}
  : {records:[{id:"1",recordCode:"QA-ORDER"}],orders:[],products:[],summary:{total:1},total:1,page:1,totalPages:1}; }
const exportEvent={currentTarget:{dataset:{format:"excel"}}};
for (const name of ["customers","records"]) for (const role of ["hq","store","distributor"]) {
  test(`${name}/${role}: failed refresh revokes the previous export snapshot`, async () => {
    const h=fixture(name,role); h.respond(async()=>result(name));
    await h.page.load(); assert.equal(h.page.data.exportReady,true);
    h.respond(async()=>{throw Error("合成读取失败");});
    await h.page.load();
    assert.equal(h.page.data.error,true); assert.equal(h.page.data.total,0);
    assert.equal(h.page.data.exportReady,false); assert.equal(h.page._exportPayload,null);
    h.page.exportFile(exportEvent); assert.equal(h.exports.length,0);
  });
  test(`${name}/${role}: refresh disables export until a new valid result is available`, async () => {
    const h=fixture(name,role);h.respond(async()=>result(name));await h.page.load();
    const pending=deferred();h.respond(()=>pending.promise);const work=h.page.load();
    assert.equal(h.page.data.exportReady,false);assert.equal(h.page._exportPayload,null);
    h.page.exportFile(exportEvent);assert.equal(h.exports.length,0);
    pending.resolve(result(name));await work;
    assert.equal(h.page.data.exportReady,true);h.page.exportFile(exportEvent);assert.equal(h.exports.length,1);
  });
}
test("an invalid customer page never publishes an export snapshot",async()=>{
  const h=fixture("customers","hq");h.page.data.cursorStack=[null,{createdAt:"2026-01-01",id:"1"}];
  h.respond(async()=>result("customers"));await h.page.load(2);
  assert.equal(h.page.data.error,true);assert.equal(h.page.data.exportReady,false);assert.equal(h.page._exportPayload,null);
});
