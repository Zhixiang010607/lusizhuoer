"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const mini = path.resolve(__dirname, "../miniprogram-app/miniprogram");
const notice = "非活跃状态，无法修改";
function page(name, reply) {
  const file = path.join(mini, "pages", name, "index.js");
  const calls = [], notices = [], navigations = [];
  let instance;
  const call = async (action, args) => { calls.push({ action, args }); return reply(action, args); };
  vm.runInNewContext(fs.readFileSync(file, "utf8"), {
    Page: opts => { instance = opts; },
    wx: { showModal: options => options.success({ confirm:true }), showToast: ({ title }) => notices.push(title), navigateTo: opts => navigations.push(opts) },
    require(id) {
      if (id === "../../services/api") return { callFace: call, callStaff: call };
      if (id === "../../services/session") return { requireSession: () => ({ uid:"fixture-hq",role: "hq" }) };
      return require(path.resolve(path.dirname(file), id));
    }
  });
  instance.setData = function (patch) { Object.assign(this.data, patch); };
  return { instance, calls, notices, navigations };
}
const profile = {customerName:"示例", customerCode:"C1", birthDateLabel:"1990-01-01", storeId:"2", customerStatus:"ACTIVE"};
const input = (field, value) => ({currentTarget:{dataset:{field}},detail:{value}});
test("HQ opens the same camera and album editor for missing and existing customer photos", async () => {
  const read = file => fs.readFileSync(path.join(mini, file), "utf8");
  for (const hasProfilePhoto of [false, true]) {
    const { instance: p, navigations } = page("customer-detail", action => {
      if (action === "getCustomerProfile") return {
        customer: { ...profile, hasProfilePhoto }, permissions: { canUpdatePhoto: true },
        history: Object.fromEntries(["recharges", "refunds", "verifications", "experiences", "productPurchases"]
          .map(type => [type, { pageSize: 10 }]))
      };
      return {};
    });
    p.onLoad({ customerCode: profile.customerCode });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(p.data.session.role, "hq");
    assert.ok(p.data.profile, p.data.message);
    assert.equal(p.data.profile.hasProfilePhoto, hasProfilePhoto);
    p.updatePhoto();
    assert.equal(navigations.length, 1);
    assert.equal(navigations[0].url, "/pages/customer-face/index?customerCode=C1");
  }
  const editor = read("pages/customer-face/index.wxml");
  assert.match(editor, /<profile-photo-picker id="customerFaceCamera"/);
  assert.doesNotMatch(editor, /<camera-capture[ >]/);
  const picker = read("components/profile-photo-picker/index.wxml");
  for (const method of ["takePhoto", "chooseAlbum"]) {
    const button = picker.match(new RegExp('<button [^>]*bindtap="' + method + '"[^>]*>'));
    assert.ok(button);
    assert.doesNotMatch(button[0], /wx:if|wx:elif|hidden=/);
  }
  assert.match(picker, /从相册选择/);
});
test("correction only saves changed identity fields once, preserves the lookup and existing history", async () => {
  const {instance:p, calls} = page("customer-detail", (action,args) => ({...args}));
  const history = [{id: "order"}];
  p.setData({profile, canCorrectInfo:true, verifications:history, photoUrl:"qa"});
  p._teacherLookup = {customerName:"示例", customerCode:"C1"};
  p.editInfo();
  p.changeInfo(input("name","  "));
  await p.saveInfo();
  assert.equal(calls.length,0);
  p.changeInfo(input("name"," 修正后 "));
  p.changeInfo(input("birthDate","2000-02-29"));
  await Promise.all([p.saveInfo(),p.saveInfo()]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[{action:"correctCustomerInfo",args:{
    customerCode:"C1",expectedStoreId:"2",expectedName:"示例",expectedBirthDate:"1990-01-01",customerName:"修正后",birthDate:"2000-02-29"
  }}]);
  assert.equal(p._teacherLookup.customerName,"修正后");
  assert.equal(p.data.profile.customerCode,"C1");
  assert.equal(p.data.profile.birthDateLabel,"2000-02-29");
  assert.equal(p.data.verifications,history);
  assert.equal(p.data.photoUrl,"qa");
  assert.equal(p.data.correction,null);
});
test("failed or mismatched correction never replaces the profile, cancel discards the draft", async () => {
  const {instance:p} = page("customer-detail", () => ({customerCode:"C2"}));
  p.setData({profile,canCorrectInfo:true});
  p.editInfo();p.changeInfo(input("name","新姓名"));await p.saveInfo();
  assert.ok(p.data.correctionError);
  assert.equal(p.data.profile,profile);
  assert.equal(p.data.correction.name,"新姓名");
  p.cancelInfo();assert.equal(p.data.correction,null);
});
test("inactive customer keeps visible controls, all editing and messaging attempts give the same notice",async()=>{
  const {instance:p,calls,notices,navigations}=page("customer-detail");
  p.setData({profile:{...profile,customerStatus:"ARCHIVED"},canUpdatePhoto:true,canEditNotes:true,canSendMessages:true,canCorrectInfo:true});
  p.editInfo();p.updatePhoto();
  for(const section of ["notes","carePlan","operationSteps"]){
    p.setData({section});p.startEditNotes();assert.equal(p.data.notesEditing,false);
  }
  p.setData({messageText:"旧草稿"});await p.submitMessage();
  assert.deepEqual(notices,Array(6).fill(notice));
  assert.equal(p.data.correction,null);
  assert.deepEqual(calls,[]);assert.deepEqual(navigations,[]);
});
test("archived teacher, store, employee and brand cannot enter edit or password forms",async()=>{
  for(const [name,data,method,event] of [
    ["teacher-detail",{profile:{archived:true}},"editProfile"],
    ["store-detail",{storeHero:{archived:true},storeId:"1"},"editProfile"],
    ["store-subaccounts",{loading:false,allowed:true,groups:[{status:"ARCHIVED",rows:[{id:"2",status:"ARCHIVED"}]}]},"edit",{currentTarget:{dataset:{id:"2",status:"ARCHIVED"}}}],
    ...["edit","password","assign"].map(view=>["distributors",{profile:{status:"ARCHIVED"},session:{role:"hq"}},"navigate",{currentTarget:{dataset:{view}}}])
  ]){
    const {instance:p,notices,navigations,calls}=page(name);
    p.setData(data);if(name==="distributors"){p._alive=true;p.data.session.uid="fixture-hq";}await p[method](event);
    assert.deepEqual(notices,[notice],name+" "+method);
    assert.deepEqual(navigations,[]);assert.deepEqual(calls,[]);
  }
});
test("HQ teacher actions refresh membership after archive and never reset a password on the detail page", async () => {
  let status = "ACTIVE";
  const {instance:p, navigations, calls, notices} = page("teacher-detail", (action, args) => {
    if (action === "setStaffStatus") { status = args.status; return {}; }
    if (action === "listStaff") return {staff:[{teacher_id:"7", auth_uid:"qa", account_status:status}]};
    if (action === "getTeacherTeam") return {teacher:{isTeamLeader:false},members:{total:0}};
    if (action === "getTeacherExperienceEntitlements") return {entitlements:[], history:[]};
    throw new Error(action);
  });
  p.setData({teacherId:"7", staff:{teacher_id:"7"}, profile:{authUid:"qa",archived:false},teamLeader:true,teamReady:true,teamMutating:true});
  assert.equal(p.resetPassword, undefined);
  p.editProfile();
  await p.toggleStatus();
  assert.deepEqual(calls, []);
  assert.deepEqual(navigations, []);
  p.setData({teamMutating:false});
  await p.toggleStatus();
  assert.equal(p.data.profile.archived, true);
  assert.equal(p.data.teamLeader, false);
  assert.equal(p.data.teamReady, true);
  p.editProfile();
  assert.deepEqual(notices, [notice]);
  await p.toggleStatus();
  assert.equal(p.data.profile.archived, false);
  p.editProfile();
  assert.deepEqual(navigations.map(n => n.url), ["/pages/teacher-edit/index?teacherId=7"]);
  assert.deepEqual(calls.filter(c=>c.action==="setStaffStatus").map(c=>c.args.status), ["ARCHIVED","ACTIVE"]);
});
test("inactive account or inactive associated store/teacher fails before any password write",async()=>{
  const source=fs.readFileSync(path.resolve(mini,"../../cloudfunctions/staffAccount/index.js"),"utf8");
  const start=source.indexOf("async function main(event = {}, context = {})"), end=source.indexOf("\n}",start)+2;
  for(const [role,status,linked] of [["hq","ARCHIVED",true],["store","ACTIVE",false],["teacher","ACTIVE",false],["teacher","ARCHIVED",true]]){
    let writes=0;
    const main=vm.runInNewContext(source.slice(start,end)+"\nmain",{
      handleTrustedTeacherExperienceResetTimer:async()=>null,
      currentUser:async()=>({uid:"hq",profile:{staffId:1,role:"hq",accountStatus:"ACTIVE"}}),
      executeSql:async()=>[{id:"2",role_code:role,account_status:status,active_store:linked,active_teacher:linked}],
      requireHq(){},validatePassword:v=>v,sqlText:v=>v,databaseBoolean:Boolean,
      manager:()=>({user:{modifyUser(){writes++;}}}),fail:(message,code)=>{throw Object.assign(Error(message),{code});}
    });
    await assert.rejects(main({action:"resetPassword",uid:"qa",newPassword:"test-only"}),{message:notice,code:"ACCOUNT_INACTIVE"});
    assert.equal(writes,0);
  }
});
test("password recovery shows the inactive notice without changing login results or active self-service",async()=>{
  const source=fs.readFileSync(path.resolve(mini,"../../cloudfunctions/staffAccount/index.js"),"utf8");
  const start=source.indexOf("async function main(event = {}, context = {})"), end=source.indexOf("\n}",start)+2;
  let writes=0,events=0,blocked="",role="teacher",teacherStatus="ACTIVE";
  const main=vm.runInNewContext(source.slice(start,end)+"\nmain",{
    handleTrustedTeacherExperienceResetTimer:async()=>null,
    currentUser:async()=>{
      if(blocked)throw Object.assign(Error("登录不可用"),{code:blocked});
      return {uid:"qa",profile:{staffId:1,role,teacherStatus,accountStatus:"ACTIVE"}};
    },
    validatePassword:v=>v,
    manager:()=>({user:{modifyUser(){writes++;return {Data:{Success:true}};}}}),
    writeCredentialEvent:async()=>{events++;},
    fail:(message,code)=>{throw Object.assign(Error(message),{code});}
  });
  const reset=()=>main({action:"changeOwnPassword",newPassword:"test-only"});
  for(blocked of ["ARCHIVED_ACCOUNT","ARCHIVED_STORE","ARCHIVED_TEACHER"]){
    await assert.rejects(reset(),{message:notice,code:"ACCOUNT_INACTIVE"});
    await assert.rejects(main({action:"session"}),{code:blocked,message:"登录不可用"});
  }
  blocked="";
  teacherStatus="ARCHIVED";
  await assert.rejects(reset(),{message:notice,code:"ACCOUNT_INACTIVE"});
  assert.equal(writes,0);assert.equal(events,0);
  teacherStatus="ACTIVE";
  for(role of ["teacher","hq","store","distributor"])assert.equal((await reset()).ok,true);
  assert.equal(writes,4);assert.equal(events,4);
});
