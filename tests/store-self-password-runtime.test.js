"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = name => fs.readFileSync(path.resolve(__dirname, "..", name), "utf8");
const client = read("miniprogram-app/miniprogram/pages/store-edit/self.js");
const cloud = read("cloudfunctions/staffAccount/index.js");
const good = "ValidDemo42";
function fixture(primary = false) {
  const session = { uid: primary ? "main" : "child", staffId: primary ? "1" : "2", storeId: "7",
    role: "store", canManageStoreSubaccounts: primary };
  const profile = { ...session, staffId: Number(session.staffId), accountStatus: "ACTIVE",
    phone: "13900000001", staffName: "示例账号", passwordChangedAt: "old" };
  const calls = [], events = [];
  let page;
  const f = {
    session, profile, calls, events,
    current: { ...session },
    reply: async action => action === "session" ? { ok: true, profile, uid: session.uid } : { ok: true }
  };
  vm.runInNewContext(client, {
    Page: definition => { page = definition; },
    require: dep => dep.endsWith("/session") ? {
      requireSession: roles => roles.includes(f.current.role) ? f.current : null,
      readSession: () => f.current
    } : { callStaff: async (action, payload) => {
      calls.push({action, payload});
      return f.reply(action);
    }},
    wx: { navigateBack(options) { events.push("back"); options?.success(); },
      showToast(options) { events.push(options.title); } }
  });
  page.setData = fields => Object.assign(page.data, fields);
  f.page = page;
  f.fill = (password = good, confirmation = password) => {
    for (const [field, value] of Object.entries({newPassword:password, confirmation})) {
      page.input({currentTarget:{dataset:{field}}, detail:{value}});
    }
  };
  f.writes = () => calls.filter(c => c.action !== "session");
  return f;
}

