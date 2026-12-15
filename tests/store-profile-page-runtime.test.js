"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path"),crypto=require("node:crypto");
const root=path.join(__dirname,".."),source=fs.readFileSync(path.join(root,"miniprogram-app/miniprogram/pages/store-edit/index.js"),"utf8");
function fixture(){let definition,session={uid:"qa-hq",role:"hq"},respond=async()=>read(),confirm=true;const calls=[],storage=new Map(),previous={};
 function read(){return{ok:true,revision:"a".repeat(32),pending:null,profile:{storeId:"10",authUid:"qa-store",storeName:"示例门店",province:"广东省",city:"广州市",district:"天河区",addressDetail:"示例地址",contactName:"联系人",contactPhone:"13900000002"}};}
 vm.runInNewContext(source,{Page:d=>definition=d,Date,Math,getCurrentPages:()=>[previous,{}],wx:{getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),showModal:o=>o.success({confirm}),navigateBack(){}},require(n){if(n.endsWith("/save-result"))return require("../miniprogram-app/miniprogram/services/save-result");return n.endsWith("/api")?{callStaff:async(action,payload)=>{calls.push({action,...payload});return respond(action,payload);}}:{requireSession:roles=>roles.includes(session.role)?session:null};}});
 const p={...definition,data:structuredClone(definition.data),setData(patch){for(const [key,value]of Object.entries(patch)){const parts=key.split('.');if(parts.length===2)this.data[parts[0]][parts[1]]=value;else this.data[key]=value;}}};
 return{p,calls,storage,previous,read,respond:f=>respond=f,session:s=>session=s,confirm:v=>confirm=v};
}
test("only HQ can read or edit a store; a late response for a changed account is discarded",async()=>{
 for(const role of ['store','teacher']){const h=fixture();h.session({uid:'other',role});await h.p.onLoad({storeId:'10'});assert.equal(h.calls.length,0);}
 const h=fixture();let resolve;h.respond(()=>new Promise(r=>resolve=r));const loading=h.p.onLoad({storeId:'10'});h.session({uid:'another-hq',role:'hq'});resolve(h.read());await loading;assert.equal(h.p.data.revision,'');
});
test("invalid phone is rejected before any save; cancelling a rebind writes nothing",async()=>{
 const h=fixture();await h.p.onLoad({storeId:'10'});h.p.data.form.contactPhone='123';await h.p.save();assert.equal(h.calls.length,1);assert.match(h.p.data.message,/11位/);
 h.p.data.form.contactPhone='13900000005';h.confirm(false);await h.p.save();assert.equal(h.calls.length,1);assert.equal(h.storage.size,0);
});
test("a confirmed phone save preserves scoped request, trusts readback and refreshes the store detail",async()=>{
 const h=fixture();await h.p.onLoad({storeId:'10'});h.p.data.form.contactPhone='13900000005';
 h.respond(async(action,payload)=>{assert.equal(h.storage.size,1);assert.equal(payload.confirmPhoneChange,true);return{...h.read(),completed:true,profile:{...h.read().profile,contactPhone:payload.contactPhone}};});
 await h.p.save();assert.equal(h.p.data.originalPhone,'13900000005');assert.equal(h.p.data.pending,false);assert.equal(h.storage.size,0);assert.equal(h.previous._needsProfileRefresh,true);
 assert.deepEqual(Object.keys(h.calls[1]).filter(k=>/password|uid|role/i.test(k)),[]);
});
test("a lost reply locks further saves; recovery never resubmits form fields",async()=>{
 const h=fixture();await h.p.onLoad({storeId:'10'});h.respond(async()=>{throw Error('synthetic timeout');});await h.p.save();assert.equal(h.p.data.pending,true);assert.equal(h.storage.size,1);
 const count=h.calls.length;await h.p.save();assert.equal(h.calls.length,count);
 h.respond(async(action,payload)=>{assert.equal(action,'recoverStoreProfileChange');assert.equal(payload.contactPhone,undefined);return{...h.read(),completed:true};});await h.p.onShow();assert.equal(h.p.data.pending,false);assert.equal(h.storage.size,0);
});
test("another headquarters pending save disables editing without adopting its request",async()=>{
 const h=fixture();h.respond(async()=>({...h.read(),pending:{requestId:'other_hq_request',owned:false}}));await h.p.onLoad({storeId:'10'});assert.equal(h.p.data.otherPending,true);await h.p.save();assert.equal(h.calls.length,1);assert.equal(h.storage.size,0);
});
test("unloading suppresses a late save result while retaining its request for recovery",async()=>{
 const h=fixture();await h.p.onLoad({storeId:'10'});let resolve;h.respond(()=>new Promise(r=>resolve=r));const saving=h.p.save();h.p.onUnload();resolve({...h.read(),completed:true});await saving;assert.equal(h.storage.size,1);assert.equal(h.previous._needsProfileRefresh,undefined);
});
test("store editing preserves Magic Skin outside the separately approved discovery/name fixes",()=>{
 const ble=fs.readFileSync(path.join(root,'miniprogram-app/miniprogram/services/ble-verification.js'));
 let frozen=require('./helpers/ble-prefix-baseline')(ble.toString());
 for(const [start,end] of [['function deviceName(device) {','\nfunction localProtocolError'],['  async discover(qr) {','\n  async connect(device)']]){const a=frozen.indexOf(start),b=frozen.indexOf(end,a);assert.ok(a>=0&&b>a);frozen=frozen.slice(0,a)+'/* approved scan section */'+frozen.slice(b);}
 assert.equal(crypto.createHash('sha256').update(frozen).digest('hex'),'330244426e4d3b66e08fa2a3b6d2eb36cd9518583b6254485f2a271d303a2a47');
});

