"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const mini=path.resolve(__dirname,"../miniprogram-app/miniprogram"),read=p=>fs.readFileSync(path.join(mini,p),"utf8"),clone=x=>JSON.parse(JSON.stringify(x));
const config=require(path.join(mini,"config/env"));
function apiFixture(role){
 const calls=[],module={exports:{}};
 vm.runInNewContext(read("services/api.js"),{module,exports:module.exports,wx:{getStorageSync:()=>({role})},require(id){if(id==="../config/env")return config;if(id==="./cloudbase")return{getApp:()=>({callFunction:async request=>{calls.push(clone(request));return{result:request.name===config.ratingFunction?{success:true,data:{sentinel:"rating"}}:{ok:true,data:{sentinel:"dealer-rating"}}};}})};throw Error(id);}});
 return{api:module.exports,calls};
}
test("the three existing roles keep their original cloud destinations and payloads",async()=>{
 for(const role of ["hq","store","teacher"]){const{api,calls}=apiFixture(role);
  await api.callFace("prepareVerification",{unitCount:3});await api.callPhoto("getVerificationPhotos",{recordId:"7"});await api.callStaff("listStores");
  assert.equal((await api.callRating("getForStaff",{verificationId:"7"})).sentinel,"rating");
  assert.deepEqual(calls.map(c=>c.name),[config.faceFunction,config.photoFunction,config.staffFunction,config.ratingFunction]);
  assert.deepEqual(calls[0].data,{action:"prepareVerification",unitCount:3});
 }
});
test("distributor reads use the separate service while session and own password retain staff identity",async()=>{
 const{api,calls}=apiFixture("distributor");await api.callFace("queryStoreCustomers");await api.callPhoto("getVerificationPhotos");await api.callStaff("listStores");
 assert.equal((await api.callRating("queryRatingAnalysis")).sentinel,"dealer-rating");
 await api.callStaff("session");await api.callStaff("changeOwnPassword",{newPassword:"synthetic-only"});
 assert.deepEqual(calls.map(c=>c.name),[config.distributorFunction,config.distributorFunction,config.distributorFunction,config.distributorFunction,config.staffFunction,config.staffFunction]);
 await api.callDistributor("listStores",{action:"reviewOrder",distributorId:"9"});
 assert.deepEqual(calls.at(-1).data,{action:"listStores",distributorId:"9"},"payload cannot replace the explicit read action");
});
function pageFixture(file,role,reply){
 let definition;const calls=[],denied=[],navigations=[],storage=new Map();
 const session={uid:"fixture-"+role,role,staffId:"1"};
 const profile={staffId:"8",name:"合成经销商",contactName:"负责人",phone:"13900009000",status:"ACTIVE",storeIds:["10"]};
 const stores=[{id:"10",store_name:"名下示例店",store_status:"ACTIVE",contact_name:"负责人",contact_phone:"13900008000",distributor_id:"8"},{id:"20",store_name:"未分配店",store_status:"ACTIVE",contact_name:"联系人",contact_phone:"13900008001",distributor_id:null},{id:"30",store_name:"其他经销商店",store_status:"ACTIVE",distributor_id:"9"}];
 const call=async(action,payload)=>{calls.push({action,payload:clone(payload||{})});if(reply)return reply(action,payload);if(action==="getDistributorAccount")return{profile:clone(profile),revision:"fixture-revision",pending:null};if(action==="listDistributors")return{rows:[]};if(action==="listDistributorStoreCandidates")return{rows:clone(stores)};if(action==="listStores")return{stores:[clone(stores[0])]};return{ok:true};};
 vm.runInNewContext(read(file),{Page:v=>definition=v,require(id){
  if(id==="../../services/api")return{callStaff:call,callFace:call,callDistributor:call};
  if(id==="../../services/session")return{requireSession:allowed=>{if(allowed&&!Array.from(allowed).includes(role)){denied.push(Array.from(allowed));return null;}return session;}};
  return require(path.resolve(path.dirname(path.join(mini,file)),id));
 },wx:{getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),setNavigationBarTitle(){},nextTick:fn=>fn(),showModal:({success})=>success({confirm:true}),navigateTo:v=>navigations.push(v.url),navigateBack(){},redirectTo:v=>navigations.push(v.url),stopPullDownRefresh(){}},console});
 const page={...definition,data:clone(definition.data),setData(p,cb){Object.assign(this.data,clone(p));cb?.();}};
 return{page,calls,denied,navigations,storage,setSession(value){Object.assign(session,value);role=value.role||role;}};
}
test("every region-management view denies non-HQ roles before making any service request",async()=>{
 for(const view of ["directory","create","detail","edit","password","assign"]){for(const role of ["store","teacher","distributor"]){
  const r=pageFixture("pages/distributors/index.js",role);r.page.onLoad({view,staffId:"8"});await r.page.read();
  assert.equal(r.denied.length,1,view+" "+role);assert.equal(r.calls.length,0);
 }}
 for(const role of ["hq","store","teacher"]){const r=pageFixture("pages/distributors/index.js",role);r.page.onLoad({view:"stores"});assert.equal(r.denied.length,1);assert.equal(r.calls.length,0);}
});
test("only a confirmed assignment receipt changes the two store lists",async()=>{
 const r=pageFixture("pages/distributors/index.js","hq"),p=r.page;
 p.onLoad({view:"assign",staffId:"8"});await p.read();
 const ids=()=>p.data.groups.flatMap(g=>g.rows.map(s=>s.id));
 assert.deepEqual(ids(),["10"]);assert.deepEqual(p.data.storeOptions.map(s=>s.id),["20"]);
 const select=value=>p.chooseStore({detail:{value}});
 select(1);assert.deepEqual(ids(),["10"]);assert.equal(p.data.candidateId,"20");
 select(0);await p.confirmStore();assert.equal(r.calls.filter(c=>c.action==="saveDistributorStores").length,0);
 select(1);await Promise.all([p.confirmStore(),p.confirmStore()]);
 const saves=r.calls.filter(c=>c.action==="saveDistributorStores");
 assert.equal(saves.length,1);assert.deepEqual(saves[0].payload.storeIds,["10","20"]);assert.deepEqual(ids(),["10"]);
 await p.result({completed:true,revision:"new",profile:{...p.data.profile,storeIds:["10","20"]}});
 assert.deepEqual(ids(),["10","20"]);assert.equal(p.data.candidateId,"");assert.deepEqual(p.data.storeOptions,[]);
 await p.removeStore({currentTarget:{dataset:{id:"20"}}});assert.deepEqual(ids(),["10","20"]);
 const writes=r.calls.filter(c=>c.action==="saveDistributorStores");
 assert.equal(writes.length,2);
 assert.deepEqual(writes.at(-1).payload.storeIds,["10"]);
 assert.equal(r.calls.at(-1).action,"recoverDistributorOperation");
 assert.deepEqual(r.calls.at(-1).payload,{clientRequestId:writes.at(-1).payload.clientRequestId});
 await p.result({completed:true,revision:"next",profile:{...p.data.profile,storeIds:["10"]}});
 assert.deepEqual(ids(),["10"]);assert.deepEqual(p.data.storeOptions.map(s=>s.id),["20"]);
});
test("directory opens account first and its dashboard uses native back",()=>{
 const r=pageFixture("pages/distributors/index.js","hq");r.page.onLoad({view:"directory"});
 r.page.openAccount({currentTarget:{dataset:{id:"8"}}});
 assert.match(r.navigations[0],/index\?view=detail&staffId=8/);
 assert.doesNotMatch(read("pages/distributors/overview.wxml"),/返回区域管理|返回品牌商管理|账号资料/);
 const layout=read("pages/distributors/index.wxml");
 assert.match(layout,/bindtap="overview">业务汇总<\/button>/);
 assert.match(layout,/search-actions"><button class="secondary" data-view="edit"[^>]*>修改资料/);
 assert.match(layout,/基本资料<[^]*?view === 'edit'[^]*?data-view="password"[^>]*>修改密码/);
});
test("HQ distributor report calls always retain the selected distributor, including paging and export reads",async()=>{
 const r=pageFixture("pages/distributors/overview.js","hq");r.page.onLoad({distributorId:"8"});
 await r.page.callDashboard("getHqDashboard",{mode:"ranking",pageNumber:2,distributorId:"9"});
 assert.deepEqual(r.calls.at(-1).payload,{mode:"ranking",pageNumber:2,distributorId:"8"});
 for(const role of ["store","teacher","distributor"]){const denied=pageFixture("pages/distributors/overview.js",role);denied.page.onLoad({distributorId:"8"});assert.equal(denied.denied.length,1);assert.equal(denied.calls.length,0);}
});
test("the distributor server and SQL contracts reject writer actions, foreign roles and duplicate ownership",()=>{
 const root=path.resolve(mini,"../.."),source=fs.readFileSync(path.join(root,"cloudfunctions/distributorPortal/index.js"),"utf8");
 const actions=source.match(/const ACTIONS=new Set\((\[[^\n]+\])\)/)[1];
 for(const writer of ["prepareVerification","finalizeVerification","reviewOrder","issueForReceipt","saveCustomerNotes","setStaffStatus"])assert(!JSON.parse(actions).includes(writer));
 assert.match(source,/membershipRevision\(afterCaller\)!==before/);assert.match(source,/actor\.role_code==='distributor'&&target&&target!==String\(actor\.id\)/);
 const sql=fs.readFileSync(path.join(root,"database/cloudbase-console/109-01-distributor-accounts.sql"),"utf8");
 assert.match(sql,/UNIQUE\(store_id\)/);assert.match(sql,/pg_advisory_xact_lock/);assert.match(sql,/FOR SHARE/);assert.doesNotMatch(sql,/CREATE OR REPLACE FUNCTION[^;]*(?:finalize|reserve|deduct)/i);
 assert.equal(sql,fs.readFileSync(path.join(root,"database/migrations/109_distributor_accounts.sql"),"utf8"));
});
test("direct calls to the legacy staff function cannot give a distributor management or review access",async()=>{
 const source=fs.readFileSync(path.resolve(mini,"../../cloudfunctions/staffAccount/index.js"),"utf8");
 const start=source.indexOf('async function main(event = {}, context = {})'),end=source.indexOf('\n}',start)+2;
 let main,required=0;vm.runInNewContext(source.slice(start,end)+'\nexpose(main);',{
  expose:fn=>main=fn,handleTrustedTeacherExperienceResetTimer:async()=>null,
  currentUser:async()=>({uid:'dealer-fixture',profile:{role:'distributor',staffId:'8'}}),
  fail:(message,code)=>{throw Object.assign(new Error(message),{code});},
  require(){required++;throw Error('No protected module may be reached');}
 });
 for(const action of ['listDistributors','saveDistributorStores','setStaffStatus','provisionStaff','resetPassword','listStaff','listStores','getHqDashboard','reviewOrder','reviewRetailProductPurchase','setTeacherTeamLeader']){
  await assert.rejects(main({action}),error=>error.code==='FORBIDDEN',action);
 }
 assert.equal(required,0);
});

for(const action of ['resetPassword','changeOwnPassword'])test(action+' requires explicit Auth success before recording password success',async()=>{
 const source=fs.readFileSync(path.resolve(mini,'../../cloudfunctions/staffAccount/index.js'),'utf8'),start=source.indexOf('async function main(event = {}, context = {})'),end=source.indexOf('\n}',start)+2;
 for(const result of [{},{Data:{}},{Data:{Success:false}},{Data:{Success:true}}]){
  let main,writes=0,audits=0;vm.runInNewContext(source.slice(start,end)+'\nexpose(main);',{
   expose:fn=>main=fn,handleTrustedTeacherExperienceResetTimer:async()=>null,currentUser:async()=>({uid:'hq-fixture',profile:{role:'hq',staffId:'1',accountStatus:'ACTIVE'}}),requireHq:()=>{},validatePassword:v=>v,sqlText:v=>"'"+v+"'",
   databaseBoolean:v=>!!v,executeSql:async()=>[{id:'2',auth_uid:'target-fixture',role_code:'store',active_store:true,account_status:'ACTIVE'}],manager:()=>({user:{modifyUser:async()=>{writes++;return result;}}}),writeCredentialEvent:async()=>{audits++;},fail:(message,code)=>{throw Object.assign(new Error(message),{code});}
  });
  if(result.Data?.Success===true){assert.equal((await main({action,uid:'target-fixture',newPassword:'Aa1!fixture'})).ok,true);assert.equal(audits,1);}
  else{await assert.rejects(main({action,uid:'target-fixture',newPassword:'Aa1!fixture'}),e=>e.code==='AUTH_PASSWORD_UNCONFIRMED');assert.equal(audits,0);}
  assert.equal(writes,1);
 }
});

test('distributor styles stay inside their package and preserve the existing directory table design',()=>{
 const root=path.resolve(mini,'pages/distributors'),base=fs.readFileSync(path.join(root,'directory-base.wxss'),'utf8');
 assert.equal(base,fs.readFileSync(path.join(mini,'pages/hq-directory/index.wxss'),'utf8'));
 assert.doesNotMatch(fs.readFileSync(path.join(root,'index.wxss'),'utf8'),/@import\s+["']\.\.\/hq-directory\//);
});

test('a late create error cannot update an unloaded page or lose its durable recovery request',async()=>{
 let rejectCreate;const h=pageFixture('pages/distributors/index.js','hq',async action=>{if(action==='createDistributorAccount')return new Promise((_,reject)=>rejectCreate=reject);return{pendingResult:true};});
 h.page.onLoad({view:'create'});await new Promise(r=>setImmediate(r));
 const first=h.page.submit('createDistributorAccount',{name:'合成',initialPassword:'Aa1!never-store'});await h.page.submit('createDistributorAccount',{name:'duplicate'});assert.equal(h.calls.length,1);assert.equal(JSON.stringify([...h.storage.values()]).includes('Aa1!never-store'),false);
 h.page.onUnload();let lateUpdates=0;const setData=h.page.setData;h.page.setData=function(...args){lateUpdates++;return setData.apply(this,args);};rejectCreate(Error('synthetic acknowledgement lost'));await first;
 assert.equal(lateUpdates,0);assert.equal(h.storage.size,1);assert.equal(h.page.data.password,'');assert.equal(h.page.data.pending.owned,true);
 assert.match([...h.storage.values()][0].requestId,/^dealer_/);assert.equal(h.calls.filter(c=>c.action==='createDistributorAccount').length,1);
});

test('edit uses the original request after an uncertain save and detail reloads on return',async()=>{
 const file='pages/distributors/index.js';
 const profile={staffId:'8',status:'ACTIVE',name:'原名称',contactName:'负责人',phone:'13900009000',storeIds:[]};
 const reply=async(action,body)=>{
  if(action==='listDistributorStoreCandidates')return{rows:[]};
  if(action==='getDistributorAccount')return{profile:{...profile},revision:'v1'};
  if(action==='saveDistributorProfile'){profile.name=body.name;throw Error('保存回执未送达');}
  if(action==='recoverDistributorOperation')return{completed:true,profile:{...profile},revision:'v2'};
  throw Error(action);
 };
 const detail=pageFixture(file,'hq',reply),edit=pageFixture(file,'hq',reply);
 detail.page.onLoad({view:'detail',staffId:'8'});
 await new Promise(r=>setImmediate(r));
 detail.page.navigate({currentTarget:{dataset:{view:'edit'}}});
 edit.page.onLoad({view:'edit',staffId:'8'});
 await new Promise(r=>setImmediate(r));
 edit.page.setData({name:'新名称'});
 await edit.page.save();
 const requestId=edit.calls.find(c=>c.action==="saveDistributorProfile").payload.clientRequestId;
 assert.equal(edit.calls.filter(c=>c.action==='saveDistributorProfile').length,1);
 assert.deepEqual(edit.calls.at(-1),{action:'recoverDistributorOperation',payload:{clientRequestId:requestId}});
 assert.equal(edit.page.data.pending,null);
 edit.page.setPending({owned:false,requestId:'other'});
 const count=edit.calls.length;await edit.page.save();assert.equal(edit.calls.length,count);
 assert.equal(detail.page.data.profile.name,'原名称');
 await detail.page.onShow();
 assert.equal(detail.page.data.profile.name,'新名称');
});

test("brand portal needs its own authenticated invocation rule even when staff calls work",()=>{
 const check=require("./check-distributor-invoke.cjs");
 const allow={invoke:"auth.loginType != 'ANONYMOUS' && auth != null"};
 const rules={"*":{invoke:false},staffAccount:allow};
 const inspect=()=>check({meta:{target:{envId:config.envId}},data:{AclTag:"CUSTOM",Rule:JSON.stringify(rules)}});
 assert.throws(inspect,/品牌商查询服务/);
 rules.distributorPortal={invoke:"auth != null"};
 assert.throws(inspect,/品牌商查询服务/);
 rules.distributorPortal=allow;
 inspect();
 rules["*"].invoke=true;
 assert.throws(inspect,/默认拒绝/);
});

test("brand management presents brand labels without rewriting saved account names",async()=>{
 const file="pages/distributors/index.js";
 const {page}=pageFixture(file,"hq");
 page.onLoad({view:"directory"});await page.read();
 assert.equal(page.data.title,"品牌商管理");
 assert.match(read("pages/home/index.wxml"),/data-type="region" bindtap="openManagement"[^>]*>品牌商管理<\/view>/);
 for(const name of [file,"pages/home/index.wxml","pages/distributors/overview.js"])assert.doesNotMatch(read(name),/区域管理/);
 assert.deepEqual(clone(page.data.groups.map(g=>g.label)),["活跃品牌商","封存品牌商"]);
 const detail=pageFixture(file,"hq").page;
 detail.onLoad({view:"detail",staffId:"8"});await detail.read();
 assert.equal(detail.data.title,"品牌商账号");
 assert.equal(detail.data.profile.name,"合成经销商");
 for(const name of [file,"pages/distributors/index.wxml","pages/distributors/overview.js","pages/home/index.js"]){
  assert.match(read(name),/品牌商/);
  assert.doesNotMatch(read(name),/经销商/);
 }
});

test("brand service error labels change only for brand requests, preserving error codes",async()=>{
 const module={exports:{}};
 const cloud={callFunction:async()=>({result:{ok:false,code:"FORBIDDEN",message:"经销商账号尚未确认"}})};
 vm.runInNewContext(read("services/api.js"),{module,require(id){
  if(id==="../config/env")return config;
  if(id==="./cloudbase")return {getApp:()=>cloud};
  throw Error(id);
 }});
 const api=module.exports;
 for(const query of [api.callDistributor("listStores"),api.callStaff("getDistributorAccount")]){
  await assert.rejects(query,{code:"FORBIDDEN",message:"品牌商账号尚未确认"});
 }
 await assert.rejects(api.callStaff("session"),{code:"FORBIDDEN",message:"经销商账号尚未确认"});
 cloud.callFunction=async()=>({result:{ok:false,code:"DISTRIBUTOR_SERVICE_REQUIRED",message:"请从区域管理修改经销商密码"}});
 await assert.rejects(api.callStaff("resetPassword"),{code:"DISTRIBUTOR_SERVICE_REQUIRED",message:"请从品牌商管理修改品牌商密码"});
});
test("HQ edits a password inside profile and reloads the revision without dropping unsaved data",async()=>{
 const {page,navigations}=pageFixture("pages/distributors/index.js","hq");
 page.onLoad({view:"edit",staffId:"8"});await page.read();
 const open=()=>page.navigate({currentTarget:{dataset:{view:"password"}}});
 page.setData({name:"修改中"});open();assert.equal(navigations.length,0);assert.equal(page.data.name,"修改中");
 page.setData({name:page.data.profile.name});open();assert.match(navigations[0],/view=password&staffId=8/);
 page.setData({revision:"old"});await page.onShow();assert.equal(page.data.revision,"fixture-revision");
});
test("customer tabs keep messages and all three text fields independent; saves are serialized",async()=>{
 const {page:p,calls}=pageFixture("pages/customer-detail/index.js","hq",async(action,payload)=>
  action==="updateCustomerNotes"?{customer:{notes:payload.notes}}:{...payload});
 const select=key=>p.selectSection({currentTarget:{dataset:{key}}});
 const edit=value=>{p.startEditNotes();p.inputNotes({detail:{value}});};
 p.setData({profile:{customerStatus:"ACTIVE",notes:"甲",carePlan:"乙",operationSteps:"丙"},canEditNotes:true,customerCode:"QA-C-1",messageText:"草稿"});
 assert.deepEqual(p.data.customerTabs.map(t=>t.title),["客户主页","客户留言","客户备注","调理方案","操作流程"]);
 for(const [key,expected] of [["notes","甲"],["carePlan","乙"],["operationSteps","丙"]]){
  await select(key);assert.equal(p.data.originalNotes,expected);edit(" "+key+"\r\n新内容 ");
  const saving=p.saveNotes();await Promise.all([select("home"),p.saveNotes(),saving]);assert.equal(p.data.section,key);
  assert.equal(p.data.profile[key],key+"\n新内容");assert.equal(p.data.notesEditing,false);
  assert.equal(calls.at(-1).payload[key==="notes"?"expectedNotes":"expected"],expected);
 }
 assert.deepEqual(calls.map(c=>c.action),["updateCustomerNotes","updateCustomerDocument","updateCustomerDocument"]);
 await select("messages");assert.equal(p.data.messageText,"草稿");
 await select("carePlan");edit("字".repeat(5001));await p.saveNotes();assert.equal(p.data.notesError,true);assert.equal(calls.length,3);
 p.cancelEditNotes();assert.equal(p.data.notes,"carePlan\n新内容");
});
test("read-only customer profiles cannot edit the documents and a mismatched receipt preserves the draft",async()=>{
 for(const role of ["distributor","teacher","hq"]){
  const {page:p,calls}=pageFixture("pages/customer-detail/index.js",role,async()=>({customerCode:"QA-C-2",field:"carePlan",value:"新"}));
  p.setData({profile:{customerStatus:"ACTIVE",carePlan:"原"},customerCode:"QA-C-1",canEditNotes:role==="hq"});
  await p.selectSection({currentTarget:{dataset:{key:"carePlan"}}});p.startEditNotes();
  if(role==="hq")p.inputNotes({detail:{value:"新"}});
  await p.saveNotes();assert.equal(calls.length,role==="hq"?1:0);assert.equal(p.data.profile.carePlan,"原");
  assert.equal(p.data.notesEditing,role==="hq");if(role==="hq"){assert.equal(p.data.notesError,true);assert.equal(p.data.notes,"新");}
 }
});

test('brand child operations use staffAccount while all business queries stay in the assigned-store portal',async()=>{
 const {api,calls}=apiFixture('distributor');
 for(const action of ['getStoreSubaccountAccess','listStoreSubaccounts','createStoreSubaccount','setStoreSubaccountStatus','recoverStoreSubaccountOperation','getStoreSubaccountEditableProfile','saveStoreSubaccountProfile','recoverStoreSubaccountProfileChange','resetStoreSubaccountPassword']){
  await api.callStaff(action,{storeId:'7'});
  assert.equal(calls.at(-1).name,config.staffFunction);
  assert.equal(calls.at(-1).data.action,action);
 }
 for(const action of ['queryStoreCustomers','queryStoreBusinessRecords','queryStoreRetailProductRecords','getHqDashboard','setMasterStatus','setStaffStatus']){
  await api.callStaff(action);
  assert.equal(calls.at(-1).name,config.distributorFunction);
 }
});

test('brand archive requires explicit notice of the whole tree before sending to the server',async()=>{
 const {page:p}=pageFixture('pages/distributors/index.js','hq');
 p.onLoad({view:'detail',staffId:'7'});await new Promise(r=>setImmediate(r));
 p.setData({profile:{status:'ACTIVE'},staffId:'7',revision:'example'});
 let submitted;
 p.submit=async(action,fields)=>{submitted={action,fields};};
 p.confirm=async message=>{assert.match(message,/名下全部门店及所有子账号/);return false;};
 await p.status();assert.equal(submitted,undefined);
 p.confirm=async()=>true;await p.status();
 assert.equal(submitted.action,'setDistributorStatus');assert.equal(submitted.fields.status,'ARCHIVED');
});

test("late brand reads cannot repopulate a page after UID or role changes",async()=>{
 for(const view of ["directory","detail","edit","password","assign","stores"]){
  for(const change of ["uid","role"]){
   let resolve;const originalRole=view==="stores"?"distributor":"hq";
   const h=pageFixture("pages/distributors/index.js",originalRole,async action=>{
    if(action==="listDistributorStoreCandidates")return {rows:[]};
    return new Promise(r=>resolve=r);
   });
   h.page.onLoad({view,staffId:"8"});
   h.page.setData({password:"Aa1!fixture",passwordAgain:"Aa1!fixture",nameQuery:"private search",phoneQuery:"13900009000"});
   h.setSession(change==="uid"?{uid:"different-account",role:originalRole}:{role:originalRole==="hq"?"store":"teacher"});
   resolve({revision:"v1",profile:{staffId:"8",name:"previous profile",status:"ACTIVE",storeIds:[]},rows:[{id:"8",name:"previous profile",status:"ACTIVE"}],stores:[{id:"10",store_name:"previous store",store_status:"ACTIVE"}]});
   await new Promise(r=>setImmediate(r));
   assert.equal(h.page.data.profile,null,view);assert.equal(h.page.data.stores.length,0);assert.equal(h.page.data.groups.length,0);assert.equal(h.page.data.accounts.length,0);
   assert.equal(h.page.data.password,"");assert.equal(h.page.data.nameQuery,"");assert.equal(h.page.data.phoneQuery,"");
   const before=h.calls.length;await h.page.save();await h.page.status();await h.page.read();assert.equal(h.calls.length,before);
  }
 }
});

test("returning with another identity clears cached brand data before any interaction",async()=>{
 const h=pageFixture("pages/distributors/index.js","hq");h.page.onLoad({view:"detail",staffId:"8"});await new Promise(r=>setImmediate(r));assert(h.page.data.profile);
 h.setSession({uid:"other-hq",role:"hq"});h.page.onShow();assert.equal(h.page.data.profile,null);assert.equal(h.page.data.groups.length,0);
 const before=h.calls.length;h.page.navigate({currentTarget:{dataset:{view:"edit"}}});assert.equal(h.calls.length,before);assert.equal(h.navigations.length,0);
});
