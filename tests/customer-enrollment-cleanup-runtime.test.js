"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const source=fs.readFileSync(path.resolve(__dirname,"../cloudfunctions/faceRecognition/index.js"),"utf8");
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function fixture({lostReply=false,lostRead=false}={}){
 let row=null,creates=0;const loser=deferred(),deletes=[];
 const saved=()=>({id:"1",customer_code:"QA-C",customer_name:"合成客户",birth_date:"1990-01-01",notes:"",created_store_id:7,created_by_account_id:9,face_person_id:"QA-C",profile_photo_file_id:"qa://photo-A",customer_status:"ACTIVE"});
 const box={module:{exports:{}},console:{warn(){}},activeCustomerCreationCaller:async()=>({storeId:7,staffId:9}),validDate:x=>x,optionalClientRequestId:x=>x,customerCode:()=>"QA-C",cleanImage:()=>({base64:"image",buffer:Buffer.from("image")}),required:()=>"qa-group",
  sqlText:x=>"'"+x+"'",fail:(message,code)=>{throw Object.assign(Error(message),{code});},
  findCustomerByCode:async()=>{if(lostRead&&row)throw Error("read reply lost");return row;},findCustomerByFacePerson:async()=>row,
  inspectFaceImage:async()=>({}),inspectLiveness:async()=>({}),faceClient:()=>({CreatePerson:async()=>{creates++;if(creates===2)return loser.promise;return {FaceId:"QA-FACE"};}}),
  uploadCustomerPhoto:async()=>({reference:"qa://photo-A"}),deleteUploadedFile:async()=>deletes.push("photo"),deleteFacePerson:async()=>deletes.push("face"),
  executeSql:async sql=>{if(sql.includes("INSERT INTO")){row=saved();if(lostReply)throw Error("commit reply lost");return [row];}if(sql.includes("DELETE FROM")){deletes.push("customer");row=null;return [];}throw Error(sql);}
 };
 vm.runInNewContext(part("async function deleteCustomerRecord(","function customerFaceService()")+part("async function registerCustomer(event)","async function validateCapture")+"\nmodule.exports=registerCustomer;",box);
 const event={clientRequestId:"qa_same_request",customerName:"合成客户",birthDate:"1990-01-01",imageBase64:"image",consent:true};
 return {run:()=>box.module.exports(event),loser,deletes,row:()=>row};
}
test("a late failed twin enrollment cannot delete the successful customer's row or face/photo",async()=>{
 const h=fixture();const a=h.run(),b=h.run();const winner=await a;assert.equal(winner.customer.customerCode,"QA-C");
 h.loser.reject(Object.assign(Error("person already exists"),{code:"PersonAlreadyExists"}));await Promise.allSettled([b]);
 assert.ok(h.row(),"the committed winner must survive the failed twin");assert.deepEqual(h.deletes,[]);
});
test("a committed insert with a lost response is recovered without destructive cleanup",async()=>{
 const h=fixture({lostReply:true});const outcome=await Promise.allSettled([h.run()]);
 assert.ok(h.row());assert.deepEqual(h.deletes,[]);assert.equal(outcome[0].status,"fulfilled");assert.equal(outcome[0].value.customer.customerCode,"QA-C");
});
test("an uncertain insert and readback preserve all resources for later reconciliation",async()=>{
 const h=fixture({lostReply:true,lostRead:true});await assert.rejects(h.run(),{code:"CUSTOMER_SAVE_RESULT_UNCERTAIN"});assert.ok(h.row());assert.deepEqual(h.deletes,[]);
});