for (const primary of [false, true]) {
  test((primary ? "primary" : "child") + " submits only a new password once and stays signed in", async () => {
    const f = fixture(primary), p = f.page;
    await p.onLoad({uid:"other",storeId:"other",staffId:"other"});
    assert.equal(p.data.identity.role, primary ? "主账号" : "子账号");
    assert.equal(p.data.identity.phone,"139 **** 0001");
    assert.ok(!JSON.stringify(p.data).includes(f.profile.phone));
    p.input({currentTarget:{dataset:{field:"phone"}},detail:{value:"other"}});
    assert.equal(p.data.phone, undefined);
    f.fill(); p.togglePassword();
    await Promise.all([p.save(),p.save()]);
    assert.deepEqual(f.calls.map(c => c.action), ["session","session","changeOwnPassword"]);
    assert.deepEqual(Object.keys(f.writes()[0].payload), ["newPassword"]);
    assert.equal(f.writes()[0].payload.newPassword, good);
    assert.deepEqual(f.events, ["back","密码已修改"]);
    assert.equal(p.data.visible,false);
    assert.ok(!JSON.stringify(p.data).includes(good));
    assert.deepEqual(f.current, f.session);
  });
}
test("non-store sessions never open the self page",async () => {
  for (const role of ["hq","teacher","distributor"]) {
    const f=fixture(); f.current.role=role; await f.page.onLoad();
    assert.equal(f.calls.length,0);
  }
});
test("password policy, confirmation and cancelling do not write", async () => {
  const f=fixture(), p=f.page;await p.onLoad();
  for(const value of ["","Aa1","abcde123","!ValidDemo42","Aa1".repeat(11)]) {
    f.fill(value);await p.save();assert.match(p.data.error,/规则/);
  }
  f.fill(good,"different");await p.save();assert.match(p.data.error,/不一致/);
  p.back();p.onUnload();assert.deepEqual(f.events,["back"]);assert.equal(f.writes().length,0);
  assert.equal(p.data.newPassword,"");assert.equal(p.data.confirmation,"");
});
test("stale profiles, archived accounts and changed store bindings cannot be submitted",async () => {
  for(const change of [{accountStatus:"ARCHIVED"},{role:"hq"},{staffId:19},{storeId:"12"},
    {canManageStoreSubaccounts:true},{passwordChangedAt:"new"},{staffName:"different"},{phone:"13800000002"}]) {
    const f=fixture(), p=f.page;await p.onLoad();f.fill();
    Object.assign(f.profile,change);
    await p.save();assert.equal(f.writes().length,0);assert.equal(p.data.identity,null);
  }
});
test("hide, unload or a changed session cancels an unfinished preflight",async () => {
  for(const transition of ["onHide","onUnload","switch"]) {
    const f=fixture(), p=f.page;await p.onLoad();f.fill();p.togglePassword();
    let finish;
    f.reply=()=>new Promise(resolve=>{finish=resolve;});
    const task=p.save();
    if(transition==="switch") f.current={...f.current,uid:"other"};
    else p[transition]();
    finish({uid:f.session.uid,profile:f.profile});await task;
    assert.equal(p.data.newPassword,"");assert.equal(p.data.visible,false);
    assert.equal(f.writes().length,0);assert.deepEqual(f.events,[]);
  }
});
test("refresh on return uses a new identity and rejects a late old response",async()=>{
  const f=fixture(),p=f.page;
  let finish;
  f.reply=()=>new Promise(resolve=>{finish=resolve;});
  const old=p.onLoad();p.onHide();
  f.reply=async()=>({uid:f.session.uid,profile:{...f.profile,staffName:"当前名称"}});
  await p.onShow();finish({uid:f.session.uid,profile:f.profile});await old;
  assert.equal(p.data.identity.name,"当前名称");
  f.fill();p.onHide();assert.equal(p.data.identity,null);await p.onShow();
  assert.equal(p.data.confirmation,"");assert.equal(p.data.newPassword,"");
});
test("lost or ambiguous write replies are never replayed or reported as success",async()=>{
  for(const failure of ["timeout","negative","background","switched"]) {
    const f=fixture(), p=f.page, read=f.reply;await p.onLoad();f.fill();
    f.reply=async action=>{
      if(action==="session")return read(action);
      if(failure==="timeout")throw Error("network");
      if(failure==="background")p.onHide();
      if(failure==="switched")f.current={...f.current,staffId:"other"};
      return {ok:failure!=="negative"};
    };
    await p.save();await p.onShow();f.fill();await p.save();await p.load();
    assert.equal(f.writes().length,1);assert.deepEqual(f.events,[]);
    assert.equal(p.data.locked,true);assert.equal(p.data.identity,null);
  }
});
test("a read failure can be retried without any password request",async()=>{
  const f=fixture(), read=f.reply;f.reply=async()=>{throw Error("SDK diagnostic");};
  await f.page.onLoad();assert.doesNotMatch(f.page.data.error,/SDK/);
  f.reply=read;await f.page.load();assert.ok(f.page.data.identity);
  assert.equal(f.writes().length,0);
});
test("staffAccount binds the write and audit to the authenticated caller even with foreign IDs",async()=>{
  const writes=[],events=[];
  const actor={uid:"self",profile:{staffId:"2",role:"store",accountStatus:"ACTIVE"}};
  function fail(message, code) {throw Object.assign(Error(message),{code});}
  const dispatch=cloud.slice(cloud.indexOf("async function main(event = {}, context = {}) {"),cloud.indexOf("// Keep master-data status"));
  const policy=cloud.slice(cloud.indexOf("function validatePassword(password)"),cloud.indexOf("function strictDashboardDate"));
  const main=vm.runInNewContext(policy+dispatch+"\nmain", {
    handleTrustedTeacherExperienceResetTimer:async()=>null, currentUser:async()=>actor, fail,
    manager:()=>({user:{modifyUser:async payload=>{writes.push({...payload});return {Data:{Success:true}};}}}),
    writeCredentialEvent: async event=>events.push({...event})
  });
  const event={action:"changeOwnPassword",newPassword:good,uid:"foreign",staffId:20,storeId:19,phone:"other"};
  await main(event);
  assert.deepEqual(writes,[{uid:"self",password:good}]);
  assert.deepEqual(events,[{targetStaffId:"2",actorStaffId:"2",eventType:"SELF_PASSWORD_CHANGED",passwordChangeRequired:false}]);
  actor.profile.accountStatus="ARCHIVED";
  await assert.rejects(main(event),{code:"ACCOUNT_INACTIVE"});
  assert.equal(writes.length,1);
});
