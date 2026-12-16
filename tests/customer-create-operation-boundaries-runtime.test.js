"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const source=fs.readFileSync(path.resolve(__dirname,"../miniprogram-app/miniprogram/pages/customer-create/index.js"),"utf8");
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
async function fixture(actor){
 let definition,session=actor==="teacher"?{uid:"qa-owner",role:"teacher",teacherId:"24"}:{uid:"qa-owner",role:"store",storeId:"7",canManageStoreSubaccounts:actor==="store-primary"}; const calls=[],routes=[];
 let prepare=async()=>({imageBase64:"prepared-A"}),respond=async action=>action==="getTeacherBusinessContext"?{teacher:{teacherId:"24",teacherName:"合成老师"},stores:[{storeId:"7",storeName:"合成门店"}]}:action==="registerCustomer"?{customer:{customerCode:"QA-C",facePersonId:"QA-F",photoFileId:"QA-P"}}:{};
 const camera={data:{busy:false},getCapture:()=>({originalPath:"A.jpg"}),reset(){}};
 vm.runInNewContext(source,{Page:p=>definition=p,wx:{redirectTo:x=>routes.push(x.url),reLaunch(){}},require(id){
  if(id.endsWith("/session"))return {requireSession:()=>session,getSelectedStore:()=>({id:"7",name:"合成门店"}),setSelectedStore(){}};
  if(id.endsWith("/query-tools"))return {businessToday:()=>"2026-12-16"};
  if(id.endsWith("/customer-capture-photo"))return {prepareCustomerCapture:(...args)=>prepare(...args)};
  if(id.endsWith("/api"))return {callFace:async(action,payload)=>{calls.push({action,payload});return respond(action,payload);}};
  throw Error(id);
 }});
 const page={...definition,data:structuredClone(definition.data),setData:value=>Object.assign(page.data,value),selectComponent:()=>camera};
 page.onLoad({});await new Promise(r=>setImmediate(r));if(actor==="teacher")page.selectStore({detail:{value:1}});calls.length=0;page.setData({name:"示例甲",birthDate:"1990-01-01",notes:"原备注",consent:true,captureReady:true});
 return {page,camera,calls,routes,session(value){session=value;},prepare(value){prepare=value;},respond(value){respond=value;}};
}
for(const actor of ["teacher","store-primary","store-subaccount"]){
for(const change of ["account","logout","unload"])test(`${actor} enrollment ${change} during photo preparation never validates or registers the old draft`,async()=>{
 const h=await fixture(actor),gate=deferred();h.prepare(()=>gate.promise);const work=h.page.submit();
 if(change==="account")h.session({uid:"qa-other",role:"teacher"});else if(change==="logout")h.session(null);else h.page.onUnload();
 gate.resolve({imageBase64:"prepared-A"});await work;assert.equal(h.calls.length,0);assert.equal(h.routes.length,0);
});
test(actor+": account switch after photo validation cannot send registration as the next account",async()=>{
 const h=await fixture(actor),gate=deferred();h.respond(action=>action==="validateCapture"?gate.promise:{});const work=h.page.submit();
 await new Promise(r=>setImmediate(r));assert.equal(h.calls.length,1);h.session({uid:"qa-other",role:"teacher"});gate.resolve({});await work;
 assert.deepEqual(h.calls.map(c=>c.action),["validateCapture"]);assert.equal(h.routes.length,0);
});
test(actor+": late registration success cannot redirect the newly logged-in account",async()=>{
 const h=await fixture(actor),gate=deferred();h.respond(action=>action==="registerCustomer"?gate.promise:{});const work=h.page.submit();
 await new Promise(r=>setImmediate(r));assert.equal(h.calls.length,2);h.session({uid:"qa-other",role:"store",storeId:"8"});
 gate.resolve({customer:{customerCode:"QA-C",facePersonId:"QA-F",photoFileId:"QA-P"}});await work;assert.equal(h.routes.length,0);
});
test(actor+": late input and capture events during enrollment cannot change the submitted draft",async()=>{
 const h=await fixture(actor),gate=deferred();h.prepare(()=>gate.promise);const work=h.page.submit();
 h.page.inputName({detail:{value:"示例乙"}});h.page.inputBirthday({detail:{value:"2001-01-01"}});h.page.inputNotes({detail:{value:"迟到备注"}});h.page.toggleConsent();h.page.captureChanged({detail:{ready:false}});
 gate.resolve({imageBase64:"prepared-A"});await work;
 const payload=h.calls.find(c=>c.action==="registerCustomer").payload;
 assert.equal(payload.customerName,"示例甲");assert.equal(payload.birthDate,"1990-01-01");assert.equal(payload.notes,"原备注");assert.equal(payload.consent,true);
});
test(actor+": an unfinished camera replacement cannot submit the earlier image",async()=>{
 const h=await fixture(actor);h.camera.data.busy=true;await h.page.submit();assert.equal(h.calls.length,0);assert.match(h.page.data.message,/照片.*处理/);
});

test(actor+": same UID with a changed business binding cannot continue an old enrollment",async()=>{
 const h=await fixture(actor),gate=deferred();h.prepare(()=>gate.promise);const work=h.page.submit();
 h.session(actor==="teacher"?{uid:"qa-owner",role:"teacher",teacherId:"other-profile"}:{uid:"qa-owner",role:"store",storeId:"8"});
 gate.resolve({imageBase64:"prepared-A"});await work;assert.equal(h.calls.length,0);assert.equal(h.routes.length,0);
});
}
