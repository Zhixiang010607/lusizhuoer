"use strict";
// Explicit, disposable loopback fixture; no production connection option.
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const {Client,Pool}=require(path.resolve(process.argv[2]));
const options={host:"127.0.0.1",port:55488,user:"audit",password:"local-audit-only"};
const source=fs.readFileSync(path.resolve(__dirname,"../cloudfunctions/faceRecognition/index.js"),"utf8");
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const q=x=>"'"+String(x).replaceAll("'","''")+"'";
async function main(){
 const name="enrollment_guard_"+Date.now(),admin=new Client({...options,database:"postgres"});await admin.connect();await admin.query(`CREATE DATABASE ${name}`);
 const pool=new Pool({...options,database:name,max:40});let pending,checks=0;
 const faces=new Set(),photos=new Set(),deletes=[],wins=new Map();
 const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
 try{
 await pool.query(`CREATE TABLE customers(id bigserial PRIMARY KEY,customer_code text UNIQUE,customer_name text,birth_date date,notes text,
 profile_photo_file_id text,face_person_id text,customer_status text,customer_process_status text,total_recharge_count int,total_verification_count int,total_experience_count int,
 created_store_id bigint,created_by_account_id bigint,created_at timestamptz DEFAULT now())`);
 function service(mode="normal"){
  let inserted=false;
  const box={module:{exports:{}},console:{warn(){}},activeCustomerCreationCaller:async()=>({storeId:7,staffId:9}),validDate:x=>x,optionalClientRequestId:x=>x,customerCode:(_,id)=>id,sqlText:q,
   cleanImage:()=>({base64:"image",buffer:Buffer.from("image")}),required:()=>"qa-group",inspectFaceImage:async()=>({}),inspectLiveness:async()=>({}),
   fail:(message,code)=>{throw Object.assign(Error(message),{code});},
   faceClient:()=>({CreatePerson:async({PersonId})=>{
    if(faces.has(PersonId)){await wins.get(PersonId)?.promise;throw Error("synthetic duplicate person");}
    faces.add(PersonId);let resolve;const promise=new Promise(r=>resolve=r);wins.set(PersonId,{promise,resolve});return {FaceId:"QA-F"};
   }}),
   uploadCustomerPhoto:async(_,id)=>{const reference="qa://"+id;photos.add(reference);return {reference};},
   deleteUploadedFile:async value=>{deletes.push("photo");photos.delete(value?.reference);},deleteFacePerson:async(_,__,id)=>{deletes.push("face");faces.delete(id);},
   findCustomerByCode:async id=>{if(mode==="lost-read"&&inserted)throw Error("synthetic read loss");return (await pool.query("SELECT *,birth_date::text AS birth_date FROM customers WHERE customer_code=$1",[id])).rows[0]||null;},
   findCustomerByFacePerson:async(_,id)=>(await pool.query("SELECT * FROM customers WHERE face_person_id=$1",[id])).rows[0],
   executeSql:async sql=>{
    if(sql.includes("DELETE FROM")){deletes.push("customer");return (await pool.query(sql)).rows;}
    if(mode==="pending-commit") {pending=await pool.connect();await pending.query("BEGIN");await pending.query(sql);inserted=true;throw Error("synthetic response lost before commit");}
    const result=await pool.query(sql);inserted=true;
    for(const row of result.rows)wins.get(row.customer_code)?.resolve();
    if(mode==="lost-reply"||mode==="lost-read")throw Error("synthetic reply loss after commit");return result.rows;
   }
  };
  vm.runInNewContext(part("async function deleteCustomerRecord(","function customerFaceService()")+part("async function registerCustomer(event)","async function validateCapture")+"\nmodule.exports=registerCustomer;",box);
  return id=>box.module.exports({clientRequestId:id,customerName:"合成客户",birthDate:"1990-01-01",imageBase64:"image",consent:true});
 }
 // Distinct customers and identical-request twins execute against real SQL.
 const batches=Array.from({length:8},(_,i)=>Array.from({length:16},()=>service()("QA-TWIN-"+i))).flat();
 const results=await Promise.allSettled(batches);equal(results.filter(r=>r.status==="fulfilled").length,128);
 equal((await pool.query("SELECT count(*)::int AS n FROM customers")).rows[0].n,8);equal(deletes,[]);equal(faces.size,8);equal(photos.size,8);
 const lost=await service("lost-reply")("QA-LOST-REPLY");equal(lost.customer.customerCode,"QA-LOST-REPLY");
 await assert.rejects(service("lost-read")("QA-LOST-READ"),{code:"CUSTOMER_SAVE_RESULT_UNCERTAIN"});checks++;
 equal((await pool.query("SELECT count(*)::int AS n FROM customers")).rows[0].n,10);equal(deletes,[]);
 await assert.rejects(service("pending-commit")("QA-PENDING-COMMIT"),{code:"CUSTOMER_SAVE_RESULT_UNCERTAIN"});checks++;
 equal((await pool.query("SELECT count(*)::int AS n FROM customers WHERE customer_code='QA-PENDING-COMMIT'")).rows[0].n,0);
 equal(faces.has("QA-PENDING-COMMIT"),true);equal(photos.has("qa://QA-PENDING-COMMIT"),true);equal(deletes,[]);
 await pending.query("COMMIT");pending.release();pending=null;
 equal((await service()("QA-PENDING-COMMIT")).customer.customerCode,"QA-PENDING-COMMIT");
 equal((await pool.query("SELECT count(*)::int AS n FROM customers")).rows[0].n,11);
 console.log(JSON.stringify({checks,concurrentRequests:128,customers:11,destructiveCleanupCalls:deletes.length,productionWrites:0}));
 } finally {if(pending){await pending.query("ROLLBACK");pending.release();}await pool.end();await admin.query(`DROP DATABASE ${name}`);await admin.end();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
