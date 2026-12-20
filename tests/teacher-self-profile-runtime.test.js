"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createTeacherProfiles } = require("../cloudfunctions/staffAccount/teacher-profile");
const read = p => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const source = read("miniprogram-app/miniprogram/pages/teacher-edit/self.js");
const teacher = () => ({ uid: "teacher-fixture", profile: { role: "teacher", staffId: "4", teacherId: "40",
  accountStatus: "ACTIVE", teacherStatus: "ACTIVE" } });
const personal = () => ({ ok: true, revision: "a".repeat(32), passwordRevision: "b".repeat(32),
  profile: { teacherName: "模拟老师", phone: "13900000004" } });

function pageFixture() {
  let current = { uid: teacher().uid, teacherId: "40", role: "teacher" };
  const calls = [], visits = [], names = [];
  let page, run = async () => personal();
  const session = {
    requireSession: roles => roles.includes(current.role) ? current : null,
    readSession: () => current, refreshTeacherName: (...args) => names.push(args)
  };
  vm.runInNewContext(source, {
    Page(options) { page = options; }, getCurrentPages: () => [{},{}],
    wx: { showToast() {}, navigateBack: () => visits.push("home"), reLaunch: ({url}) => visits.push(url) },
    require(name) {
      if (name.endsWith("/session")) return session;
      if (name.endsWith("/save-result")) return require("../miniprogram-app/miniprogram/services/save-result");
      if (name.endsWith("/api")) return { callStaff(action, data) { calls.push({action, data}); return run(action, data); } };
      throw Error(name);
    }
  });
  page.setData = patch => Object.assign(page.data, patch);
  return { page, calls, names, visits, respond(fn) { run = fn; }, change(s) { current = s; } };
}

test("teacher home saves name and phone directly on the original identity, once", async () => {
  const f = pageFixture(), p = f.page;
  await p.onLoad({ teacherId: "someone-else" });
  assert.deepEqual(f.calls, [{action:"getOwnTeacherProfile",data:undefined}]);
  p.setData({ teacherName:"  本人新姓名 ", phone:"13900000005" });
  p.editPassword();
  assert.equal(p.data.password,false);
  f.respond(async (action, data) => {
    assert.equal(action,"saveOwnTeacherProfile");
    assert.deepEqual(Object.keys(data).sort(),["clientRequestId","phone","revision","teacherName"]);
    assert.equal(data.teacherName,"本人新姓名");
    return {...personal(),completed:true,profile:{teacherName:data.teacherName,phone:data.phone}};
  });
  await Promise.all([p.save(),p.save()]);
  assert.equal(f.calls.length,2);
  assert.deepEqual(f.names,[[teacher().uid,"本人新姓名"]]);
  assert.deepEqual(f.visits,["home"]);
});
test("a lost response is recovered by the original request, without submitting again",async()=>{
  const f=pageFixture(); await f.page.onLoad();
  f.respond(async action=>{
    if(action==="saveOwnTeacherProfile") throw Object.assign(Error(),{submissionUncertain:true});
    return {...personal(),completed:true};
  });
  await f.page.save();
  assert.deepEqual(f.calls.map(c=>c.action),["getOwnTeacherProfile","saveOwnTeacherProfile","recoverOwnTeacherProfileChange"]);
  assert.equal(f.calls[1].data.clientRequestId,f.calls[2].data.clientRequestId);
  assert.deepEqual(f.visits,["home"]);
});
test("bad phone, duplicate phone, in-flight HQ edit, and switched user cannot be reported as successful",async()=>{
  const f=pageFixture(),p=f.page;await p.onLoad();
  p.setData({phone:"123"});await p.save();assert.equal(f.calls.length,1);
  f.respond(async()=>{throw Object.assign(Error("该手机号已被占用"),{code:"TEACHER_EDIT_PHONE_TAKEN"});});
  p.setData({phone:"13900000005"});await p.save();assert.match(p.data.error,/占用/);
  assert.equal(p.data.phone,"13900000005");
  f.respond(async()=>({...personal(),pending:{owned:false,actorName:"模拟总部"}}));
  await p.load();assert.match(p.data.error,/模拟总部正在操作/);
  await p.save();p.editPassword();assert.equal(p.data.password,false);
  f.change({role:"teacher",uid:"someone-else",teacherId:"41"});await p.save();
  assert.equal(f.calls.length,3);assert.deepEqual(f.visits,[]);
});
test("password change stays signed in, clears the form and never sends SMS, phone or user ids", async()=>{
  const f=pageFixture(),p=f.page;await p.onLoad();p.editPassword();
  for(const pass of ["short","!BadStart2","lowercase123","a".repeat(33)+"!B2"]){
    p.setData({newPassword:pass,confirmation:pass});await p.savePassword();
  }
  p.setData({newPassword:"Example123",confirmation:"different"});await p.savePassword();
  assert.equal(f.calls.length,1);
  p.setData({confirmation:"Example123"});
  await Promise.all([p.savePassword(),p.savePassword()]);
  assert.equal(f.calls.length,2);assert.equal(f.calls[1].action,"changeOwnTeacherPassword");
  assert.deepEqual(Object.keys(f.calls[1].data).sort(),["clientRequestId","newPassword","passwordRevision"]);
  assert.equal(p.data.newPassword+p.data.confirmation,"");assert.deepEqual(f.visits,["home"]);
  assert.doesNotMatch(source,/signOut|clearSession|Otp|SMS|requestPasswordReset|setStorageSync|pages\/login/);
  assert.doesNotMatch(read("miniprogram-app/miniprogram/pages/teacher-edit/self.wxml"),/验证码|核对保存/);
});
test("password loss and inactivity never retry or clear the login",async()=>{
  for(const code of ["AUTH_PASSWORD_UNCONFIRMED","ACCOUNT_INACTIVE","TEACHER_EDIT_STALE"]){
    const f=pageFixture(),p=f.page;await p.onLoad();p.editPassword();
    f.respond(async()=>{throw Object.assign(Error("fixture"),{code});});
    p.setData({newPassword:"Example123",confirmation:"Example123"});await p.savePassword();await p.savePassword();
    assert.equal(f.calls.length,2);assert.equal(p.data.locked,true);assert.equal(p.data.newPassword+p.data.confirmation,"");
    assert.deepEqual(f.visits,[]);if(code==="ACCOUNT_INACTIVE")assert.equal(p.data.error,"非活跃状态，无法修改");
  }
});

