'use strict';
// Standalone, real multi-connection PostgreSQL acceptance. Hard-coded loopback
// and synthetic database names prevent accidentally targeting production.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {Pool}=require(process.env.PG_MODULE||'pg');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const config={host:'127.0.0.1',port:Number(process.env.PG_PORT||55486),user:'audit',password:'local-audit-only',max:40,statement_timeout:12000};
const results=[];function checked(name,details={}){results.push({name,...details});}
function functionSql(file,name){const s=read(file),a=s.search(new RegExp('CREATE (?:OR REPLACE )?FUNCTION public\\.'+name+'\\('));assert.ok(a>=0,name);const b=s.indexOf('$$;',s.indexOf('AS $$',a));assert.ok(b>a);return s.slice(a,b+3);}
async function race(pool,jobs){return Promise.allSettled(jobs.map(async job=>{const c=await pool.connect();try{await c.query('BEGIN');const r=await job(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}));}
async function main(){const phone=new Pool({...config,database:'phone_audit'}),ble=new Pool({...config,database:'verification_audit'});try{
 assert.equal((await phone.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Use a NEW isolated cluster for every run');
 await phone.query('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;');
 const fixture=read('tests/verify-store-subaccounts-database.cjs');const blocks=[...fixture.matchAll(/await db\.exec\(`([\s\S]*?)`\);/g)];
 await phone.query(blocks[0][1].replace('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;',''));
 await phone.query(blocks[1][1]);
 for(const [file,name] of [['065_store_optional_business_teacher.sql','enforce_business_teacher_matrix_v65'],['079_supplement_verification_review.sql','enforce_verification_teacher_matrix_v79']])await phone.query(functionSql('database/migrations/'+file,name));
 for(const file of ['101_store_profile_edit.sql','102_store_subaccounts.sql','103_teacher_profile_edit.sql','104_store_subaccount_profile_edit.sql'])await phone.query(read('database/migrations/'+file));
 await phone.query("INSERT INTO staff_accounts(id,auth_uid,phone,staff_name,role_code,account_status) VALUES(100,'child-a','13900001000','子账号A','store','ACTIVE'),(101,'child-b','13900001001','子账号B','store','ACTIVE'),(102,'teacher-b','13900001002','老师B','teacher','ACTIVE');INSERT INTO store_subaccounts VALUES(100,10,1,now()),(101,20,1,now());INSERT INTO teachers VALUES(41,102,'ACTIVE','老师B','T41',now());SELECT setval(pg_get_serial_sequence('staff_accounts','id'),200);");
 await phone.query("ALTER TABLE staff_accounts ADD CONSTRAINT staff_accounts_role_code_check CHECK(role_code IN('hq','store','teacher'));");
 await phone.query(read('tests/fixtures/distributor-staff-code.sql'));
 await phone.query(read('database/cloudbase-console/109-01-distributor-accounts.sql'));
 const one=async(p,s,args=[])=>Object.values((await p.query(s,args)).rows[0])[0];
 function operation(kind,number,key){return async c=>{
  if(kind==='distributor')return one(c,"SELECT distributor_operation_v109('hq-fixture',$1,'PREPARE','CREATE',NULL,'',$2::jsonb)",[key,JSON.stringify({name:'经销商并发示例',contactName:'负责人',phone:number,uid:'lsgdealer_'+require('node:crypto').createHash('sha256').update(key).digest('hex').slice(0,40)})]);
  if(kind==='teacher'){const snapshot=await one(c,'SELECT teacher_profile_snapshot_v111(40)');const rev=await one(c,'SELECT md5(teacher_profile_snapshot_v111(40)::text)');return one(c,"SELECT change_teacher_profile_v111('hq-fixture',40,$1,'PREPARE',$2,$3::jsonb)",[key,rev,JSON.stringify({teacherName:snapshot.teacherName,phone:number})]);}
  if(kind==='store'){const snapshot=await one(c,'SELECT store_profile_snapshot_v110(20)'),rev=await one(c,'SELECT md5(store_profile_snapshot_v110(20)::text)');const {storeId,storeCode,accountId,authUid,contactId,...fields}=snapshot;return one(c,"SELECT change_store_profile_v110('hq-fixture',20,$1,'PREPARE',$2,$3::jsonb)",[key,rev,JSON.stringify({...fields,contactPhone:number})]);}
  if(kind==='child-edit'){const snap=await one(c,'SELECT store_subaccount_profile_snapshot_v112(10,100)'),rev=await one(c,'SELECT md5(store_subaccount_profile_snapshot_v112(10,100)::text)');return one(c,"SELECT change_store_subaccount_profile_v112('hq-fixture',10,100,$1,'PREPARE','PROFILE',$2,$3::jsonb)",[key,rev,JSON.stringify({name:snap.name,phone:number})]);}
  if(kind==='child-create')return one(c,"SELECT change_store_subaccount_v102('hq-fixture',20,$1,'PREPARE','CREATE',$2::jsonb)",[key,JSON.stringify({name:'并发示例',phone:number,uid:'uid-'+key})]);
  return c.query("INSERT INTO staff_accounts(auth_uid,phone,staff_name,role_code,account_status) VALUES($1,$2,'新建示例',$3,'ACTIVE')",['uid-'+key,number,kind.replace(/^new-/, '')]);
 };}
 const kinds=['teacher','store','child-edit','child-create','distributor'];let n=0;
 for(let a=0;a<kinds.length;a++)for(let b=a+1;b<kinds.length;b++){
  const number='1390002'+String(++n).padStart(4,'0'),keys=['race_a_'+n,'race_b_'+n];
  const r=await race(phone,[operation(kinds[a],number,keys[0]),operation(kinds[b],number,keys[1])]);
  assert.equal(r.filter(x=>x.status==='fulfilled').length,1,`${kinds[a]} vs ${kinds[b]}: ${r.map(x=>x.reason?.message)}`);
  checked('cross-role phone reservation',{pair:[kinds[a],kinds[b]],winners:1});
  for(const table of ['teacher_profile_changes','store_profile_changes','store_subaccount_profile_changes','store_subaccount_operations','distributor_operations'])await phone.query(`UPDATE ${table} SET state='FAILED' WHERE request_id=ANY($1::text[])`,[keys]);
 }
 for(const existingStatus of ['ACTIVE','ARCHIVED']){const number='13900029990';await phone.query("INSERT INTO staff_accounts(auth_uid,phone,staff_name,role_code,account_status) VALUES('archived-fixture',$1,'占号','teacher',$2) ON CONFLICT(auth_uid) DO UPDATE SET account_status=EXCLUDED.account_status",[number,existingStatus]);
 for(const role of ['hq','teacher','store','distributor'])await assert.rejects(operation(role,number,'duplicate_'+role+'_'+existingStatus)(phone),/duplicate|PHONE_TAKEN|占用|PENDING/i);
 checked('occupied phone rejects new accounts and edits',{existingStatus});}
 const r=await race(phone,Array.from({length:24},(_,i)=>operation(['new-hq','new-store','new-teacher'][i%3],'13900029999','parallel_create_'+i)));
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);checked('24 simultaneous cross-role account creations',{winners:1});
 await phone.query("INSERT INTO staff_accounts(id,staff_code,auth_uid,phone,staff_name,role_code,account_status) VALUES(300,'DLR300','dealer-a','13900009300','经销商甲','distributor','ACTIVE'),(301,'DLR301','dealer-b','13900009301','经销商乙','distributor','ACTIVE');INSERT INTO distributor_profiles(staff_account_id,contact_name) VALUES(300,'负责人甲'),(301,'负责人乙');");
 const revisions=await Promise.all([300,301].map(id=>one(phone,'SELECT md5(distributor_snapshot_v109($1)::text)',[id])));
 const assignment=await race(phone,[300,301].map((id,index)=>c=>one(c,"SELECT distributor_operation_v109('hq-fixture',$1,'PREPARE','ASSIGN',$2,$3,$4::jsonb)",['assign_concurrent_'+id,id,revisions[index],JSON.stringify({storeIds:['10']})])));
 assert.equal(assignment.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(await one(phone,'SELECT count(*)::int FROM distributor_store_assignments WHERE store_id=10'),1);
 checked('two distributors concurrently claim the same store',{winners:1,independentConnections:true});
 // Verification fixture is synthetic; the reservation and finalization SQL is the actual production migration.
 const src=read('tests/customer-photo-experience-sql.check.cjs');let ddl=src.match(/await db\.exec\(`([\s\S]*?)`\);/)[1];ddl=ddl.replace('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;','');await ble.query(ddl);
 await ble.query(read('database/cloudbase-console/107-01-experience-without-face.sql'));
 await ble.query(`CREATE CONSTRAINT TRIGGER experience_complete AFTER INSERT ON verification_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_experience_verification_complete();
 CREATE TABLE recharge_records(customer_id bigint,product_id bigint,recharge_type text,unit_count int,record_status text);
 CREATE TABLE customer_product_balances(customer_id bigint,product_id bigint,remaining_count int,PRIMARY KEY(customer_id,product_id));
 INSERT INTO products VALUES(12,'QA-OTHER','另一项目','ACTIVE',now());
 INSERT INTO teacher_product_experience_quotas VALUES(13,8,12,'ACTIVE',10,0,current_date,now());
 INSERT INTO recharge_records VALUES(9,10,'NEW',10,'APPROVED'),(9,12,'NEW',10,'APPROVED');
 INSERT INTO customer_product_balances VALUES(9,10,10),(9,12,10);`);
 await ble.query(functionSql('database/migrations/072_ble_authorization_unit_reservation.sql','reserve_verification_ble_units'));
 let seq=100;async function qualification(type,product=10,units=1,actor=5,teacher=8,customer=9){const id=seq++;await ble.query(`INSERT INTO verification_ble_qualifications(id,qualification_token,verification_type,store_id,teacher_id,customer_id,product_id,unit_count,submitted_by_account_id,face_request_id,face_evidence_token,idempotency_key,expires_at,experience_no_face) VALUES($1,$2,$3,7,$10,$11,$4,$5,$9,$6,$7,$2,now()+interval '90 seconds',$8)`,[id,'qa-'+id,type,product,units,type==='EXPERIENCE'?null:'face',type==='EXPERIENCE'?null:'evidence',type==='EXPERIENCE',actor,teacher,customer]);return id;}
 for(const type of ['NORMAL','EXPERIENCE']){
  const ids=await Promise.all(Array.from({length:24},()=>qualification(type)));
  const r=await race(ble,ids.map(id=>c=>one(c,'SELECT row_to_json(r) FROM reserve_verification_ble_units($1) r',[id])));
  assert.equal(r.filter(x=>x.status==='fulfilled').length,10);assert.equal(await one(ble,'SELECT count(*)::int FROM verification_ble_qualifications WHERE id=ANY($1::bigint[]) AND units_reserved_at IS NOT NULL',[ids]),10);
  checked('24 concurrent same-project reservations',{type,winners:10,capacity:10});
  await ble.query("UPDATE verification_ble_qualifications SET qualification_status='CANCELLED' WHERE id=ANY($1::bigint[])",[ids]);
 }
 const ids=await Promise.all(Array.from({length:32},(_,i)=>qualification('EXPERIENCE',i%2?12:10)));
 const both=await race(ble,ids.map(id=>c=>one(c,'SELECT row_to_json(r) FROM reserve_verification_ble_units($1) r',[id])));assert.equal(both.filter(x=>x.status==='fulfilled').length,20);
 for(const product of [10,12])assert.equal(await one(ble,'SELECT count(*)::int FROM verification_ble_qualifications WHERE id=ANY($1::bigint[]) AND product_id=$2 AND units_reserved_at IS NOT NULL',[ids,product]),10);
 checked('32 simultaneous reservations across two projects',{winners:20,capacityPerProject:10});await ble.query("UPDATE verification_ble_qualifications SET qualification_status='CANCELLED' WHERE id=ANY($1::bigint[])",[ids]);

 await ble.query(`INSERT INTO staff_accounts VALUES(15,'qa-second','teacher','ACTIVE');
 INSERT INTO teachers VALUES(18,15,'ACTIVE','T18','另一老师');
 INSERT INTO teacher_product_experience_quotas VALUES(21,18,10,'ACTIVE',10,0,current_date,now()),(23,18,12,'ACTIVE',10,0,current_date,now());`);
 for(const [type,multiProject] of [['NORMAL',false],['NORMAL',true],['EXPERIENCE',false],['EXPERIENCE',true]]){
  const many=await Promise.all(Array.from({length:32},(_,i)=>qualification(type,multiProject&&i%2?12:10,1,i%2?15:5,i%2?18:8)));
  const result=await race(ble,many.map(id=>c=>one(c,'SELECT row_to_json(r) FROM reserve_verification_ble_units($1) r',[id])));
  assert.equal(result.filter(r=>r.status==='fulfilled').length,type==='NORMAL'&&!multiProject?10:20);
  checked('32 requests by two distinct authenticated actors',{type,multiProject,winners:type==='NORMAL'&&!multiProject?10:20,isolation:type==='NORMAL'?'customer and product':'teacher and product'});
  await ble.query("UPDATE verification_ble_qualifications SET qualification_status='CANCELLED' WHERE id=ANY($1::bigint[])",[many]);
 }
 for(let i=0;i<8;i++)await ble.query("INSERT INTO customers(id,customer_code,customer_name,birth_date,created_store_id,created_by_account_id,customer_status) VALUES($1,$2,'不同客户','2000-01-01',7,5,'ACTIVE')",[19+i,'C'+(19+i)]);
 const different=await Promise.all(Array.from({length:24},(_,i)=>qualification('EXPERIENCE',10,1,5,8,19+i%8)));
 const diffResult=await race(ble,different.map(id=>c=>one(c,'SELECT row_to_json(r) FROM reserve_verification_ble_units($1) r',[id])));
 assert.equal(diffResult.filter(r=>r.status==='fulfilled').length,10);
 checked('24 EXPERIENCE reservations across eight customers share one teacher quota',{winners:10,capacity:10});
 await ble.query("UPDATE verification_ble_qualifications SET qualification_status='CANCELLED' WHERE id=ANY($1::bigint[])",[different]);
 const id=await qualification('EXPERIENCE',10,3);await ble.query('SELECT * FROM reserve_verification_ble_units($1)',[id]);await ble.query("INSERT INTO verification_ble_authorizations VALUES($1,'auth-once',$2,'ISSUED',NULL,3,now())",[id,id]);
 await assert.rejects(ble.query("SELECT finalize_experience_without_face_v107('auth-once',5)"),/working receipt/);assert.equal(await one(ble,'SELECT available_count FROM teacher_product_experience_quotas WHERE id=11'),10);checked('missing hardware working receipt does not debit');
 await ble.query("UPDATE verification_ble_authorizations SET authorization_status='DEVICE_WORKING'");
 const same=await race(ble,Array.from({length:32},()=>c=>one(c,"SELECT finalize_experience_without_face_v107('auth-once',5)")));
 assert.equal(same.filter(x=>x.status==='fulfilled').length,32);assert.equal(new Set(same.map(x=>x.value)).size,1);
 assert.equal(await one(ble,'SELECT available_count FROM teacher_product_experience_quotas WHERE id=11'),7);
 for(const table of ['verification_records','teacher_experience_quota_usages','device_signal_outbox'])assert.equal(await one(ble,`SELECT count(*)::int FROM ${table}`),1);
 checked('32 duplicate working receipts finalize exactly once',{records:1,quotaDebited:3,audit:1,outbox:1});
 const id2=await qualification('EXPERIENCE',10,4);await ble.query('SELECT * FROM reserve_verification_ble_units($1)',[id2]);await ble.query("INSERT INTO verification_ble_authorizations VALUES($1,'auth-rollback',$1,'DEVICE_WORKING',NULL,4,now())",[id2]);
 const c=await ble.connect();try{await c.query('BEGIN');await c.query("SELECT finalize_experience_without_face_v107('auth-rollback',5)");await c.query('ROLLBACK');}finally{c.release();}
 assert.equal(await one(ble,'SELECT available_count FROM teacher_product_experience_quotas WHERE id=11'),7);assert.equal(await one(ble,'SELECT count(*)::int FROM verification_records'),1);checked('transaction rollback restores debit and order together');

 // Include the real installed balance-refresh trigger, not just the finalizer.
 await ble.query(`ALTER TABLE customers ADD COLUMN latest_recharge_at timestamptz,ADD COLUMN latest_verification_at timestamptz;
 ALTER TABLE recharge_records ADD COLUMN submitted_at timestamptz DEFAULT now();
 ALTER TABLE verification_records ADD COLUMN submitted_at timestamptz DEFAULT now();
 ALTER TABLE customer_product_balances ADD COLUMN total_recharge_count int,ADD COLUMN total_verification_count int,ADD COLUMN updated_at timestamptz;`);
 await ble.query(functionSql('database/migrations/092_historical_customer_business_stage.sql','refresh_customer_balance'));
 await ble.query(functionSql('database/migrations/021_customer_product_effective_balances.sql','refresh_customer_balance_after_order'));
 await ble.query('CREATE TRIGGER fixture_balance_refresh AFTER INSERT ON verification_records FOR EACH ROW EXECUTE FUNCTION refresh_customer_balance_after_order();');
 const pending=[];for(let i=0;i<2;i++){const qid=await qualification('EXPERIENCE',12,1);await ble.query('SELECT * FROM reserve_verification_ble_units($1)',[qid]);await ble.query("INSERT INTO verification_ble_authorizations VALUES($1,$2,$1,'DEVICE_WORKING',NULL,1,now())",[qid,'auth-lock-'+i]);pending.push('auth-lock-'+i);}
 // Delay only the existing project advisory lock so both actual calls have
 // reached their earlier customer FOR SHARE lock before either can proceed.
 const gate=await ble.connect();await gate.query('BEGIN');await gate.query("SELECT pg_advisory_xact_lock(hashtext('BLE_EXPERIENCE:8:12'))");
 const jobs=race(ble,pending.map(token=>c=>one(c,'SELECT finalize_experience_without_face_v107($1,5)',[token])));
 let waiters=0;for(let i=0;i<100;i++){waiters=await one(ble,"SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory' AND query LIKE 'SELECT finalize_experience_without_face_v107%'");if(waiters===2)break;await new Promise(r=>setTimeout(r,10));}
 assert.equal(waiters,2);await gate.query('COMMIT');gate.release();const locked=await jobs;
 const deadlocks=locked.filter(r=>r.status==='rejected'&&r.reason.code==='40P01');
 assert.ok(deadlocks.length>0,'Recheck lock order if this risk is fixed');
 // PostgreSQL rolls back a deadlocked transaction; an exact token retry
 // remains recoverable and must not double debit the successful request.
 for(let i=0;i<locked.length;i++)if(locked[i].status==='rejected')await one(ble,'SELECT finalize_experience_without_face_v107($1,5)',[pending[i]]);
 assert.equal(await one(ble,'SELECT available_count FROM teacher_product_experience_quotas WHERE id=13'),8);
 checked('REPRODUCED same-customer EXPERIENCE finalization lock inversion',{concurrentRequests:2,deadlocks:deadlocks.length,retryRecoversExactlyOnce:true,requiresFixBeforeClaimingStable:true});

 await ble.query(read('database/cloudbase-console/108-01-experience-finalization-lock-order.sql'));
 const fixed=[];for(let i=0;i<8;i++){const qid=await qualification('EXPERIENCE',12,1);await ble.query('SELECT * FROM reserve_verification_ble_units($1)',[qid]);await ble.query("INSERT INTO verification_ble_authorizations VALUES($1,$2,$1,'DEVICE_WORKING',NULL,1,now())",[qid,'auth-fixed-'+i]);fixed.push('auth-fixed-'+i);}
 const repaired=await race(ble,fixed.map(token=>c=>one(c,'SELECT finalize_experience_without_face_v107($1,5)',[token])));assert.ok(repaired.every(r=>r.status==='fulfilled'),JSON.stringify(repaired.map(r=>r.reason?.message)));
 assert.equal(await one(ble,'SELECT available_count FROM teacher_product_experience_quotas WHERE id=13'),0);
 checked('108 isolated same-customer finalization with actual balance trigger',{concurrentRequests:8,deadlocks:0,quotaRemaining:0,productionApplied:false});
 await ble.query(functionSql('database/migrations/063_lock_down_database_client_access.sql','enforce_paid_verification_available_balance_v63'));
 await ble.query('CREATE TRIGGER fixture_paid_guard BEFORE INSERT ON verification_records FOR EACH ROW EXECUTE FUNCTION enforce_paid_verification_available_balance_v63();');
 const paid=await race(ble,Array.from({length:24},(_,i)=>c=>c.query("INSERT INTO verification_records(verification_type,store_id,teacher_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,face_request_id,idempotency_key) VALUES('NORMAL',7,8,9,10,1,'APPROVED',5,'face',$1)",['paid-'+i])));
 assert.equal(paid.filter(r=>r.status==='fulfilled').length,10);assert.equal(await one(ble,'SELECT remaining_count FROM customer_product_balances WHERE customer_id=9 AND product_id=10'),0);
 checked('24 paid inserts under actual balance guard and refresh trigger',{winners:10,capacity:10,negativeBalance:false,scope:'database debit boundary; face/device gates covered separately'});
 console.log(JSON.stringify({engine:(await ble.query('SELECT version() v')).rows[0].v,independentConnections:true,maxConcurrentRequests:32,checks:results.length,results,productionCalls:0,productionWrites:0},null,2));
 }finally{await phone.end();await ble.end();}}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