test("store password reset uses the existing HQ API and never persists the password",async()=>{
 const h=fixture();await h.p.onLoad({storeId:'10'});h.p.editPassword();h.p.data.newPassword='Aa1!fixture';h.p.data.passwordConfirmation='Aa1!fixture';
 h.respond(async(action,payload)=>{if(action==='getStoreEditableProfile')return h.read();assert.equal(action,'resetPassword');assert.equal(payload.uid,'qa-store');assert.equal(payload.newPassword,'Aa1!fixture');assert.equal(h.storage.size,0);return{ok:true};});
 await h.p.savePassword();assert.equal(h.p.data.newPassword,'');assert.equal(h.p.data.passwordConfirmation,'');assert.equal(h.p.data.passwordEditing,false);assert.match(h.p.data.passwordMessage,/已修改/);
});
test("store password confirmation errors do not call Auth and hiding clears both secret inputs",async()=>{
 const h=fixture();await h.p.onLoad({storeId:'10'});h.p.data.newPassword='Aa1!fixture';h.p.data.passwordConfirmation='Different1!';await h.p.savePassword();assert.equal(h.calls.length,1);h.p.onHide();assert.equal(h.p.data.newPassword,'');assert.equal(h.p.data.passwordConfirmation,'');
});

test("Store save resolves an uncertain response automatically with no duplicate writes", async () => {
  const h = fixture();
  await h.p.onLoad({storeId:"10"});
  let reads = 0;
  h.respond(async action => {
    if (action === "saveStoreProfile") throw Object.assign(new Error("timeout"), { submissionUncertain: true });
    if (++reads === 1) return { notFound: true };
    return { ...h.read(), completed: true };
  });
  await Promise.all([h.p.save(), h.p.save(), h.p.onShow()]);
  const [save, ...lookups] = h.calls.slice(1);
  assert.equal(save.action, "saveStoreProfile");
  assert.ok(save.clientRequestId);
  assert.equal(lookups.length, 2);
  for (const request of lookups) {
    assert.equal(request.action, "recoverStoreProfileChange");
    assert.equal(request.clientRequestId, save.clientRequestId);
    assert.deepEqual(Object.keys(request).sort(), ["action","clientRequestId", ...Object.keys({storeId:"10"})].sort());
  }
  assert.equal(h.p.data.pending, false);
  assert.equal(h.p.data.error, false);
  assert.equal(h.storage.size, 0);
  assert.equal(h.previous._needsProfileRefresh, true);
});

test("missing receipts never unlock a save or permit a new request", async () => {
 const h=fixture();await h.p.onLoad({storeId:"10"});let writes=0;
 h.respond(async action=>{if(action.startsWith("save")){writes++;throw Object.assign(Error("timeout"),{submissionUncertain:true})}return {...h.read(),notFound:true}});
 await h.p.save();const id=h.p._requestId;assert.equal(h.p.data.pending,true);assert.equal(h.storage.size,1);
 await h.p.save();assert.equal(writes,1);assert.equal(h.p._requestId,id);
 h.respond(async()=>({...h.read(),completed:true}));await h.p.onShow();
 assert.equal(h.p.data.pending,false);assert.equal(h.storage.size,0);assert.equal(writes,1);
});

test("a competing profile operation names its actual actor and blocks submission",async()=>{
 const h=fixture();h.respond(async()=>({...h.read(),pending:{requestId:"owned-by-other",owned:false,actorName:"总部甲"}}));
 await h.p.onLoad({storeId:"10"});assert.equal(h.p.data.message,"总部甲正在操作，请稍后再试");
 const before=h.calls.length;await h.p.save();assert.equal(h.calls.length,before);assert.equal(h.storage.size,0);
});
