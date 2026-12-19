'use strict';
// Run against a disposable loopback PostgreSQL cluster, never a business DB.
const fs = require('node:fs'), assert = require('node:assert/strict');
const { Pool } = require(process.env.PG_MODULE || 'pg');
const config = {host:'127.0.0.1', port:Number(process.env.PG_PORT||55520), user:'audit',
  password:'local-audit-only', max:40, statement_timeout:12000};
const read = path => fs.readFileSync(path,'utf8');
const migration = prefix => read('database/migrations/'+fs.readdirSync('database/migrations').find(x=>x.startsWith(prefix+'_')));
const sql = n => read('database/cloudbase-console/'+fs.readdirSync('database/cloudbase-console').find(x=>x.startsWith(n+'-01-')));
function routine(s,name) {
  const a=s.search(new RegExp('CREATE (?:OR REPLACE )?FUNCTION public\\.'+name+'\\('));
  const b=s.indexOf('$$;',a);
  assert(a>=0 && b>a,name);
  return s.slice(a,b+3);
}
async function setup(db){
  const fixture=read('tests/customer-photo-experience-sql.check.cjs').match(/await db\.exec\(`([\s\S]*?)`\);/)[1];
  await db.query(fixture.slice(fixture.indexOf('CREATE TABLE staff_accounts')));
  await db.query(`
    ALTER TABLE verification_ble_authorizations ADD COLUMN expires_at timestamptz DEFAULT now()+interval '90s';
    ALTER TABLE customers ADD COLUMN latest_recharge_at timestamptz, ADD COLUMN latest_verification_at timestamptz;
    ALTER TABLE verification_records ADD COLUMN submitted_at timestamptz DEFAULT now(), ADD COLUMN void_request_status text DEFAULT 'NONE';
    ALTER TABLE teacher_product_experience_quotas ADD COLUMN monthly_allowance int DEFAULT 10,
      ADD COLUMN manual_recharge_count int DEFAULT 0, ADD COLUMN monthly_reset_at timestamptz;
    CREATE TABLE teacher_experience_quota_resets(quota_id bigint,previous_quota_month date,quota_month date,
      available_before_count int,monthly_allowance int,reset_by_account_id bigint,UNIQUE(quota_id,quota_month));
    CREATE TABLE recharge_records(customer_id bigint,product_id bigint,recharge_type text,unit_count int,record_status text,submitted_at timestamptz DEFAULT now());
    CREATE TABLE customer_product_balances(customer_id bigint,product_id bigint,remaining_count int,total_recharge_count int,total_verification_count int,updated_at timestamptz,PRIMARY KEY(customer_id,product_id));
    CREATE TABLE hq_review_sms_delivery_state(activated_at timestamptz,singleton boolean,enabled boolean);
    INSERT INTO hq_review_sms_delivery_state VALUES(now()-interval '1 day',true,true);
    CREATE TABLE hq_review_sms_outbox(category text,source_record_id bigint,recipient_account_id bigint,phone_snapshot text,UNIQUE(category,source_record_id,recipient_account_id));
    INSERT INTO products VALUES(12,'QA12','体验二','ACTIVE',now());
    INSERT INTO stores VALUES(17,'ACTIVE');
    INSERT INTO staff_accounts VALUES(15,'t2','teacher','ACTIVE'),(16,'s','store','ACTIVE'),(17,'hq','hq','ACTIVE');
    INSERT INTO teachers VALUES(18,15,'ACTIVE','T18','第二老师');
    INSERT INTO customers(id,customer_code,customer_name,birth_date,created_store_id,created_by_account_id,customer_status)
      SELECT n,'C'||n,'示例','2000-01-01',7,5,'ACTIVE' FROM generate_series(20,27)n;
    INSERT INTO teacher_product_experience_quotas(id,teacher_id,product_id,quota_status,available_count,used_count,quota_month)
      VALUES(13,8,12,'ACTIVE',10,0,current_date),(14,18,10,'ACTIVE',10,0,current_date);
    INSERT INTO recharge_records VALUES(9,10,'NEW',10,'APPROVED');
    DROP FUNCTION teacher_experience_quota_month();
    DROP FUNCTION reset_teacher_experience_quota(bigint,date,bigint);`);
  for(const [file,name] of [['046','teacher_experience_quota_month'],['048','teacher_experience_quota_is_resettable'],
    ['048','reset_teacher_experience_quota'],['092','refresh_customer_balance'],['021','refresh_customer_balance_after_order'],
    ['072','reserve_verification_ble_units'],['115','guard_customer_order_store_v115'],['079','enforce_verification_teacher_matrix_v79']]){
    if(file==='072')await db.query(sql('107'));
    await db.query(routine(migration(file),name));
  }
  await db.query(sql('108'));
  await db.query(routine(sql('096'),'enqueue_hq_review_sms_v96'));
  await db.query(`
    CREATE TRIGGER enqueue_verification_review_sms AFTER INSERT ON verification_records FOR EACH ROW EXECUTE FUNCTION enqueue_hq_review_sms_v96();
    CREATE TRIGGER current_customer_verification_v115 BEFORE INSERT ON verification_records FOR EACH ROW EXECUTE FUNCTION guard_customer_order_store_v115();
    CREATE TRIGGER verification_teacher BEFORE INSERT ON verification_records FOR EACH ROW EXECUTE FUNCTION enforce_verification_teacher_matrix_v79();
    CREATE TRIGGER balance_refresh AFTER INSERT ON verification_records FOR EACH ROW EXECUTE FUNCTION refresh_customer_balance_after_order();
    CREATE CONSTRAINT TRIGGER trg_assert_experience_verification_complete AFTER INSERT ON verification_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_experience_verification_complete();
    UPDATE teacher_product_experience_quotas SET quota_month=teacher_experience_quota_month();
    SELECT refresh_customer_balance(9);`);
  await db.query(sql('117'));
  assert.equal(sql('120'),migration('120'));
  console.log('preview', (await db.query(read('database/cloudbase-console/120-preview.sql'))).rows[0]);
  await db.query(sql('120'));
}
async function main(){
  const admin=new Pool({...config,database:'postgres'}), database='direct_test_'+Date.now();
  const db=new Pool({...config,database});
  try {
    for(const role of ['anon','authenticated','service_role']){
      if(!(await admin.query('SELECT FROM pg_roles WHERE rolname=$1',[role])).rowCount)
        await admin.query('CREATE ROLE '+role+(role==='service_role'?' BYPASSRLS':''));
    }
    await admin.query('CREATE DATABASE '+database);
    await setup(db);
    const one=async(q,a=[],c=db)=>Object.values((await c.query(q,a)).rows[0])[0];
    const count=t=>one('SELECT count(*)::int FROM '+t);
    const key=k=>'dx:tester_120_'+String(k).padStart(5,'0');
    const run=(k,{actor=5,teacher=8,store=7,customer='C9',project=10,n=1,note='',resolve=false}={},c=db)=>
      one('SELECT direct_experience_v120($1,$2,$3,$4,$5,$6,$7,$8,$9)',[actor,teacher,store,key(k),resolve,customer,project,n,note],c);
    const parallel=(n,job)=>Promise.allSettled(Array.from({length:n},(_,i)=>job(i)));
    const check=(rows,ok,pattern)=>{
      const bad=rows.filter(r=>r.status==='rejected');
      for(const row of bad)assert.match(row.reason.message,pattern||/^never$/);
      assert.equal(rows.length-bad.length,ok);
    };
    const available=(id=11)=>one('SELECT available_count FROM teacher_product_experience_quotas WHERE id=$1',[id]);
    const qid=async(n=1,type='EXPERIENCE')=>one(`INSERT INTO verification_ble_qualifications(qualification_token,expires_at,verification_type,store_id,teacher_id,customer_id,product_id,unit_count,submitted_by_account_id,face_request_id,face_evidence_token,idempotency_key,experience_no_face)
      SELECT 'q'||i,now()+interval '90s',$1,7,8,9,10,$2,5,CASE WHEN $1='NORMAL' THEN 'face' END,CASE WHEN $1='NORMAL' THEN 'evidence' END,'ble'||i,$1='EXPERIENCE' FROM (SELECT nextval('verification_ble_qualifications_id_seq') i) s RETURNING id`,[type,n]);
    const reserve=id=>one('SELECT row_to_json(r) FROM reserve_verification_ble_units($1) r',[id]);
    const working=async(id,n,status='DEVICE_WORKING')=>db.query("INSERT INTO verification_ble_authorizations(id,authorization_token,qualification_id,authorization_status,unit_count) VALUES($1,'token'||$1::bigint,$1,$2,$3)",[id,status,n]);
    const finalize=id=>one('SELECT finalize_experience_without_face_v107($1,5)',['token'+id]);
    for(const arg of [{actor:16},{actor:17},{teacher:18},{actor:15},{n:null},{n:0},{n:10},{store:17},{project:90},{customer:'missing'}])
      await assert.rejects(run('deny',arg),/DIRECT_(FORBIDDEN|INVALID|CUSTOMER|PRODUCT)/);
    for(const [table,col,id] of [['staff_accounts','account_status',5],['teachers','teacher_status',8],['stores','store_status',7],['customers','customer_status',9],['products','product_status',10],['teacher_product_experience_quotas','quota_status',11]]){
      await db.query("UPDATE "+table+" SET "+col+"='ARCHIVED' WHERE id="+id);
      await assert.rejects(run('archive'),/DIRECT_/);
      await db.query("UPDATE "+table+" SET "+col+"='ACTIVE' WHERE id="+id);
    }
    assert.equal(await count('verification_records'),0);
    const verify=async()=>{
      const report=(await db.query(read('database/cloudbase-console/120-readonly-verify.sql'))).rows[0];
      for(const [k,value] of Object.entries(report).slice(5))assert.equal(value,true,k);
    };
    await verify();
    // Deferred checks protect both sides of the routing change.
    for(const k of [key('orphan'),'legacy_scan_key']) {
      await assert.rejects(db.query(`INSERT INTO verification_records(verification_type,store_id,teacher_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,message,supplement_note,idempotency_key,experience_no_face)
        VALUES('EXPERIENCE',7,8,9,10,1,'APPROVED',5,'','',$1,true)`,[k]),k.startsWith('dx:')?/DIRECT_INCOMPLETE/:/finalized matching BLE/);
    }
    const rollback=await db.connect();
    try{await rollback.query('BEGIN');await run('rollback',{n:9},rollback);await rollback.query('ROLLBACK')}finally{rollback.release()}
    assert.equal(await available(),10);assert.equal(await count('teacher_experience_quota_usages'),0);
    // Race two connections against an open transaction in both directions.
    for (const [name,firstResolve,commit] of [['closed-first',true,true],['lost-submit',false,false]]) {
      const tx=await db.connect();
      try {
        await tx.query('BEGIN');
        await run(name,{resolve:firstResolve},tx);
        const second=run(name,{resolve:!firstResolve});
        await tx.query(commit?'COMMIT':'ROLLBACK');
        assert.deepEqual(await second,{closed:true});
        assert.deepEqual(await run(name),{closed:true});
      } finally {tx.release()}
    }
    const cloud=require('../cloudfunctions/faceRecognition/direct-experience');
    const me=async()=>({role:'teacher',staffId:'5',teacherId:'8',storeId:'7'});
    const deps={activeBusinessCaller:me,activeVerificationPhotoCaller:me,positiveDatabaseId:x=>String(x),
      executeSql:async text=>(await db.query(text)).rows,sqlText:x=>"'"+x.replaceAll("'","''")+"'",
      fail:(message,code)=>{throw Object.assign(Error(message),{code})}};
    const event={clientRequestId:key(1),teacherId:'8',storeId:'7',productId:'10',customerCode:'C9',unitCount:2,
      verificationType:'EXPERIENCE',experienceMode:'DIRECT',message:'同一笔'};
    const duplicate=await parallel(32,()=>cloud('createDirectExperience',event,deps));check(duplicate,32);
    assert.equal(new Set(duplicate.map(x=>x.value.verificationId)).size,1);
    assert.equal(await available(),8);assert.equal(await count('verification_records'),1);
    for(const arg of [{n:3},{note:'新留言'},{store:17},{actor:15,teacher:18},{project:12},{customer:'C20'}])
      await assert.rejects(run(1,{n:2,note:'同一笔',...arg}),/DIRECT_CONFLICT/);
    assert.equal((await run(1,{resolve:true})).verificationId,duplicate[0].value.verificationId);
    for(const action of ['createDirectExperience','resolveDirectExperience']){
      const receipt=await cloud(action,event,deps);
      assert.equal(receipt.verificationId,duplicate[0].value.verificationId);
      assert.equal(receipt.recordStatus,'APPROVED');
      assert.equal(receipt.availableAfterCount,8);
    }
    assert.deepEqual(await run(2,{resolve:true}),{closed:true});assert.deepEqual(await run(2),{closed:true});
    console.log('32 repeats = one 2-unit debit; conflict, rollback, archived and sealed-key checks passed');
    const id=await qid(3);await reserve(id);await working(id,3,'ISSUED');
    await assert.rejects(finalize(id),/working receipt/);
    await db.query("UPDATE verification_ble_qualifications SET expires_at=now()-interval '1 second' WHERE id=$1",[id]);
    await assert.rejects(run(3,{n:6}),/DIRECT_QUOTA/);
    await db.query("UPDATE verification_ble_authorizations SET authorization_status='DEVICE_WORKING',expires_at=now()-interval '1s'");
    await assert.rejects(run(3,{n:6}),/DIRECT_QUOTA/);
    const mixed=await parallel(40,i=>i%2?finalize(id):run(100+i,{customer:'C'+(20+i/2%8)}));
    check(mixed,25,/DIRECT_QUOTA/);
    assert.equal(await available(),0);assert.equal(await count('device_signal_outbox'),1);
    assert.equal(await count('verification_records'),7);
    console.log('20 BLE receipts + 20 separate direct requests: one 3-unit device debit, five direct, no overspend');
    await db.query("UPDATE teacher_product_experience_quotas SET quota_month=teacher_experience_quota_month()-interval '1 month' WHERE id=11");
    const ids=await Promise.all(Array.from({length:16},()=>qid()));
    const mixedReserve=await parallel(32,i=>i%2?reserve(ids[(i-1)/2]):run(200+i));
    check(mixedReserve,10,/DIRECT_QUOTA|insufficient teacher experience quota/);
    const reserved=await count("verification_ble_qualifications WHERE units_reserved_at IS NOT NULL AND verification_id IS NULL");
    assert.equal(await available(),reserved);assert.equal(await count('teacher_experience_quota_resets'),1);
    console.log('32 concurrent reservations/direct, 10 accepted, one monthly reset, held',reserved);
    await db.query("INSERT INTO recharge_records VALUES(9,10,'REFUND',3,'PENDING')");
    const normal=await Promise.all(Array.from({length:16},()=>qid(1,'NORMAL')));
    const other=await parallel(48,i=>i<16?reserve(normal[i]):i%2?run(300+i,{project:12}):run(300+i,{teacher:18,actor:15}));
    check(other,27,/DIRECT_QUOTA|insufficient purchased units/);
    assert.equal(await available(13),0);assert.equal(await available(14),0);
    assert.equal(await one('SELECT remaining_count FROM customer_product_balances WHERE customer_id=9 AND product_id=10'),10);
    assert.equal(await count("verification_records WHERE record_status<>'APPROVED' OR verification_type<>'EXPERIENCE'"),0);
    assert.equal(await count('verification_records'),await count('teacher_experience_quota_usages'));
    assert.equal(await count('verification_records'),1+await count('direct_experience_requests_v120 WHERE verification_id IS NOT NULL'));
    assert.equal(await count('hq_review_sms_outbox'),0);
    assert.equal(await count('verification_photos'),0);
    assert.equal(await count('device_signal_outbox'),1);
    assert.equal(await count('verification_ble_authorizations'),1);
    assert.equal(await one('SELECT total_experience_count FROM customers WHERE id=9'),await count('verification_records WHERE customer_id=9')+3);
    await verify();
    await db.query("UPDATE teacher_product_experience_quotas SET available_count=9 WHERE id=13");
    const tx=await db.connect();
    try{
      await tx.query('BEGIN');
      const receipt=await run('committed',{project:12,n:9},tx);
      const second=run('committed',{resolve:true});
      await tx.query('COMMIT');
      assert.deepEqual(await second,receipt);
      assert.equal(await available(13),0);
      assert.equal(await count('hq_review_sms_outbox'),0);
      await verify();
    }finally{tx.release()}
    console.log('48 concurrent normal + 2 teachers + 2 projects, pending refund 3: 7 paid holds, 20 direct, customer purchased balance unchanged; no review or SMS');
  } finally {await db.end(); await admin.query('DROP DATABASE IF EXISTS '+database);await admin.end()}
}
main().catch(e=>{console.error(e.message,e.where||'',e.stack.slice(0,660));process.exitCode=1});
