"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function setup(){let definition,role='hq',reply=async()=>read(),confirmed=true;const calls=[],storage=new Map(),previous={};const read=()=>({ok:true,revision:'a'.repeat(32),pending:null,profile:{teacherId:'40',teacherCode:'T40',accountId:'4',authUid:'qa-teacher',teacherName:'老师示例',phone:'13900000004'}});
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../miniprogram-app/miniprogram/pages/teacher-edit/index.js'),'utf8'),{Page:d=>definition=d,Date,Math,getCurrentPages:()=>[previous,{}],wx:{getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),showModal:o=>o.success({confirm:confirmed}),navigateBack(){}},require:n=>n.endsWith("/save-result")?require("../miniprogram-app/miniprogram/services/save-result"):n.endsWith('/api')?{callStaff:async(a,p)=>{calls.push({action:a,...p});return reply(a,p);}}:{requireSession:roles=>roles.includes(role)?{uid:'qa-hq',role}:null}});
 const p={...definition,data:structuredClone(definition.data),setData(patch){for(const [key,value] of Object.entries(patch)){const parts=key.split('.');if(parts.length===2)this.data[parts[0]][parts[1]]=value;else this.data[key]=value;}}};return{p,calls,storage,previous,read,respond:r=>reply=r,role:r=>role=r,confirm:v=>confirmed=v};}
test('teacher editing is HQ-only; a phone change requires explicit confirmation',async()=>{
 for(const role of ['store','teacher']){const h=setup();h.role(role);await h.p.onLoad({teacherId:'40'});assert.equal(h.calls.length,0);}
 const h=setup();await h.p.onLoad({teacherId:'40'});h.p.data.form.phone='13900000005';h.confirm(false);await h.p.save();assert.equal(h.calls.length,1);assert.equal(h.storage.size,0);
});
test('teacher save refreshes the original profile and never sends client-supplied identity or status fields',async()=>{
 const h=setup();await h.p.onLoad({teacherId:'40'});h.p.data.form.teacherName='新老师';h.respond(async(a,p)=>{assert.equal(a,'saveTeacherProfile');assert.equal(p.teacherName,'新老师');assert.equal(p.uid,undefined);assert.equal(p.accountStatus,undefined);return{...h.read(),completed:true,profile:{...h.read().profile,teacherName:p.teacherName}};});await h.p.save();assert.equal(h.previous._needsProfileRefresh,true);assert.equal(h.storage.size,0);assert.equal(h.p.data.form.teacherName,'新老师');
});
test('an uncertain teacher save cannot be repeated; recovery only reads the original request',async()=>{
 const h=setup();await h.p.onLoad({teacherId:'40'});h.respond(async()=>{throw Error('synthetic timeout');});await h.p.save();assert.equal(h.p.data.pending,true);const count=h.calls.length;await h.p.save();assert.equal(h.calls.length,count);assert.equal(h.storage.size,1);h.respond(async(a,p)=>{assert.equal(a,'recoverTeacherProfileChange');assert.equal(p.teacherName,undefined);assert.equal(p.phone,undefined);return{...h.read(),completed:true};});await h.p.onShow();assert.equal(h.storage.size,0);
});
test('teacher password reset uses the current server identity, clears secrets, and keeps them out of local storage',async()=>{
 const h=setup();await h.p.onLoad({teacherId:'40'});h.p.editPassword();h.p.data.newPassword='Aa1!fixture';h.p.data.passwordConfirmation='Aa1!fixture';h.respond(async(a,p)=>{if(a==='getTeacherEditableProfile')return h.read();assert.equal(a,'resetPassword');assert.equal(p.uid,'qa-teacher');assert.equal(p.newPassword,'Aa1!fixture');assert.equal(h.storage.size,0);return{ok:true};});await h.p.savePassword();assert.equal(h.p.data.newPassword,'');assert.equal(h.p.data.passwordConfirmation,'');assert.equal(h.p.data.passwordEditing,false);h.p.data.newPassword='secret';h.p.onHide();assert.equal(h.p.data.newPassword,'');
});

test("Teacher save resolves an uncertain response automatically with no duplicate writes", async () => {
  const h = setup();
  await h.p.onLoad({teacherId:"40"});
  let reads = 0;
  h.respond(async action => {
    if (action === "saveTeacherProfile") throw Object.assign(new Error("timeout"), { submissionUncertain: true });
    if (++reads === 1) return { notFound: true };
    return { ...h.read(), completed: true };
  });
  await Promise.all([h.p.save(), h.p.save(), h.p.onShow()]);
  const [save, ...lookups] = h.calls.slice(1);
  assert.equal(save.action, "saveTeacherProfile");
  assert.ok(save.clientRequestId);
  assert.equal(lookups.length, 2);
  for (const request of lookups) {
    assert.equal(request.action, "recoverTeacherProfileChange");
    assert.equal(request.clientRequestId, save.clientRequestId);
    assert.deepEqual(Object.keys(request).sort(), ["action","clientRequestId", ...Object.keys({teacherId:"40"})].sort());
  }
  assert.equal(h.p.data.pending, false);
  assert.equal(h.p.data.error, false);
  assert.equal(h.storage.size, 0);
  assert.equal(h.previous._needsProfileRefresh, true);
});

test("missing receipts never unlock a save or permit a new request", async () => {
 const h=setup();await h.p.onLoad({teacherId:"40"});let writes=0;
 h.respond(async action=>{if(action.startsWith("save")){writes++;throw Object.assign(Error("timeout"),{submissionUncertain:true})}return {...h.read(),notFound:true}});
 await h.p.save();const id=h.p._requestId;assert.equal(h.p.data.pending,true);assert.equal(h.storage.size,1);
 await h.p.save();assert.equal(writes,1);assert.equal(h.p._requestId,id);
 h.respond(async()=>({...h.read(),completed:true}));await h.p.onShow();
 assert.equal(h.p.data.pending,false);assert.equal(h.storage.size,0);assert.equal(writes,1);
});

test("a competing profile operation names its actual actor and blocks submission",async()=>{
 const h=setup();h.respond(async()=>({...h.read(),pending:{requestId:"owned-by-other",owned:false,actorName:"总部甲"}}));
 await h.p.onLoad({teacherId:"40"});assert.equal(h.p.data.message,"总部甲正在操作，请稍后再试");
 const before=h.calls.length;await h.p.save();assert.equal(h.calls.length,before);assert.equal(h.storage.size,0);
});
