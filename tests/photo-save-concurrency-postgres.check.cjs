'use strict';
// Fresh isolated PostgreSQL only. The host and database cannot point to production.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Pool}=require(process.env.PG_MODULE||'pg'),factory=require('../cloudfunctions/faceRecognition/customer-face');
const pool=new Pool({host:'127.0.0.1',port:Number(process.env.PG_PORT||55495),user:'audit',password:'local-audit-only',database:'photo_boundary_audit',max:12,statement_timeout:12000});
const q=v=>"'"+String(v).replaceAll("'","''")+"'";
(async()=>{let checks=0;
 assert.equal((await pool.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0);
 await pool.query(`CREATE TABLE staff_accounts(id bigint primary key,auth_uid text,role_code text,account_status text,staff_name text);
 CREATE TABLE customers(id bigint primary key,customer_code text,customer_name text,customer_status text,created_store_id bigint,face_person_id text,profile_photo_file_id text,updated_at timestamptz);
 INSERT INTO staff_accounts VALUES(5,'qa-5','hq','ACTIVE','总部甲'),(6,'qa-6','hq','ACTIVE','总部乙');`);
 await pool.query(fs.readFileSync(path.join(__dirname,'../database/cloudbase-console/105-01-customer-face-receipts.sql'),'utf8'));
 for(let round=1;round<=12;round++){
  const duplicate=round>8;
  await pool.query('INSERT INTO customers VALUES($1,$2,$3,$4,7,NULL,NULL,now())',[round,'C'+round,'示例客户','ACTIVE']);
  let entered=0,release;const gate=new Promise(r=>release=r),created=new Set(),deleted=new Set();
  const services=(duplicate?[5,5]:[5,6]).map(staffId=>factory({sqlText:q,customerCode:e=>e.customerCode,requestKey:x=>x||'',scope:()=>'',
   fail:(m,code)=>{throw Object.assign(Error(m),{code})},activeCaller:async()=>({staffId,uid:'qa-'+staffId,role:'hq'}),
   executeSql:async sql=>(await pool.query(sql)).rows,cleanImage:x=>({base64:x,buffer:Buffer.from(x)}),
   required:()=> 'qa-group',inspectFaceImage:async()=>{},inspectLiveness:async()=>{},
   faceClient:()=>({CreatePerson:async args=>{created.add(args.PersonId);if(++entered===2)release();await gate;return {FaceId:args.PersonId}}}),
   uploadPhoto:async(store,id)=>({reference:'pg://qa/'+id+'.jpg'}),deletePhoto:async value=>deleted.add(value.reference),deletePerson:async(api,group,id)=>deleted.add(id)
  }));
  const version=await services[0].get({customerCode:'C'+round});
  const events=(duplicate?[5,5]:[5,6]).map(id=>({customerCode:'C'+round,clientRequestId:'concurrent_photo_'+round+'_'+id,consent:true,imageBase64:'synthetic-'+id,expectedFaceVersion:version.faceVersion}));
  const results=await Promise.allSettled(services.map((service,i)=>service.save(events[i])));
  const winner=results.findIndex(r=>r.status==='fulfilled'),loser=1-winner;
  assert(winner>=0);
  if(duplicate){assert(results.every(r=>r.status==='fulfilled'&&r.value.completed));assert.equal(results.filter(r=>r.value.idempotentReplay===true).length,1);}
  else{assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results[loser].reason.code,'FACE_PROFILE_CHANGED');assert.match(results[loser].reason.message,/总部[甲乙]刚刚更新了照片，请稍后再试/);}
  checks++;
  const current=(await pool.query('SELECT * FROM customers WHERE id=$1',[round])).rows[0];
  const receipts=(await pool.query('SELECT * FROM customer_face_enrollment_receipts WHERE customer_id=$1',[round])).rows;
  assert.equal(receipts.length,1);assert.equal(current.face_person_id,receipts[0].new_face_person_id);assert.equal(current.profile_photo_file_id,receipts[0].new_photo_reference);checks++;
  assert.equal(created.size,2);assert(!deleted.has(current.face_person_id));assert(!deleted.has(current.profile_photo_file_id));assert.equal(deleted.size,2);checks++;
  assert.equal((await services[winner].get(events[winner])).requestCompleted,true);assert.equal((await services[loser].get(events[loser])).requestCompleted,duplicate);checks++;
  assert.equal((await services[winner].save(events[winner])).idempotentReplay,true);assert.equal(created.size,2);checks++;
 }
 console.log(JSON.stringify({engine:'isolated multi-connection PostgreSQL',rounds:12,distinctRequestRounds:8,duplicateRequestRounds:4,simultaneousSaves:24,checks,winnerPreserved:true,definiteConflict:true,operatorNameVerified:true,productionWrites:0}));
})().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(()=>pool.end());