for(const action of ["getOwnTeacherProfile","saveOwnTeacherProfile","recoverOwnTeacherProfileChange","claimOwnTeacherPassword"]){
  test(action+" rejects inactive identities, other roles and target overrides before reads or writes",async()=>{
    let queried=false;
    const svc=createTeacherProfiles({executeSql:async()=>{queried=true;},numericId:Number});
    for(const role of ["store","distributor","hq","other"]){
      const caller=teacher();caller.profile.role=role;
      await assert.rejects(svc.handle(action,caller,{}),{code:"TEACHER_EDIT_SELF_ONLY"});
    }
    for(const key of ["accountStatus","teacherStatus"]){
      const caller=teacher();caller.profile[key]="ARCHIVED";
      await assert.rejects(svc.handle(action,caller,{}),{code:"TEACHER_EDIT_INACTIVE"});
    }
    for(const key of ["uid","teacherId","accountId","staffId","role","authUid","teacherStatus","accountStatus"]){
      await assert.rejects(svc.handle(action,teacher(),{[key]:"other"}),{code:"TEACHER_EDIT_SELF_ONLY"});
    }
    assert.equal(queried,false);
  });
}
test("self password dispatch uses the authenticated UID and confirms the provider result before auditing",async()=>{
  const s=read("cloudfunctions/staffAccount/index.js");
  const start=s.indexOf('  if (action === "changeOwnPassword" ||');
  const block=s.slice(start,s.indexOf('  if (action === "setStaffStatus")',start));
  const writes=[],audits=[];
  let ok=false;
  const run=vm.runInNewContext('(async (caller,event)=>{const action="changeOwnTeacherPassword";'+block+'})',{
    require:()=>({createTeacherProfiles}),validatePassword:v=>v,manager:()=>({user:{modifyUser:async p=>{writes.push(p);return {Data:{Success:ok}};}}}),
    sqlText:v=>"'"+v+"'",numericId:Number,executeSql:async sql=>{assert.match(sql,/CLAIM_PASSWORD/);assert.doesNotMatch(sql,/Example123/);return [{entry:{claimed:true}}];},
    fail:(m,code)=>{throw Object.assign(Error(m),{code});},writeCredentialEvent:async data=>audits.push(data)
  });
  const payload={passwordRevision:personal().passwordRevision,newPassword:"Example123",clientRequestId:"password_fixture"};
  await assert.rejects(run(teacher(),{...payload,uid:"other"}),{code:"TEACHER_EDIT_SELF_ONLY"});
  assert.equal(writes.length,0);
  await assert.rejects(run(teacher(),payload),{code:"AUTH_PASSWORD_UNCONFIRMED"});
  assert.equal(audits.length,0);ok=true;
  assert.equal((await run(teacher(),payload)).ok,true);
  assert.equal(writes.length,2);assert(writes.every(w=>w.uid===teacher().uid));
  assert.equal(audits[0].targetStaffId,"4");assert.equal(audits[0].actorStaffId,"4");
  assert.equal(audits[0].eventType,"SELF_PASSWORD_CHANGED");
});
