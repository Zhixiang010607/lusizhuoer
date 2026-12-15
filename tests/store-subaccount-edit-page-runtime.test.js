"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function setup(role='store'){
 let definition,respond=async()=>read();const calls=[],storage=new Map(),parent={};
 const read=()=>({ok:true,revision:'a'.repeat(32),pending:null,profile:{storeId:'10',staffId:'100',authUid:'fixture-child',name:'子账号示例',phone:'13900001000',status:'ACTIVE'}});
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../miniprogram-app/miniprogram/pages/store-subaccount-edit/index.js'),'utf8'),{Page:p=>definition=p,Date,Math,getCurrentPages:()=>[parent,{}],wx:{getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),showModal:o=>o.success({confirm:true}),navigateBack(){}},require:n=>n.endsWith("/save-result")?require("../miniprogram-app/miniprogram/services/save-result"):n.endsWith('/api')?{callStaff:async(a,p)=>{calls.push({action:a,...p});return respond(a,p);}}:{requireSession:roles=>roles.includes(role)?{uid:'fixture-manager',role}:null}});
 const p={...definition,data:structuredClone(definition.data),setData(patch){for(const[k,v]of Object.entries(patch)){const parts=k.split('.');if(parts.length===2)this.data[parts[0]][parts[1]]=v;else this.data[k]=v;}}};
 return{p,read,calls,storage,parent,reply:r=>respond=r};
}
test('child editing supplies the store and child IDs; server still decides manager access',async()=>{
 const blocked=setup('teacher');await blocked.p.onLoad({storeId:'10',staffId:'100'});assert.equal(blocked.calls.length,0);
 const hq=setup('hq');await hq.p.onLoad({storeId:'10',staffId:'100'});assert.equal(hq.calls.length,0);
 for(const role of ['distributor','store']){const h=setup(role);await h.p.onLoad({storeId:'10',staffId:'100'});assert.equal(h.calls[0].storeId,'10');assert.equal(h.calls[0].staffId,'100');h.p.data.form.phone='13900001001';h.reply(async(a,p)=>{assert.equal(a,'saveStoreSubaccountProfile');assert.equal(p.uid,undefined);assert.equal(p.storeId,'10');return{...h.read(),completed:true,profile:{...h.read().profile,phone:p.phone}};});await h.p.save();assert.equal(h.parent._needsProfileRefresh,true);assert.match(h.p.data.message,/1001/);assert.equal(h.storage.size,0);}
});
test('an occupied phone never displays success or silently repeats the save',async()=>{
 const h=setup();await h.p.onLoad({storeId:'10',staffId:'100'});h.p.data.form.phone='13900001999';h.reply(async()=>{throw Object.assign(new Error('该手机号已被占用，本次没有保存'),{code:'CHILD_EDIT_PHONE_TAKEN'});});await h.p.save();assert.equal(h.p.data.error,true);assert.match(h.p.data.message,/没有保存/);const count=h.calls.length;await h.p.save();assert.equal(h.calls.length,count);
 h.reply(async(a,p)=>{assert.equal(a,'recoverStoreSubaccountProfileChange');assert.equal(p.phone,undefined);return{...h.read(),failed:true};});await h.p.onShow();assert.equal(h.storage.size,0);assert.equal(h.p.data.pending,false);assert.equal(h.p.data.error,true);
});
test('password reset uses the scoped child endpoint and never persists or replays a password',async()=>{
 const h=setup();await h.p.onLoad({storeId:'10',staffId:'100'});h.p.editPassword();h.p.data.newPassword='Aa1!fixture';h.p.data.passwordConfirmation='Aa1!fixture';
 h.reply(async(a,p)=>{if(a==='getStoreSubaccountEditableProfile')return h.read();assert.equal(a,'resetStoreSubaccountPassword');assert.equal(p.uid,undefined);assert.equal(p.storeId,'10');assert.equal(p.staffId,'100');assert.equal(p.newPassword,'Aa1!fixture');assert.equal(h.p.data.newPassword,'');assert.ok(!JSON.stringify([...h.storage.values()]).includes('Aa1!fixture'));return{...h.read(),completed:true,operationKind:'PASSWORD'};});
 await h.p.savePassword();assert.equal(h.p.data.pending,false);assert.equal(h.p.data.passwordEditing,false);assert.match(h.p.data.message,/密码已修改/);assert.equal(h.storage.size,0);
});

test('returning after store reassignment drops brand edit fields and requires a fresh authorized profile',async()=>{
 const h=setup('distributor'),p=h.p;
 await p.onLoad({storeId:'10',staffId:'100'});
 assert.ok(p.data.revision);
 p.onHide();
 assert.equal(p.data.form.phone,'');
 h.reply(async()=>{throw Error('已解除分配');});
 await p.onShow();
 assert.equal(p.data.revision,'');
 assert.equal(p.data.accountReady,false);
 assert.equal(p.data.error,true);
 await p.save();
 assert.equal(h.calls.length,2);
});

test("StoreSubaccount save resolves an uncertain response automatically with no duplicate writes", async () => {
  const h = setup();
  await h.p.onLoad({storeId:"10",staffId:"100"});
  let reads = 0;
  h.reply(async action => {
    if (action === "saveStoreSubaccountProfile") throw Object.assign(new Error("timeout"), { submissionUncertain: true });
    if (++reads === 1) return { notFound: true };
    return { ...h.read(), completed: true };
  });
  await Promise.all([h.p.save(), h.p.save(), h.p.onShow()]);
  const [save, ...lookups] = h.calls.slice(1);
  assert.equal(save.action, "saveStoreSubaccountProfile");
  assert.ok(save.clientRequestId);
  assert.equal(lookups.length, 2);
  for (const request of lookups) {
    assert.equal(request.action, "recoverStoreSubaccountProfileChange");
    assert.equal(request.clientRequestId, save.clientRequestId);
    assert.deepEqual(Object.keys(request).sort(), ["action","clientRequestId", ...Object.keys({storeId:"10",staffId:"100"})].sort());
  }
  assert.equal(h.p.data.pending, false);
  assert.equal(h.p.data.error, false);
  assert.equal(h.storage.size, 0);
  assert.equal(h.parent._needsProfileRefresh, true);
});

test("missing receipts never unlock a save or permit a new request", async () => {
 const h=setup();await h.p.onLoad({storeId:"10",staffId:"100"});let writes=0;
 h.reply(async action=>{if(action.startsWith("save")){writes++;throw Object.assign(Error("timeout"),{submissionUncertain:true})}return {...h.read(),notFound:true}});
 await h.p.save();const id=h.p._requestId;assert.equal(h.p.data.pending,true);assert.equal(h.storage.size,1);
 await h.p.save();assert.equal(writes,1);assert.equal(h.p._requestId,id);
 h.reply(async()=>({...h.read(),completed:true}));await h.p.onShow();
 assert.equal(h.p.data.pending,false);assert.equal(h.storage.size,0);assert.equal(writes,1);
});

test("a competing profile operation names its actual actor and blocks submission",async()=>{
 const h=setup();h.reply(async()=>({...h.read(),pending:{requestId:"owned-by-other",owned:false,actorName:"总部甲"}}));
 await h.p.onLoad({storeId:"10",staffId:"100"});assert.equal(h.p.data.message,"总部甲正在操作，请稍后再试");
 const before=h.calls.length;await h.p.save();assert.equal(h.calls.length,before);assert.equal(h.storage.size,0);
});
