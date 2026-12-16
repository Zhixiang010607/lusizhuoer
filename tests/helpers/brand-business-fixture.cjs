"use strict";
// Called only inside the disposable PostgreSQL database in verify-distributor-scope-db.
const assert = require("node:assert/strict");
const vm = require("node:vm");
module.exports = async function run({db,pool,portal,read,brandId,otherBrandId,assignSecond,withActor}) {
 const checks = new Set();
 const check=(name,actual,expected)=>{
   assert.ok(!checks.has(name),name);
   assert.deepEqual(JSON.parse(JSON.stringify(actual)),expected,name);
   checks.add(name);
 };
 async function denied(name,promise,expected) {
   await assert.rejects(promise,expected,name);
   check(name,true,true);
 }
 const query=async(sql,params)=>(await pool.query(sql,params)).rows;
 const one=async(sql,params)=>Object.values((await query(sql,params))[0])[0];
 const slice=(s,from,to)=>{const a=s.indexOf(from),b=s.indexOf(to,a);assert(a>=0&&b>a,from);return s.slice(a,b);};
 const sql102=read('database/migrations/102_store_subaccounts.sql');
 const business=read("tests/verify-business-statistics-db.cjs");
 const functions=[
  ["062_retail_product_purchases.sql","review_retail_product_purchase"],
  ["065_store_optional_business_teacher.sql","enforce_business_teacher_matrix_v65"],
  ["079_supplement_verification_review.sql","enforce_verification_teacher_matrix_v79"],
  ["065_store_optional_business_teacher.sql","validate_retail_product_purchase_insert"],
  ["092_historical_customer_business_stage.sql","refresh_customer_balance"],
  ["021_customer_product_effective_balances.sql","refresh_customer_balance_after_order"],
  ["058_order_integrity_and_submission_recovery.sql","enforce_current_recharge_integrity"],
  ["079_supplement_verification_review.sql","enforce_current_verification_integrity"],
  ["063_lock_down_database_client_access.sql","enforce_paid_verification_available_balance_v63"],
  ["047_retire_operation_accounts.sql","enforce_hq_order_reviewer"],
  ["047_retire_operation_accounts.sql","review_order_application"]
 ];
 for(const [file,name] of functions){
  const sql=read("database/migrations/"+file);
  await db.query(slice(sql,'CREATE OR REPLACE FUNCTION public.'+name+'(','$$;')+'$$;');
 }
 await db.query(slice(business,"CREATE TRIGGER qa_recharge_integrity","\x60);"));
 await db.query(`
 CREATE TRIGGER qa_purchase BEFORE INSERT ON retail_product_purchase_records FOR EACH ROW EXECUTE FUNCTION validate_retail_product_purchase_insert();
 CREATE TRIGGER qa_scope_recharge BEFORE INSERT ON recharge_records FOR EACH ROW EXECUTE FUNCTION enforce_business_teacher_matrix_v65();
 CREATE TRIGGER qa_scope_verification BEFORE INSERT ON verification_records FOR EACH ROW EXECUTE FUNCTION enforce_verification_teacher_matrix_v79();
 CREATE FUNCTION current_staff_account_id() RETURNS bigint LANGUAGE sql STABLE AS $$ SELECT current_setting('fixture.staff',true)::bigint $$;
 CREATE FUNCTION current_staff_role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT role_code FROM staff_accounts WHERE id=current_staff_account_id() AND account_status='ACTIVE' $$;
 CREATE TABLE verification_ble_qualifications(id bigint primary key,submitted_by_account_id bigint,store_id bigint);
 ALTER TABLE verification_ble_authorizations ADD COLUMN qualification_id bigint, ADD COLUMN expires_at timestamptz;
 INSERT INTO staff_accounts(id,auth_uid,role_code,staff_name,phone) VALUES
  (8001,'child-a','store','子账号甲','13700008001'),(8002,'child-b','store','子账号乙','13700008002'),
  (8003,'free','store','独立门店','13700008003'),(8004,'third','store','其他品牌','13700008004');
 INSERT INTO store_subaccounts VALUES(1,8001),(2,8002);
 UPDATE stores SET store_account_id=8003 WHERE id=3;
 INSERT INTO stores(id,store_code,store_name,store_status,store_account_id) VALUES (4,'X4','外部店','ACTIVE',8004),(5,'X5','封存店','ARCHIVED',NULL);
 INSERT INTO retail_products(id,product_code,product_name,product_status) VALUES(700,'FIX700','商品','ACTIVE');
 `);
 await db.query("INSERT INTO distributor_store_assignments(distributor_id,store_id,assigned_by) VALUES($1,4,1),($2,5,1)",[otherBrandId,brandId]);
 await db.query(slice(sql102,'CREATE VIEW public.store_account_bindings_v102','CREATE FUNCTION public.can_manage_store_subaccounts_v102'));
 await db.query(`ALTER TABLE retail_product_purchase_records ADD COLUMN IF NOT EXISTS updated_at timestamptz, ADD COLUMN IF NOT EXISTS review_note text, ADD COLUMN IF NOT EXISTS reviewed_by_account_id bigint;
 ALTER TABLE customers ADD COLUMN IF NOT EXISTS face_person_id text,ADD COLUMN IF NOT EXISTS photo_captured_at timestamptz,ADD COLUMN IF NOT EXISTS face_consent_at timestamptz;
 ALTER TABLE verification_ble_qualifications ADD COLUMN customer_id bigint, ADD COLUMN verification_id bigint,
 ADD COLUMN qualification_status text DEFAULT 'PENDING',ADD COLUMN expires_at timestamptz DEFAULT now()+interval '90 seconds';`);
 await db.query(read('database/migrations/105_customer_face_receipts.sql'));
 const sql115=read('database/migrations/115_customer_store_transfers.sql');
 check('console SQL',sql115,read('database/cloudbase-console/115-01-customer-store-transfers.sql'));
 await db.query(sql115);
 check('only transfer guards',await query(read('database/cloudbase-console/115-readonly-verify.sql')),
  [{order_guards:'4',history_rls:true,client_execute:false,transfer_count:'0'}]);
 await db.query(read('database/migrations/118_customer_transfer_roles.sql'));
 await db.query(read('database/migrations/119_customer_transfer_subaccounts.sql'));
 // 102/104 subaccount guards run in the separate full subaccount scenario.
 const cascade=read('database/migrations/111_store_archive_subaccounts.sql');
 await db.query(slice(cascade,'CREATE TABLE public.store_child_archive_events_v111','-- Keep the existing'));
 await db.query(cascade.slice(cascade.indexOf('CREATE FUNCTION public.archive_store_children_v111'),cascade.indexOf('COMMIT;')));
 const archiveCustomers=read('database/migrations/116_store_archive_customers.sql');
 check('SQL116 identical',archiveCustomers,read('database/cloudbase-console/116-01-store-archive-customers.sql'));
 await db.query(archiveCustomers);
 check('archive triggers enabled',await query(read('database/cloudbase-console/116-readonly-verify.sql')),
   [{customer_guards:'3',preexisting_active_customers_in_archived_stores:'0'}]);
 await db.query(`ALTER TABLE verification_ble_qualifications
 ADD COLUMN product_id bigint, ADD COLUMN teacher_id bigint, ADD COLUMN unit_count integer,
 ADD COLUMN verification_type text, ADD COLUMN units_reserved_at timestamptz,
 ADD COLUMN updated_at timestamptz, ADD COLUMN idempotency_key text UNIQUE;`);
 const reserveSql=read('database/migrations/072_ble_authorization_unit_reservation.sql');
 await db.query(slice(reserveSql,'CREATE OR REPLACE FUNCTION public.reserve_verification_ble_units','$$;')+'$$;');
 const freeze=read('database/migrations/117_pending_refund_freeze.sql');
 check('SQL117 identical',freeze,read('database/cloudbase-console/117-01-pending-refund-freeze.sql'));
 // An old pending refund must block installation, even with a positive balance.
 await db.query('BEGIN');
 try {
  await db.query("INSERT INTO recharge_records(id,recharge_code,recharge_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at,idempotency_key) VALUES(111702,'LEGACY','REFUND',1,1,1,1,'PENDING',2,now(),'legacy-pending')");
  await denied('legacy pending blocks rollout',db.query(freeze.slice(freeze.indexOf('SET LOCAL'),freeze.indexOf('CREATE INDEX pending_refunds'))),/Review existing pending refunds/);
 } finally {await db.query('ROLLBACK');}
 await db.query(freeze);
 check('freeze triggers enabled',await query(read('database/cloudbase-console/117-readonly-verify.sql')),
   [{enabled_guards:'4',hold_index:true,invalid_holds:'0'}]);
 const faceSource=read('cloudfunctions/faceRecognition/index.js');
 const faceFor=uid=>{
  const env={exports:{},process:{env:{}},console,Buffer,URL,require(id){
   if(id.startsWith('@cloudbase/'))return {init:()=>({auth:()=>({getUserInfo:()=>({uid})})})};
   if(id.startsWith('./'))return require('../../cloudfunctions/faceRecognition/'+id);
   return require(id);
  },query};
  vm.runInNewContext(faceSource+'\nexecuteSql=query;',env);
  return env;
 };
 const main=faceFor('qa-store'),child=faceFor('child-a'),ownerB=faceFor('qa-store2'),hq=faceFor('qa-hq');
 const roles=[['A主',main,2,1],['A子',child,8001,1],['B主',ownerB,3,2],['B子',faceFor('child-b'),8002,2]];
 for(const [role,api,actor,home] of roles){
  check(role+' default binding',(await api.activeBusinessCaller()).storeId,home);
  for(const id of [1,2,3,4,5,999]){
   if(id===home){
    const result=await api.activeBusinessCaller({storeId:id});
    check(role+' actor and shop',[result.staffId,result.storeId],[actor,home]);
    continue;
   }
   for(const method of ['activeBusinessCaller','activeCustomerCreationCaller','listActiveStoreCustomers','queryStoreCustomers','queryStoreBusinessRecords','queryInactiveVerificationCustomers','queryLowBalanceCustomers','getStoreDashboard','getStoreBusinessAnalytics']){
    await denied(role+' '+method+' outside '+id,api[method]({storeId:id}),{code:'FORBIDDEN'});
   }
  }
  check(role+' ordinary query binding',(await api.activeScopedQueryCaller({})).storeId,String(home));
 }
 const free=faceFor('free');
 check('standalone default',(await free.activeBusinessCaller({})).storeId,3);
 await denied('standalone cannot switch',free.activeBusinessCaller({storeId:1}),{code:'FORBIDDEN'});
 const teacher=faceFor('qa-teacher1');
 for(const storeId of [1,2,3,4])check('teacher chooses '+storeId,(await teacher.activeBusinessCaller({storeId})).storeId,storeId);
 await denied('teacher archived',teacher.activeBusinessCaller({storeId:5}),{code:'STORE_NOT_ACTIVE'});
 const staff=read('cloudfunctions/staffAccount/index.js');
 const stats=vm.createContext({sqlText:v=>"'"+String(v).replace(/'/g,"''")+"'",executeSql:query,
  fail:message=>{throw Error(message)},asDatabaseError:e=>{throw e},HQ_DASHBOARD_CHART_LIMIT:10,
  HQ_DASHBOARD_DEFAULT_PAGE_SIZE:100,HQ_DASHBOARD_MAX_PAGE_SIZE:500,HQ_DASHBOARD_MAX_PAGE_NUMBER:10000});
 vm.runInContext(slice(staff,"function strictDashboardDate(","function asDatabaseError(")+slice(staff,"function hqDashboardRow(","async function getHqDashboard(event"),stats);
 const counts=r=>[r.recharge,r.verification,r.refund,r.experience].map(Number);
 const range={startDate:'2026-12-01',endDate:'2026-12-31'};
 const summary=async()=>({
  storeA:counts((await main.getStoreBusinessAnalytics(range)).totals),
  storeB:counts((await ownerB.getStoreBusinessAnalytics(range)).totals),
  brand:counts((await portal('getHqDashboard',{mode:'overview',...range})).totals),
  hq:counts((await stats.getHqDashboardOverview(range)).totals)
 });
 await require('./customer-correction-db.cjs')({query,check,main,child,ownerB,hq,portal,summary,staff,stats,slice});
 await require('./refund-freeze-db.cjs')({query,one,check,denied,main,child,ownerB,hq,portal,brandId,pool,teacher});
 // A teacher-created profile with a legacy empty birthday. Archiving after a
 // form opens must also stop the original in-flight writer at the SQL row.
 const testCode="CORRECT-498";
 await query("INSERT INTO customers(id,customer_code,customer_name,created_store_id,created_by_account_id) VALUES(498,$1,'老师建档',1,11)",[testCode]);
 const editTeacherCustomer={customerCode:testCode,expectedName:"老师建档",expectedStoreId:"1",expectedBirthDate:"",customerName:"修正生日",birthDate:"2000-02-29"};
 const teacherEdit=(action,args={})=>teacher.exports.main({action,customerCode:testCode,...args});
 check("related teacher correction",(await teacherEdit("correctCustomerInfo",editTeacherCustomer)).ok,true);
 check("teacher writes message",(await teacherEdit("addCustomerMessage",{content:"原留言"})).ok,true);
 check("teacher writes notes",(await teacherEdit("updateCustomerNotes",{notes:"原备注",expectedNotes:""})).ok,true);
 const editAgain={...editTeacherCustomer,expectedName:"修正生日",expectedBirthDate:"2000-02-29",customerName:"不能覆盖"};
 const lock=await pool.connect();
 try {
   await lock.query("BEGIN");
   await lock.query("UPDATE customers SET customer_status='ARCHIVED' WHERE id=498");
   const attempts=[
     teacherEdit("correctCustomerInfo",editAgain),
     teacherEdit("updateCustomerNotes",{notes:"不能覆盖",expectedNotes:"原备注"}),
     teacherEdit("addCustomerMessage",{content:"不能新增"}),
     teacherEdit("updateCustomerDocument",{field:"carePlan",expected:"",value:"不能覆盖"})
   ];
   // Wait for a real update waiting on the archive instead of relying on a sleep.
   let waiting=0;
   for(let i=0;i<100 && !waiting;i++){
     waiting=Number(await one("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%public.customers%'"));
   }
   await lock.query("COMMIT");
   const outcomes=await Promise.all(attempts);
   check("customer writer actually blocked",waiting>0,true);
   check("archive wins concurrent correction, note, message and document",outcomes.map(x=>x.code),Array(4).fill("CUSTOMER_INACTIVE"));
 } finally { await lock.query("ROLLBACK");lock.release(); }
 check("teacher archived message readback",(await teacher.listCustomerMessages({customerCode:testCode})).messages.map(m=>m.content),["原留言"]);
 check("archived notes stable",await query("SELECT customer_name,notes,care_plan FROM customers WHERE id=498"),[{customer_name:"修正生日",notes:"原备注",care_plan:""}]);
 await query("UPDATE customers SET customer_status='ACTIVE' WHERE id=498");
 check("reactivation allows edit again",(await teacherEdit("correctCustomerInfo",editAgain)).ok,true);
 const baseline=await summary();
 // Exercise competing writes through independent PostgreSQL connections.
 await query("INSERT INTO customers(id,customer_code,customer_name,birth_date,created_store_id,created_by_account_id) VALUES(499,'BRAND-499','并发测试','1990-01-01',2,3)");
 const forUpdate=await pool.connect();
 try{
   await forUpdate.query('BEGIN');
   await forUpdate.query("SELECT transfer_customer_store_v115('qa-store2','BRAND-499',2,1,$1,0,'parallel_commit_customer')",[brandId]);
   const stale=denied('transfer vs order serializes stale source',
     query("INSERT INTO recharge_records(id,recharge_code,recharge_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at,idempotency_key) VALUES(499,'BR-499','NEW',2,499,1,2,'PENDING',3,now(),'BR:499')"),
     /CUSTOMER_STORE_CHANGED/);
   await forUpdate.query('COMMIT');
   await stale;
   check('rejected concurrent submission leaves no row',await one("SELECT count(*) FROM recharge_records WHERE customer_id=499"),'0');
   await forUpdate.query('BEGIN');
   await forUpdate.query("UPDATE stores SET store_status='ARCHIVED' WHERE id=2");
   const movedRevision=await one('SELECT max(id) FROM customer_store_transfers WHERE customer_id=499');
   const rollbackMove=one("SELECT transfer_customer_store_v115('qa-store','BRAND-499',1,2,$1,$2,'parallel_rollback_customer')",[brandId,movedRevision]);
   await forUpdate.query('ROLLBACK');
   check('transfer after concurrent archive rollback',await rollbackMove,'COMPLETED');
 }finally{forUpdate.release()}
 const actor=await roles[3][1].activeCustomerCreationCaller({storeId:'2'});
 await query("INSERT INTO customers(id,customer_code,customer_name,birth_date,created_store_id,created_by_account_id) VALUES(500,'BRAND-500','转店示例','1990-01-01',$1,$2)",[actor.storeId,actor.staffId]);
 check('creation belongs to B with B child actor',await query("SELECT created_store_id,created_by_account_id FROM customers WHERE id=500"),[{created_store_id:'2',created_by_account_id:'8002'}]);
 const recharge=(id,type,units,product=1,staffId=8002)=>query(`INSERT INTO recharge_records(id,recharge_code,recharge_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at,idempotency_key)
  VALUES($1,'BR-'||$1::bigint::text,$2,2,500,$3,$4,'PENDING',$5,'2026-12-13T10:00Z','BR:'||$1::bigint::text)`,[id,type,product,units,staffId]);
 const verify=(id,type,staffId,product=1,units=1)=>query(`INSERT INTO verification_records(id,verification_code,verification_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at,idempotency_key)
  VALUES($1,'BV-'||$1::bigint::text,$2,2,500,$3,$4,CASE WHEN $2='SUPPLEMENT' THEN 'PENDING' ELSE 'APPROVED' END,$5,'2026-12-13T11:00Z','BV:'||$1::bigint::text)`,[id,type,product,units,staffId]);
 const review=(type,id)=>query("SELECT * FROM review_order_application($1,$2,1,'APPROVED','合成审核')",[type,id]);
 const balance=async p=>Number(await one('SELECT remaining_count FROM customer_product_balances WHERE customer_id=500 AND product_id=$1',[p]));
 await recharge(500,'NEW',24);check('pending recharge not counted',await summary(),baseline);
 await review('RECHARGE',500);await recharge(501,'NEW',12,2,3);await review('RECHARGE',501);
 await recharge(502,'REFUND',2);await review('RECHARGE',502);
 await verify(500,'SUPPLEMENT',8002,1,2);check('pending supplement not debited',await balance(1),22);
 await review('VERIFICATION',500);
 await denied('store cannot grant experience',verify(501,'EXPERIENCE',8002),/store cannot submit EXPERIENCE/);
 await query("INSERT INTO retail_product_purchase_records(id,purchase_code,store_id,customer_id,retail_product_id,unit_count,submitted_by_account_id,submitted_at) VALUES(500,'BP-500',2,500,700,1,8002,now())");
 check('product belongs to B pending',await query('SELECT store_id,submitted_by_account_id,record_status FROM retail_product_purchase_records WHERE id=500'),[{store_id:'2',submitted_by_account_id:'8002',record_status:'PENDING'}]);
 const users=[3,8002,3,8002];
 await Promise.all(Array.from({length:8},(_,i)=>verify(510+i,'NORMAL',users[i%4])));
 check('same project concurrent debits',await balance(1),12);
 await Promise.all(Array.from({length:16},(_,i)=>verify(520+i,'NORMAL',users[i%4],i<8?1:2)));
 check('mixed projects debit balances',await Promise.all([balance(1),balance(2)]),[4,4]);
 const last=await Promise.allSettled(Array.from({length:12},(_,i)=>verify(550+i,'NORMAL',users[i%4])));
 check('only available units consumed',last.filter(x=>x.status==='fulfilled').length,4);
 check('no deadlocks under contention',last.filter(x=>x.status==='rejected'&&x.reason.code==='40P01').length,0);
 check('balance never below zero',await balance(1),0);
 const repeat=await Promise.allSettled(users.map(()=>verify(570,'NORMAL',8002,2)));
 check('duplicate idempotency',repeat.filter(x=>x.status==='fulfilled').length,1);
 check('duplicate deducted once',await balance(2),3);
 const after=await summary();
 for(const key of Object.keys(after)){
  check('net ledger delta '+key,after[key].map((n,i)=>n-baseline[key][i]),key==='storeA'?[0,0,0,0]:[36,31,2,0]);
 }
 for(const [name,api,actor,home] of [...roles,['HQ',hq,1,0]]){
  for(const recordType of ['RECHARGE','VERIFICATION']){
   const rows=(await api.queryStoreBusinessRecords({recordType,exportAll:true})).records.filter(r=>/^B[RV]-/.test(r.recordCode));
   check(name+' '+recordType+' visibility',rows.length,home===1?0:recordType==='RECHARGE'?3:30);
   if(rows.length)check(name+' '+recordType+' destinations',[...new Set(rows.map(r=>r.storeId))],['2']);
  }
  check(name+' customer lookup',(await api.queryStoreCustomers({exportAll:true})).customers.some(c=>c.customerCode==='BRAND-500'),home!==1);
 }
 for(const type of ['recharge','verification']){
  check(type+' original operator',await one('SELECT submitted_by_account_id FROM '+type+'_records WHERE id=500'),'8002');
  check(type+' original store',await one('SELECT store_id FROM '+type+'_records WHERE id=500'),'2');
 }
 const parallel=await Promise.all(roles.map(([,api])=>api.activeBusinessCaller()));
 check('parallel login identities',parallel.map(r=>r.storeId),[1,1,2,2]);
 const brandUid=await one('SELECT auth_uid FROM staff_accounts WHERE id=$1',[brandId]);
 const brand=faceFor(brandUid);
 const customerCode='BRAND-500',profile={customerCode};
 const context=(api,brandView=false)=>api.exports.main({action:'getCustomerTransferContext',customerCode,brandView});
 const transfer=(uid,id,src=2,dst=1,revision=0,brand=brandId)=>one('SELECT transfer_customer_store_v115($1,$2,$3,$4,$5,$6,$7)',[uid,customerCode,src,dst,brand,revision,'test_transfer_'+id]);
 const ctx=await context(ownerB);
 for(const [label,command,outcome] of [
  ['origin archived',"UPDATE stores SET store_status='ARCHIVED' WHERE id=2",'DENIED'],
  ['destination archived',"UPDATE stores SET store_status='ARCHIVED' WHERE id=1",'DENIED'],
  ['owner archived',"UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=3",'DENIED']]){
   await db.query('BEGIN');
   try{
     await db.query(command);
     const result=await db.query("SELECT transfer_customer_store_v115('qa-store2','BRAND-500',2,1,$1,0,'fixture_archived') result",[brandId]);
     check(label+' on submit',result.rows[0].result,outcome);
   }finally{await db.query('ROLLBACK')}
 }
 check('owner targets',ctx.stores.map(x=>x.id),['1']);
 check('brand targets',(await context(brand,true)).stores.map(x=>x.id),['1']);
 check('child sees same brand targets',(await context(roles[3][1])).stores.map(s=>s.id),['1']);
 check('HQ sees same brand targets',(await context(hq)).stores.map(x=>x.id),['1']);
 await require('./customer-transfer-roles-db.cjs')({query,one,check,db,pool,brandId,otherBrandId,faceFor});
 for(const uid of ['free','qa-store','child-a','third'])check(uid+' cannot move',await transfer(uid,uid),'DENIED');
 for(const id of [2,3,4,5,999])check('target '+id,await transfer('qa-store2',id,2,id),id===2?'INVALID':'DENIED');
 check('foreign brand',await transfer('qa-store2','foreign',2,1,0,otherBrandId),'DENIED');
 await query("UPDATE customers SET face_person_id='CF-before',profile_photo_file_id='pg://fixture/2/old',notes='备注',care_plan='计划',operation_steps='流程' WHERE id=500");
 const photo=(api,extra={})=>api.customerFaceService().get({...profile,...extra});
 const initialPhoto=await photo(ownerB);
 check('photo before transfer',initialPhoto.enrolled,true);
 await query("INSERT INTO verification_ble_qualifications(id,submitted_by_account_id,store_id,customer_id) VALUES(500,8002,2,500)");
 check('open checkout blocks transfer',await transfer('qa-store2','pending'),'BUSY');
 await query("UPDATE verification_ble_qualifications SET qualification_status='EXPIRED',expires_at=now()-interval '1 minute' WHERE id=500");
 await query("INSERT INTO verification_ble_authorizations(id,qualification_id,authorization_status) VALUES(500,500,'DEVICE_WORKING')");
 check('working device blocks transfer',await transfer('qa-store2','working'),'BUSY');
 await query("UPDATE verification_ble_authorizations SET authorization_status='ISSUED',expires_at=now()+interval '30 seconds' WHERE id=500");
 check('issued authorization blocks transfer',await transfer('qa-store2','issued'),'BUSY');
 await query("UPDATE verification_ble_authorizations SET authorization_status='FAILED' WHERE id=500");
 await recharge(610,'NEW',5,2);
 await recharge(611,'REFUND',1,2);
 await verify(610,'SUPPLEMENT',8002,2);
 const orders=async()=>query(`SELECT 'R' as kind,id,store_id,submitted_at,submitted_by_account_id,teacher_id FROM recharge_records WHERE customer_id=500
 UNION ALL SELECT 'V',id,store_id,submitted_at,submitted_by_account_id,teacher_id FROM verification_records WHERE customer_id=500
 UNION ALL SELECT 'P',id,store_id,submitted_at,submitted_by_account_id,teacher_id FROM retail_product_purchase_records WHERE customer_id=500 ORDER BY kind,id`);
 const snapshot=JSON.stringify(await orders());
 const payload={action:'transferCustomerStore',customerCode,fromStoreId:'2',toStoreId:'1',revision:ctx.revision,brandId:ctx.brandId,requestId:'test_transfer_replay'};
 const results=await Promise.all(Array.from({length:8},()=>ownerB.exports.main(payload)));
 check('same request replay',results.map(x=>x.completed),Array(8).fill(true));
 check('one transfer one row',await one('SELECT count(*) FROM customer_store_transfers WHERE customer_id=500'),'1');
 check('previous totals unchanged',await summary(),after);
 check('transfer keeps employee and store and time',JSON.stringify(await orders()),snapshot);
 check('transfer keeps balance',await balance(2),3);
 check('transfer keeps original customer and notes',await query('SELECT created_store_id,customer_code,created_by_account_id,notes,care_plan,operation_steps FROM customers WHERE id=500'),
  [{created_store_id:'1',customer_code:customerCode,created_by_account_id:'8002',notes:'备注',care_plan:'计划',operation_steps:'流程'}]);
 await denied('previous owner stale photo',ownerB.customerFaceService().save({...profile,expectedFaceVersion:initialPhoto.faceVersion,consent:true}),{code:'CUSTOMER_NOT_FOUND'});
 await denied('previous child photo',photo(roles[3][1]),{code:'CUSTOMER_NOT_FOUND'});
 await denied('previous owner no profile',ownerB.getCustomerProfile(profile),{code:'CUSTOMER_NOT_FOUND'});
 check('brand no photo edit',(await portal('getCustomerProfile',profile)).permissions.canUpdatePhoto,false);
 check('new store photo retained',(await photo(main)).faceVersion,initialPhoto.faceVersion);
 check('new child photo retained',(await photo(child)).faceVersion,initialPhoto.faceVersion);
 check('new child audit',(await context(child)).history.length,1);
 check('hq audit',(await context(hq)).history.length,1);
 check('brand audit',(await context(brand,true)).history.length,1);
 check('old store no log',(await context(ownerB)).ok,false);
 await denied('stale recharge',recharge(620,'NEW',1),/CUSTOMER_STORE_CHANGED/);
 await denied('stale refund',recharge(621,'REFUND',1),/CUSTOMER_STORE_CHANGED/);
 await denied('stale normal',verify(620,'NORMAL',3,2),/CUSTOMER_STORE_CHANGED/);
 await denied('stale supplement',verify(621,'SUPPLEMENT',8002,2),/CUSTOMER_STORE_CHANGED/);
 await denied('stale qualification',query("INSERT INTO verification_ble_qualifications(id,submitted_by_account_id,store_id,customer_id) VALUES(501,8002,2,500)"),/CUSTOMER_STORE_CHANGED/);
 await denied('stale product',query("INSERT INTO retail_product_purchase_records(id,store_id,customer_id,submitted_by_account_id,retail_product_id) VALUES(620,2,500,8002,700)"),/CUSTOMER_STORE_CHANGED/);
 await review('RECHARGE',610);
 check('old recharge credited after transfer',await balance(2),8);
 await review('RECHARGE',611);
 check('old refund debited after transfer',await balance(2),7);
 await review('VERIFICATION',610);
 check('old supplement debited after transfer',await balance(2),6);
 await query("SELECT * FROM review_retail_product_purchase(500,1,'APPROVED','')");
 check('old product purchase reviewed',await one('SELECT record_status FROM retail_product_purchase_records WHERE id=500'),'APPROVED');
 check('late approval retains order scope',JSON.stringify(await orders()),snapshot);
 const approved=await summary();
 for(const key of Object.keys(approved))check('post-transfer approvals '+key,approved[key].map((n,i)=>n-after[key][i]),key==='storeA'?[0,0,0,0]:[5,1,1,0]);
 for(const [role,api] of roles){
   const orig=role.includes('B');
   check(role+' current roster',(await api.queryStoreCustomers({exportAll:true})).customers.some(r=>r.customerCode===customerCode),!orig);
   for(const recordType of ['RECHARGE','VERIFICATION']){
    const rows=(await api.queryStoreBusinessRecords({recordType,exportAll:true})).records.filter(r=>/^B[RV]-/.test(r.recordCode));
    check(role+' after transfer '+recordType,rows.length,orig?recordType==='RECHARGE'?5:31:0);
   }
 }
 const customer=await main.getCustomerProfile(profile);
 check('profile all old business',[customer.recharges.length,customer.refunds.length,customer.verifications.length,customer.productPurchases.length],[3,2,31,1]);
 check('current store may edit photo',customer.permissions.canUpdatePhoto,true);
 const afterMove={...profile,expectedName:"转店示例",expectedBirthDate:"1990-01-01",customerName:"转店后修正",birthDate:"1993-03-04"};
 check("former store cannot correct after transfer",(await ownerB.exports.main({action:"correctCustomerInfo",...afterMove,expectedStoreId:"2"})).ok,false);
 check("new store corrects transferred customer",(await main.correctCustomerInfo({...afterMove,expectedStoreId:"1"})).ok,true);
 check("face reference unchanged after correction",(await photo(main)).faceVersion,initialPhoto.faceVersion);
 check("corrected transferred customer order snapshots",JSON.stringify(await orders()),snapshot);
 check("transferred balance after correction",await balance(2),6);
 await main.correctCustomerInfo({...profile,expectedStoreId:"1",expectedName:afterMove.customerName,expectedBirthDate:afterMove.birthDate,customerName:"转店示例",birthDate:"1990-01-01"});
 await query(`INSERT INTO verification_records(id,verification_code,verification_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at,idempotency_key)
 VALUES(630,'BV-630','NORMAL',1,500,2,1,'APPROVED',8001,'2026-12-14T01:00Z','BV:630')`);
 check('future verification uses carried balance',await balance(2),5);
 const latest=await summary();
 for(const key of Object.keys(latest))check('future verification '+key,latest[key].map((n,i)=>n-approved[key][i]),key==='storeB'?[0,0,0,0]:[0,1,0,0]);
 for(const kind of ['recharges','verifications','refunds','productPurchases']){
   check(kind+' old store id code and name',customer[kind].every(x=>x.orderStoreId==='2'&&x.orderStoreCode==='QA-S-2'&&x.orderStoreName==='合成门店二'),true);
 }
 const productPage=await main.getCustomerProfile({...profile,historyType:'PRODUCT_PURCHASE',historyPage:1,historyPageSize:10});
 check('product page old store',productPage.productPurchases[0].orderStoreCode,'QA-S-2');
 check('correct new store number',(await main.getCustomerProfile(profile)).verifications.find(x=>x.id==='630').orderStoreCode,'QA-S-1');
 const actorCodes=await query("SELECT store_id,submitted_by_account_id FROM verification_records WHERE id=630");
 check('future employee and store',actorCodes,[{store_id:'1',submitted_by_account_id:'8001'}]);
 // Only external image, storage and face API calls are synthetic. Use the real
 // authorization, optimistic photo update, completion receipt and SQL.
 const editPhoto=(api,beforeUpload=async()=>{})=>require('../../cloudfunctions/faceRecognition/customer-face')({
  activeCaller:api.activeCustomerProfileCaller,customerCode:api.customerStatusCode,executeSql:query,
  sqlText:api.sqlText,scope:api.customerProfileScope,fail:api.fail,requestKey:x=>x,
  cleanImage:()=>({buffer:Buffer.from('fixture'),base64:'fixture'}),faceClient:()=>({CreatePerson:async()=>({FaceId:'test'})}),
  inspectFaceImage:async()=>{},inspectLiveness:async()=>{},required:()=>'',deletePhoto:async()=>{},deletePerson:async()=>{},
  uploadPhoto:async store=>{await beforeUpload();return {reference:'pg://fixture/'+store+'/replacement'};}
 });
 const saveInput={...profile,expectedFaceVersion:initialPhoto.faceVersion,consent:true,clientRequestId:'fixture_photo_edit_1'};
 check('replacement by new owner',(await editPhoto(main).save(saveInput)).replaced,true);
 check('replacement receipt old photo preserved',await one('SELECT previous_photo_reference FROM customer_face_enrollment_receipts WHERE customer_id=500'),'pg://fixture/2/old');
 check('photo saved to current store',await one("SELECT profile_photo_file_id FROM customers WHERE id=500"),'pg://fixture/1/replacement');
 const activePhoto=await photo(main);
 await denied('brand cannot replace',editPhoto(brand).save(saveInput),/权限|查看|身份|账号/);
 // Roll back this shop-archive scenario before testing the return transfer.
 const transaction=await pool.connect();
 try{
   await transaction.query('BEGIN');
   await transaction.query("UPDATE stores SET store_status='ARCHIVED' WHERE id=2");
   const archived=await transaction.query("SELECT id,customer_status FROM customers WHERE id IN(2,500) ORDER BY id");
   check('transferred customer survives original store archive',archived.rows,[{id:'2',customer_status:'ARCHIVED'},{id:'500',customer_status:'ACTIVE'}]);
   await transaction.query('ROLLBACK');
 }finally{transaction.release()}
 const revision=(await context(brand,true)).revision;
 let race;
 await denied('in-flight old store photo blocked',editPhoto(main,async()=>{
  race=await Promise.all(Array.from({length:8},(_,i)=>transfer(brandUid,'brand'+i,1,2,revision)));
 }).save({...saveInput,clientRequestId:'fixture_photo_edit_2',expectedFaceVersion:activePhoto.faceVersion}),{code:'CUSTOMER_NOT_FOUND'});
 check('late photo did not overwrite',(await photo(ownerB)).faceVersion,activePhoto.faceVersion);
 check('competing submissions exactly one winner',race.filter(x=>x==='COMPLETED').length,1);
 check('other submissions stale',race.filter(x=>x==='CHANGED').length,7);
 check('ABA stale request rejected',await transfer('qa-store2','stale'),'CHANGED');
 check('back transfer leaves balance',await balance(2),5);
 check('audit kept both actors',await query('SELECT actor_role,from_store_id,to_store_id FROM customer_store_transfers WHERE customer_id=500 ORDER BY id'),
 [{actor_role:'store',from_store_id:'2',to_store_id:'1'},{actor_role:'distributor',from_store_id:'1',to_store_id:'2'}]);
 const restoredRevision=(await context(ownerB)).revision;
 await query("UPDATE customers SET customer_status='ARCHIVED' WHERE id=500");
 const archivedInfo={...profile,expectedStoreId:"2",expectedBirthDate:"1990-01-01",expectedName:"转店示例",customerName:"不应修改",birthDate:"2020-01-01"};
 for (const [action,body] of [
   ["correctCustomerInfo",archivedInfo],["updateCustomerNotes",{notes:"新备注"}],
   ["updateCustomerDocument",{field:"carePlan",expected:"计划",value:"新方案"}],
   ["updateCustomerDocument",{field:"operationSteps",expected:"流程",value:"新流程"}],
   ["addCustomerMessage",{content:"不应新增"}],["saveCustomerFacePhoto",{consent:true}]
 ]) {
   for(const [label,api] of [["hq",hq],["owner",ownerB],["child",roles[3][1]]]){
     const result=await api.exports.main({action,...profile,...body});
     check(label+' archived '+action+(body.field||""),[result.ok,result.code,result.message],[false,"CUSTOMER_INACTIVE","非活跃状态，无法修改"]);
   }
 }
 check("archived profile history visible",(await ownerB.getCustomerProfile(profile)).verifications.length,32);
 check('archived customer no target',(await context(ownerB)).stores,[]);
 check('archived customer stale confirmation',await transfer('qa-store2','archived',2,1,restoredRevision),'CHANGED');
 await query("UPDATE customers SET customer_status='ACTIVE' WHERE id=500");
 await query("UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=8002");
 check('employee archive leaves customer',await one('SELECT customer_status FROM customers WHERE id=500'),'ACTIVE');
 await denied('archived employee no customer',roles[3][1].getCustomerProfile(profile),{code:'ARCHIVED'});
 await assignSecond(['2'],'scope_removed_fixture');
 check('removed store hidden in brand history',(await context(brand,true)).history,[]);
 check('old menu after removal',await transfer('qa-store2','removed',2,1,restoredRevision),'DENIED');
 check('sole store no destinations',(await context(ownerB)).stores,[]);
 // Run with the same role and customer scope SQL as the photo editor. The
 // image service and storage remain local stand-ins, and only the disposable
 // fixture gets a photo receipt.
 const albumCustomer = {customerCode:'QA-ALBUM-099'};
 await query("INSERT INTO customers(id,customer_code,customer_name,created_store_id,created_by_account_id) VALUES(509801,$1,'资料照示例',1,11)",[albumCustomer.customerCode]);
 for (const [label,api,actor] of [['HQ',hq,1],['store',main,2],['employee',child,8001],['related teacher',teacher,11],['HQ replacement',hq,1]]) {
   const page = await api.getCustomerProfile(albumCustomer);
   const before = await api.customerFaceService().get(albumCustomer);
   check(label+' profile edit permission',page.permissions.canUpdatePhoto,true);
   check(label+' photo state before save',before.hasProfilePhoto,label!=='HQ');
   const input = {...albumCustomer,consent:true,expectedFaceVersion:before.faceVersion,clientRequestId:'profile_fixture_'+actor+(label==='HQ replacement'?'_replace':'')};
   const saved = await editPhoto(api).save(input);
   check(label+' photo receipt',[saved.completed,saved.replaced],[true,label!=='HQ']);
   const after = await api.customerFaceService().get(albumCustomer);
   check(label+' photo becomes current',after.enrolled && before.faceVersion!==after.faceVersion,true);
   check(label+' repeat returns receipt',(await editPhoto(api).save(input)).idempotentReplay,true);
   check(label+' recorded actor',await one('SELECT actor_account_id FROM customer_face_enrollment_receipts WHERE customer_id=509801 AND client_request_id=$1',[input.clientRequestId]),String(actor));
 }
 const otherCustomer={customerCode:'QA-ALBUM-OTHER'};
 await query("INSERT INTO customers(id,customer_code,customer_name,created_store_id,created_by_account_id) VALUES(509802,$1,'门店建档示例',1,2)",[otherCustomer.customerCode]);
 for(const [label,api,target,code] of [
   ['other store',ownerB,albumCustomer,'CUSTOMER_NOT_FOUND'],
   ['independent store',free,albumCustomer,'CUSTOMER_NOT_FOUND'],
   ['unrelated teacher',teacher,otherCustomer,'CUSTOMER_NOT_FOUND'],
   ['archived employee',roles[3][1],albumCustomer,'ARCHIVED'],
   ['brand',brand,albumCustomer,'FORBIDDEN']
 ]) {
   await denied(label+' cannot enter photo editor',api.customerFaceService().get(target),{code});
   await denied(label+' cannot save photo',editPhoto(api).save({...target,consent:true}),{code});
 }
 const frozen = await hq.customerFaceService().get(albumCustomer);
 await query("UPDATE customers SET customer_status='ARCHIVED' WHERE id=509801");
 for(const [label,api] of [['HQ',hq],['store',main],['employee',child],['teacher',teacher]]) {
   await denied(label+' inactive photo editor',api.customerFaceService().get(albumCustomer),{code:'CUSTOMER_INACTIVE'});
   await denied(label+' inactive photo save',editPhoto(api).save({...albumCustomer,consent:true,
     expectedFaceVersion:frozen.faceVersion,clientRequestId:'inactive_photo_fixture'}),{code:'CUSTOMER_INACTIVE'});
 }
 check('no additional photo receipts',await one('SELECT count(*) FROM customer_face_enrollment_receipts WHERE customer_id IN (509801,509802)'),'5');
 console.log(JSON.stringify({unique:checks.size,productionWrites:0,checks:[...checks]}));
};
