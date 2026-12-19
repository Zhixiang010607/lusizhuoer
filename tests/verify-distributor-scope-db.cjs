"use strict";
// Disposable loopback PostgreSQL only; never accepts a production URL.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict"),vm=require("node:vm");
const {AsyncLocalStorage}=require("node:async_hooks");
const {EventEmitter}=require("node:events");
const root=path.resolve(__dirname,".."),read=p=>fs.readFileSync(path.join(root,p),"utf8");
async function main(){
 const {Client,Pool}=require(path.resolve(process.argv[2]));
 const port=Number(process.env.PG_PORT||55486);assert.ok([55486,55487,55488,55621].includes(port),"Only named loopback audit ports are supported");
 const options={host:"127.0.0.1",port,user:"audit",password:"local-audit-only"};
 const name="distributor_fixture_"+Date.now(),admin=new Client({...options,database:"postgres"});
 let db,pool,checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
 await admin.connect();
 for(const role of ['anon','authenticated','service_role'])if(!(await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[role])).rowCount)await admin.query(`CREATE ROLE ${role}${role==='service_role'?' BYPASSRLS':''}`);
 await admin.query(`CREATE DATABASE ${name}`);
 try{
  db=new Client({...options,database:name});await db.connect();
  pool=new Pool({...options,database:name,max:32});
  const source=read("tests/verify-business-statistics-db.cjs"),start=source.indexOf("await db.exec(`")+15,end=source.indexOf("`);",start);
  await db.query(source.slice(start,end));
  await db.query(read("database/cloudbase-console/112-01-customer-documents.sql"));
  await db.query("UPDATE customers SET care_plan='计划甲',operation_steps='流程乙',notes='备注丙' WHERE id=1");
  await db.query(`DELETE FROM staff_accounts WHERE role_code='operation';
   ALTER TABLE staff_accounts ADD CONSTRAINT staff_accounts_role_code_check CHECK(role_code IN('hq','teacher','store'));
   ALTER TABLE staff_accounts ADD COLUMN staff_name text NOT NULL DEFAULT '合成账号',ADD COLUMN password_initialized_at timestamptz,ADD COLUMN password_changed_at timestamptz,ADD COLUMN password_change_required boolean DEFAULT false,ADD COLUMN updated_at timestamptz DEFAULT now();
   CREATE SEQUENCE staff_accounts_id_seq;ALTER TABLE staff_accounts ALTER COLUMN id SET DEFAULT nextval('staff_accounts_id_seq');SELECT setval('staff_accounts_id_seq',1000);
   UPDATE staff_accounts SET phone='139000000'||lpad(id::text,2,'0');
   CREATE TABLE credential_events(id bigserial PRIMARY KEY,target_staff_account_id bigint,actor_staff_account_id bigint,event_type text);
   ALTER TABLE stores ADD COLUMN updated_at timestamptz;CREATE TABLE store_profile_changes(store_id bigint,after_profile jsonb,state text);
   CREATE TABLE teacher_profile_changes(after_profile jsonb,state text);
   CREATE TABLE store_subaccounts(store_id bigint,staff_account_id bigint PRIMARY KEY);
   CREATE TABLE store_subaccount_operations(store_id bigint,actor_id bigint,kind text,fields jsonb,state text);
   CREATE TABLE store_subaccount_profile_changes(store_id bigint,actor_id bigint,kind text,after_profile jsonb,state text);
  `);
  const legacyRegistry=process.env.LEGACY_ACCESS_ROLES==='1';
  await db.query(read('tests/fixtures/distributor-staff-code.sql'));
  if(legacyRegistry)await db.query('CREATE TABLE access_roles(role_code text PRIMARY KEY)');
  await db.query(read("database/cloudbase-console/109-01-distributor-accounts.sql"));
  eq((await db.query("SELECT to_regclass('public.access_roles') IS NOT NULL AS present")).rows[0].present,legacyRegistry);
  if(legacyRegistry)eq((await db.query("SELECT role_code FROM access_roles")).rows,[{role_code:'distributor'}]);
  // The CLI preserves one result set; the actual handoff check must expose every gate together.
  const handoff=await db.query(read('database/cloudbase-console/109-readonly-verify.sql'));
  eq(Array.isArray(handoff),false);eq(handoff.rows.length,1);
  for(const key of ['assignments_ready','profiles_ready','requests_ready','scope_history_index_ready','distributor_code_sequence_ready','scope_ready','management_ready','evidence_audit_ready'])eq(handoff.rows[0][key],true);
  for(const key of ['duplicate_store_owners','invalid_distributor_owners','exposed_client_table_grants','exposed_client_function_grants'])eq(handoff.rows[0][key],'0');
  const sqlText=v=>"'"+String(v??"").replace(/'/g,"''")+"'",fail=(message,code)=>{throw Object.assign(new Error(message),{code});};
  // Exercise the real per-field compare-and-set against independent PostgreSQL connections.
  const faceCode=read("cloudfunctions/faceRecognition/index.js");
  const part=(from,to)=>faceCode.slice(faceCode.indexOf(from),faceCode.indexOf(to,faceCode.indexOf(from)));
  const documentWriter=caller=>vm.runInNewContext(
   part("function customerProfileScope(","function customerStatusScope(")+
   part("async function findCustomerForNotes(","function customerStatusResult(")+
   part("async function rejectInactiveCustomer(","// Keep order ownership,")+
   part("async function updateCustomerDocument(","async function executeCustomerMessageSql(")+"\nupdateCustomerDocument",
   {fail,sqlText,activeCustomerProfileCaller:async()=>caller,executeSql:async sql=>(await pool.query(sql)).rows});
  const write=documentWriter({role:"store",storeId:2});
  const plan={customerCode:"QA-C-2",field:"carePlan",expected:"",value:"计划"};
  await assert.rejects(documentWriter({role:"store",storeId:1})(plan),{code:"CUSTOMER_DOCUMENT_CONFLICT"});
  await assert.rejects(write({...plan,field:"notes"}),{code:"CUSTOMER_DOCUMENT_INVALID"});
  await assert.rejects(write({...plan,value:"字".repeat(5001)}),{code:"CUSTOMER_DOCUMENT_INVALID"});
  const updated=await Promise.allSettled([
   ...Array.from({length:8},(_,i)=>write({...plan,value:"计划"+i})),
   write({...plan,field:"operationSteps",value:"步骤'一\r\n二"})
  ]);
  eq(updated.slice(0,8).filter(r=>r.status==="fulfilled").length,1);
  eq(updated.filter(r=>r.reason?.code==="CUSTOMER_DOCUMENT_CONFLICT").length,7);
  eq(updated[8].value.value,"步骤'一\n二");
  const winner=updated.find(r=>r.status==="fulfilled").value.value;
  eq((await db.query("SELECT notes,care_plan,operation_steps FROM customers WHERE id=2")).rows,
     [{notes:"",care_plan:winner,operation_steps:"步骤'一\n二"}]);
  await write({...plan,expected:winner,value:""});
  await write({...plan,field:"operationSteps",expected:"步骤'一\n二",value:""});
  const users=new Map([['qa-hq',{Uid:'qa-hq',Phone:'13900000001',Name:'staff_13900000001',UserStatus:'ACTIVE'}]]);let authWrites=0,authMode="";
  const service=require("../cloudfunctions/staffAccount/distributor-accounts").createDistributorAccounts({executeSql:async sql=>(await db.query(sql)).rows,sqlText,numericId:v=>{assert.match(String(v),/^[1-9]\d*$/);return String(v);},validatePassword:v=>{assert.match(v,/^[A-Za-z0-9]/);return v;},manager:()=>({user:{
   async describeUserList({phone,name,uidList}){return{Data:{UserList:[...users.values()].filter(u=>uidList?uidList.includes(u.Uid):phone?u.Phone===phone.replace(/^\+86/,''):u.Name===name)}};},
   async createUser(v){authWrites++;users.set(v.uid,{Uid:v.uid,Phone:v.phone,Name:v.name,Description:v.description,UserStatus:v.userStatus});return{Data:{Uid:v.uid}};},
   async modifyUser(v){authWrites++;if(authMode==="before")throw Error("synthetic Auth write uncertain");const u=users.get(v.uid);if(v.phone)u.Phone=v.phone;if(v.name)u.Name=v.name;if(v.userStatus)u.UserStatus=v.userStatus;return{Data:{Success:true}};}
  }})});
  const hq={uid:"qa-hq",profile:{role:"hq"}},call=(a,e={})=>service.handle(a,hq,e);
  const first=await call("createDistributorAccount",{clientRequestId:"dealer_fixture_one",name:"合成经销商一",contactName:"负责人甲",phone:"13900009001",initialPassword:"Aa1!fixture"});eq(first.completed,true);
  const second=await call("createDistributorAccount",{clientRequestId:"dealer_fixture_two",name:"合成经销商二",contactName:"负责人乙",phone:"13900009002",initialPassword:"Aa1!fixture"});eq(second.completed,true);
  eq((await db.query("SELECT staff_code FROM staff_accounts WHERE role_code='distributor' ORDER BY id")).rows,[{staff_code:'DLR001'},{staff_code:'DLR002'}]);
  let current=await call("getDistributorAccount",{staffId:first.staffId});
  const assigned=await call("saveDistributorStores",{clientRequestId:"assign_fixture_one",staffId:first.staffId,revision:current.revision,storeIds:["1"]});eq(assigned.completed,true);
  await assert.rejects(call("saveDistributorStores",{clientRequestId:"assign_fixture_two",staffId:second.staffId,revision:second.revision,storeIds:["1"]}),/其他经销商/);checks++;
  eq((await call("saveDistributorStores",{clientRequestId:"assign_fixture_other",staffId:second.staffId,revision:second.revision,storeIds:["2"]})).completed,true);
  await db.query(read("database/cloudbase-console/113-01-brand-store-subaccounts.sql"));
  const uid=first.profile.authUid,scope=column=>`public.distributor_can_read_store_v109(${sqlText(uid)},${column}::bigint)`;
  // Brand management is HQ-only even when the requested target is the signed-in brand.
  const self={uid,profile:{role:'distributor',staffId:first.staffId}},beforeSelf=authWrites;
  const own=await call('getDistributorAccount',{staffId:first.staffId});
  const selfArchive={staffId:first.staffId,status:'ARCHIVED',revision:own.revision,clientRequestId:'archiveTree_self_fixture'};
  await assert.rejects(service.handle('setDistributorStatus',self,selfArchive),{code:'DISTRIBUTOR_HQ_ONLY'});checks++;
  await assert.rejects(db.query("SELECT distributor_operation_v109($1,$2,'PREPARE','STATUS',$3,$4,$5::jsonb)",
    [uid,selfArchive.clientRequestId,first.staffId,own.revision,JSON.stringify({status:'ARCHIVED'})]),/DISTRIBUTOR_HQ_ONLY/);checks++;
  eq(authWrites,beforeSelf);
  eq((await db.query("SELECT count(*)::int n FROM distributor_operations WHERE request_id=$1",[selfArchive.clientRequestId])).rows[0].n,0);
  eq((await call('getDistributorAccount',{staffId:first.staffId})).profile.status,'ACTIVE');
  eq((await db.query("SELECT store_status FROM stores WHERE id=1")).rows[0].store_status,'ACTIVE');
  eq((await db.query("SELECT can_manage_store_subaccounts_v102($1,1) own,can_manage_store_subaccounts_v102($1,2) other,can_manage_store_subaccounts_v102('qa-hq',1) hq",[uid])).rows[0],{own:true,other:false,hq:false});
  await db.query("INSERT INTO store_subaccount_operations(actor_id,store_id,state) VALUES($1,1,'PREPARED')",[first.staffId]);
  current=await call('getDistributorAccount',{staffId:first.staffId});
  await assert.rejects(call('saveDistributorStores',{staffId:first.staffId,revision:current.revision,storeIds:[],clientRequestId:'while_editing_child'}),/未完成/);checks++;
  await db.query("DELETE FROM store_subaccount_operations");
  eq((await db.query(`SELECT id FROM stores WHERE ${scope('id')} ORDER BY id`)).rows,[{id:'1'}]);
  eq((await db.query(`SELECT distributor_can_read_store_v109($1,2) AS allowed`,[uid])).rows[0].allowed,false);
  const model=require("../cloudfunctions/distributorPortal/read-model").createReadModel({executeSql:async sql=>{try{return(await pool.query(sql)).rows;}catch(e){e.message+='\n'+sql;throw e;}},sqlText,fail,caller:{uid,role:"distributor",staffId:first.staffId},storeScope:scope});
  const list=await model.queryStoreCustomers({limit:10});eq(list.customers.map(c=>c.customerCode),["QA-C-1"]);
  const exported=await model.queryStoreCustomers({exportAll:true});eq(exported.customers.map(c=>c.customerCode),["QA-C-1"]);
  await assert.rejects(model.queryStoreCustomers({storeId:2}),/不在当前经销商名下/);checks++;
  const dashboard=await model.getStoreDashboard({storeId:1});eq(dashboard.store.store_name,"合成门店一");
  await assert.rejects(model.getStoreDashboard({storeId:2}),/不在当前经销商名下/);checks++;
  await db.query(`ALTER TABLE products ADD COLUMN product_type text,ADD COLUMN description text,ADD COLUMN receipt_template_updated_by bigint,
   ADD COLUMN receipt_logo_file_id text,ADD COLUMN receipt_logo_mime_type text,ADD COLUMN receipt_logo_bytes int,ADD COLUMN receipt_logo_width int,ADD COLUMN receipt_logo_height int,
   ADD COLUMN receipt_logo_original_name text,ADD COLUMN verification_receipt_instructions text,ADD COLUMN recharge_receipt_instructions text,ADD COLUMN receipt_template_updated_at timestamptz;
   ALTER TABLE recharge_records ADD COLUMN void_request_note text,ADD COLUMN void_requested_at timestamptz,ADD COLUMN void_review_note text,ADD COLUMN void_reviewed_at timestamptz;
   ALTER TABLE verification_records ADD COLUMN void_request_note text,ADD COLUMN void_requested_at timestamptz,ADD COLUMN void_review_note text,ADD COLUMN void_reviewed_at timestamptz;
   CREATE TABLE customer_messages(id bigserial,customer_id bigint,author_account_id bigint,author_role text,author_name_snapshot text,message_content text,created_at timestamptz DEFAULT now());
   CREATE TABLE verification_photos(verification_id bigint,photo_slot smallint,photo_kind text,thumbnail_object_ref text,original_object_ref text,original_bytes int,thumbnail_bytes int,image_width int,image_height int,created_at timestamptz,updated_at timestamptz);
   CREATE TABLE verification_photo_events(verification_id bigint,photo_slot smallint,event_type text,actor_account_id bigint);
   CREATE TABLE verification_ble_authorizations(id bigint,verification_id bigint,device_id text,authorization_status text);
   CREATE TABLE verification_customer_ratings(id bigint,verification_id bigint,rating_status text,store_environment_score int,teacher_service_score int,overall_experience_score int,submitted_at timestamptz,created_at timestamptz,updated_at timestamptz,token_version int);
   INSERT INTO recharge_records(id,recharge_code,recharge_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at)
    VALUES(100,'QA-R-OWN','NEW',1,1,1,20,'APPROVED',2,now()),(200,'QA-R-OTHER','NEW',2,2,1,90,'APPROVED',3,now());
   INSERT INTO verification_records(id,verification_code,verification_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at)
    VALUES(100,'QA-V-OWN','NORMAL',1,1,1,3,'APPROVED',2,now()),(200,'QA-V-OTHER','NORMAL',2,2,1,8,'APPROVED',3,now());
   INSERT INTO verification_ble_authorizations VALUES(100,100,'LA-000001','FINALIZED'),(200,200,'LA-000002','FINALIZED');
   INSERT INTO verification_photos VALUES(100,1,'FACE','pg://verification-photos/own-thumb.jpg','pg://verification-photos/own-original.jpg',12,12,100,100,now(),now()),(200,1,'FACE','pg://verification-photos/other-thumb.jpg','pg://verification-photos/other-original.jpg',12,12,100,100,now(),now());
  `);
  await db.query(`ALTER TABLE verification_photos ADD COLUMN face_subject_type text DEFAULT 'CUSTOMER',ADD COLUMN face_subject_teacher_id bigint;ALTER TABLE verification_customer_ratings ADD COLUMN store_id bigint,ADD COLUMN teacher_id bigint,ADD COLUMN token_hash text,ADD COLUMN customer_comment text;`);
  await db.query('GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role');
  async function portalSql(sql){const connection=await pool.connect();try{await connection.query('SET ROLE service_role');return await connection.query(sql);}finally{await connection.query('RESET ROLE');connection.release();}}
  let actorUid=uid,lastSqlError=null,intercept=null,signMode='',photoBytes=Buffer.from([255,216,255,224,1,2,3,4,5,6,7,8]);const privateRequests=[],visitedActions=new Set();const identities=new AsyncLocalStorage();
  const exports={},sandbox={exports,module:{exports},URL,Buffer,console,capture:error=>{if(!lastSqlError)lastSqlError=error.stack;},process:{env:{CLOUDBASE_ENV_ID:'fixture-only',CLOUDBASE_APIKEY:'synthetic-not-a-production-key'}},require(id){
   if(id==='@cloudbase/node-sdk')return{init:()=>({auth:()=>({getUserInfo:()=>({uid:identities.getStore()?.uid||actorUid})})})};
   if(id==='@cloudbase/manager-node')return{init:()=>({database:{async executePGSql({Sql}){try{const r=await portalSql(Sql);if(intercept&&Sql.includes('SELECT s.id,s.store_code,s.store_name')){const hook=intercept;intercept=null;await hook();}return{Columns:r.fields.map(f=>f.name),Rows:r.rows.map(row=>r.fields.map(f=>row[f.name]))};}catch(error){lastSqlError=error.message+'\n'+Sql;throw error;}}},storage:{async signObject({bucketId,objectName}){if(signMode==='external')return'https://example.invalid/private.jpg?token=fixture';if(signMode==='relative')return`/v1/storages/object/sign/${bucketId}/${objectName}?token=fixture`;return`https://fixture-only.api.tcloudbasegateway.com/v1/storages/object/sign/${bucketId}/${objectName}?token=fixture`;}}})};
   if(id==='node:https')return{get(url,options,callback){privateRequests.push(url);const request=new EventEmitter();request.destroy=e=>request.emit('error',e);queueMicrotask(()=>{const response=new EventEmitter();response.statusCode=200;response.headers={};response.resume=()=>{};response.destroy=e=>response.emit('error',e);callback(response);response.emit('data',photoBytes);response.emit('end');});return request;}};
   if(id==='./read-model')return require('../cloudfunctions/distributorPortal/read-model');
   return require(id);
  }};
  vm.runInNewContext(read('cloudfunctions/distributorPortal/index.js').replace('}catch(error){return{ok:false','}catch(error){capture(error);return{ok:false'),sandbox);
  const portal=async(action,event={})=>{visitedActions.add(action);lastSqlError=null;const result=await exports.main({action,...event});if(result.code==='READ_FAILED')throw Error(lastSqlError||JSON.stringify(result));return result;};
  eq((await portal('listStores')).stores.map(s=>String(s.id)),['1']);
  await db.query(`INSERT INTO staff_accounts(id,auth_uid,role_code,staff_name,phone,account_status)
   SELECT 8000+i,'qa-sub-'||i,'store','合成子账号'||i,'1390000'||lpad(i::text,4,'0'),CASE WHEN i=12 THEN 'ARCHIVED' ELSE 'ACTIVE' END FROM generate_series(1,12) i;
   INSERT INTO store_subaccounts(store_id,staff_account_id) SELECT 1,8000+i FROM generate_series(1,12) i;`);
  const roster=await portal('getStoreSubaccountRoster',{storeId:'1',activePage:2});
  eq(roster.readOnly,true);eq(roster.groups[0].total,11);eq(roster.groups[0].page,2);
  eq(roster.groups[0].rows.length,1);eq(roster.groups[0].rows[0].phone,'尾号 0011');
  eq(roster.groups[1].total,1);eq(roster.groups[1].rows[0].name,'合成子账号12');
  eq(JSON.stringify(roster).includes('1390000'),false);
  eq((await portal('getStoreSubaccountRoster',{storeId:'2'})).code,'FORBIDDEN');
  eq((await portal('getStoreSubaccountRoster',{storeId:'1',archivedPage:0})).code,'BAD_REQUEST');
  eq((await portal('getStoreSubaccountRoster',{})).code,'BAD_REQUEST');
  for(const action of ['createStoreSubaccount','setStoreSubaccountStatus','recoverStoreSubaccountOperation','saveStoreSubaccountProfile'])eq((await portal(action,{storeId:'1'})).code,'FORBIDDEN');
  await db.query('DELETE FROM store_subaccounts;DELETE FROM staff_accounts WHERE id BETWEEN 8001 AND 8012');
  eq((await portal('getStoreSubaccountRoster',{storeId:'1'})).groups[0].total,0);
  eq((await portal('getStoreDashboard',{storeId:1})).store.store_name,'合成门店一');
  eq((await portal('getStoreDashboard',{storeId:2})).code,'FORBIDDEN');
  eq((await portal('getCustomerPhotoUrl',{customerCode:'QA-C-1'})).code,'CUSTOMER_PHOTO_MISSING');
  eq((await portal('getCustomerPhotoUrl',{customerCode:'QA-C-2'})).code,'FORBIDDEN');

  for(const action of ['prepareVerification','finalizeVerification','saveCustomerNotes','reviewOrder','setStaffStatus','provisionStaff','resetPassword','issueForReceipt'])eq((await portal(action)).code,'FORBIDDEN');
  eq((await portal('listStores',{distributorId:second.staffId})).code,'FORBIDDEN');
  eq((await portal('queryStoreBusinessRecords',{recordType:'VERIFICATION',exportAll:true})).records.map(r=>r.recordCode),['QA-V-OWN']);
  eq((await portal('queryStoreBusinessRecords',{recordType:'RECHARGE',exportAll:true})).records.map(r=>r.recordCode),['QA-R-OWN']);
  // The second project must find the full assigned order, never a sibling or an unassigned store.
  await db.query(`UPDATE recharge_records SET order_units=25,order_summary='甲 × 20次、乙 × 5次',
    order_items='[{"productId":"1","unitCount":20},{"productId":"2","unitCount":5}]' WHERE id=100;
    INSERT INTO recharge_records(id,recharge_code,recharge_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at,parent_recharge_id)
    VALUES(101,'RI100-2','NEW',1,1,2,5,'APPROVED',2,now(),100);
    UPDATE recharge_records SET product_id=2 WHERE id=200;`);
  const grouped=await portal('queryStoreBusinessRecords',{recordType:'RECHARGE',productId:'2',exportAll:true});
  eq(grouped.records.map(r=>[r.recordCode,r.unitCount]),[['QA-R-OWN',25]]);
  const groupDetail=recordId=>portal('listReviewOrders',{recordType:'RECHARGE',recordId,detailRead:true});
  eq((await groupDetail(100)).orders[0].order_items.length,2);
  eq((await groupDetail(101)).orders,[]);
  eq((await groupDetail(200)).orders,[]);
  await db.query(`DELETE FROM recharge_records WHERE id=101;
    UPDATE recharge_records SET order_units=NULL,order_summary=NULL,order_items=NULL WHERE id=100;
    UPDATE recharge_records SET product_id=1 WHERE id=200;`);
  eq((await portal('listReviewOrders',{recordType:'VERIFICATION',recordId:200,detailRead:true})).orders,[]);
  eq((await portal('listReviewOrders',{recordType:'VERIFICATION',recordId:100,detailRead:true})).orders.length,1);
  eq((await portal('listReviewOrders',{recordType:'RECHARGE',paged:true,limit:10,pageNumber:1})).stores.map(s=>String(s.store_id)),['1']);
  eq((await portal('getVerificationMachineInfo',{recordId:100,recordCode:'QA-V-OWN'})).machineNumber,'LA-000001');
  eq((await portal('getVerificationMachineInfo',{recordId:200,recordCode:'QA-V-OTHER'})).code,'FORBIDDEN');
  eq((await portal('getVerificationPhotos',{recordId:200})).code,'FORBIDDEN');
  eq((await portal('getVerificationPhotos',{recordId:100})).canEdit,false);
  eq((await portal('getVerificationPhotoOriginalUrl',{recordId:100,slot:1})).slot,1);
  eq((await db.query('SELECT count(*)::int n FROM verification_photo_events')).rows[0].n,1);
  eq((await portal('getVerificationPhotoThumbnailData',{recordId:100,slot:1})).imageBase64.startsWith('data:image/jpeg;base64,'),true);
  photoBytes=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);eq((await portal('getVerificationPhotoExportData',{recordId:100,slot:1})).imageBase64.startsWith('data:image/png;base64,'),true);
  eq(privateRequests.every(url=>url.startsWith('https://fixture-only.api.tcloudbasegateway.com/')),true);
  signMode='external';eq((await portal('getVerificationPhotoOriginalUrl',{recordId:100,slot:1})).code,'PHOTO_UNAVAILABLE');
  signMode='relative';eq((await portal('getVerificationPhotoOriginalUrl',{recordId:100,slot:1})).originalUrl.startsWith('https://fixture-only.api.tcloudbasegateway.com/'),true);signMode='';
  await db.query(`UPDATE verification_records SET face_subject_type='TEACHER',face_subject_teacher_id=1 WHERE id=100;UPDATE verification_photos SET face_subject_type='TEACHER',face_subject_teacher_id=1 WHERE verification_id=100;`);
  const teacherEvidence=await portal('getVerificationPhotos',{recordId:100});eq(teacherEvidence.faceSubject.teacherName,'合成老师1');eq(teacherEvidence.photos[0].faceSubjectType,'TEACHER');eq(teacherEvidence.canEdit,false);
  await db.query(`INSERT INTO verification_customer_ratings(id,verification_id,store_id,teacher_id,rating_status,submitted_at,created_at,updated_at,store_environment_score,teacher_service_score,overall_experience_score,customer_comment) VALUES(1,100,1,1,'SUBMITTED',now(),now(),now(),4,5,3,'合成评价');`);
  const rating=await portal('getForStaff',{recordId:100});eq(rating.data.exists,true);eq(rating.data.canIssue,false);eq(rating.data.customerComment,'合成评价');eq((await portal('getForStaff',{recordId:200})).code,'FORBIDDEN');

  eq((await portal('getHqDashboard',{mode:'overview',allTime:true})).totals.verification,3);
  eq((await portal('getHqDashboard',{mode:'product-summary',allTime:true,pageNumber:1,pageSize:10})).productSummary.rows.reduce((n,r)=>n+r.verification,0),3);
  eq((await portal('getHqDashboard',{mode:'ranking',dimension:'store',allTime:true,pageNumber:1,pageSize:10})).ranking.rows.map(r=>r.entityName),['合成门店一']);
  const docs=await portal('getCustomerProfile',{customerCode:'QA-C-1'});
  eq([docs.customer.notes,docs.customer.carePlan,docs.customer.operationSteps],['备注丙','计划甲','流程乙']);
  eq(docs.permissions.canEditNotes,false);eq(docs.permissions.canSendMessages,false);
  eq((await portal('updateCustomerDocument',{customerCode:'QA-C-1',field:'carePlan',value:'x',expected:'计划甲'})).code,'FORBIDDEN');
  eq((await portal('getCustomerProfile',{customerCode:'QA-C-1'})).permissions.canUpdatePhoto,false);
  eq((await portal('getCustomerProfile',{customerCode:'QA-C-2'})).code,'CUSTOMER_NOT_FOUND');
  for(const action of ['queryInactiveVerificationCustomers','queryLowBalanceCustomers','getStoreBusinessAnalytics','listCustomerMessages','listRetailProductPurchaseReviews','getRatingAnalysisOptions','queryRatingAnalysis']){
   const result=await portal(action,{storeId:1,customerCode:'QA-C-1',minimumDays:30,remainingBelow:10,allTime:true});assert.equal(result.ok,true,action+': '+JSON.stringify(result));checks++;
  }
  actorUid='qa-hq';eq((await portal('getHqDashboard',{mode:'overview',allTime:true,distributorId:first.staffId})).totals.verification,3);
  eq((await portal('getHqDashboard',{mode:'overview',allTime:true,distributorId:second.staffId})).totals.verification,8);
  actorUid='qa-store';eq((await portal('listStores')).code,'FORBIDDEN');actorUid=uid;
  // Match independently selected approved facts, including Shanghai midnight boundaries.
  await db.query(`UPDATE recharge_records SET submitted_at='2026-12-10T16:00:00Z' WHERE id=100;
   UPDATE verification_records SET submitted_at='2026-12-10T16:00:00Z' WHERE id=100;
   INSERT INTO recharge_records(id,recharge_code,recharge_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at) VALUES
    (101,'QA-REFUND-OWN','REFUND',1,1,1,5,'APPROVED',2,'2026-12-11T00:00:00Z'),
    (102,'QA-RECHARGE-PENDING','NEW',1,1,1,900,'PENDING',2,'2026-12-11T00:00:00Z'),
    (103,'QA-RECHARGE-REJECTED','NEW',1,1,1,700,'REJECTED',2,'2026-12-11T00:00:00Z'),
    (104,'QA-RECHARGE-VOIDED','NEW',1,1,1,600,'VOIDED',2,'2026-12-11T00:00:00Z'),
    (201,'QA-FOREIGN-SAME-CUSTOMER','REFUND',2,1,1,10,'APPROVED',3,'2026-12-11T00:00:00Z');
   INSERT INTO verification_records(id,verification_code,verification_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at) VALUES
    (101,'QA-PREVIOUS-SHANGHAI-DAY','NORMAL',1,1,1,2,'APPROVED',2,'2026-12-10T15:59:59Z'),
    (102,'QA-SUPPLEMENT-OWN','SUPPLEMENT',1,1,1,2,'APPROVED',2,'2026-12-10T16:00:00Z'),
    (103,'QA-EXPERIENCE-OWN','EXPERIENCE',1,1,1,4,'APPROVED',2,'2026-12-11T15:59:59Z'),
    (104,'QA-NORMAL-PENDING','NORMAL',1,1,1,6,'PENDING',2,'2026-12-11T00:00:00Z'),
    (105,'QA-SUPPLEMENT-REJECTED','SUPPLEMENT',1,1,1,7,'REJECTED',2,'2026-12-11T00:00:00Z'),
    (106,'QA-NORMAL-VOIDED','NORMAL',1,1,1,8,'VOIDED',2,'2026-12-11T00:00:00Z'),
    (107,'QA-VOID-REQUEST-PENDING','NORMAL',1,1,1,1,'APPROVED',2,'2026-12-11T16:00:00Z'),
    (201,'QA-FOREIGN-SAME-CUSTOMER','NORMAL',2,1,1,11,'APPROVED',3,'2026-12-11T00:00:00Z');
   UPDATE verification_records SET void_request_status='PENDING' WHERE id=107;`);
  const counts=r=>[r.recharge,r.verification,r.experience,r.refund];
  eq(counts((await portal('getHqDashboard',{allTime:true})).totals),[20,8,4,5]);
  eq(counts((await portal('getHqDashboard',{startDate:'2026-12-11',endDate:'2026-12-11'})).totals),[20,5,4,5]);
  eq(counts((await portal('getHqDashboard',{startDate:'2026-12-10',endDate:'2026-12-10'})).totals),[0,2,0,0]);
  const rows=(await portal('getHqDashboard',{mode:'product-summary',allTime:true})).productSummary.rows;
  eq(['recharge','verification','experience','refund'].map(k=>rows.reduce((n,r)=>n+r[k],0)),[20,8,4,5]);
  const clientDashboard=require('../miniprogram-app/miniprogram/services/home-dashboard');
  const completeSummary=await clientDashboard.readAllProjectSummaryPages(pageNumber=>portal('getHqDashboard',{mode:'product-summary',allTime:true,pageNumber,pageSize:1}));
  eq(completeSummary.productSummary.rows.length,3);

  for(const dimension of ['store','teacher']){
   const ranking=await portal('getHqDashboard',{mode:'ranking',dimension,rankingMetric:'verification',allTime:true});
   eq(ranking.ok,true);if(dimension!=='teacher')eq(ranking.ranking.rows.reduce((n,r)=>n+r.verification,0),8);
  }
  await db.query(`INSERT INTO customer_product_balances(customer_id,product_id,total_recharge_count,total_verification_count,remaining_count,updated_at) VALUES(1,1,105,19,86,now());`);
  const ownProfile=await portal('getCustomerProfile',{customerCode:'QA-C-1'});
  eq([ownProfile.customer.totalRechargeCount,ownProfile.customer.totalVerificationCount,ownProfile.customer.totalExperienceCount,ownProfile.customer.totalRefundCount],[20,8,4,5]);
  eq([ownProfile.balances[0].totalRechargeCount,ownProfile.balances[0].totalRefundCount,ownProfile.balances[0].totalVerificationCount,ownProfile.balances[0].remainingCount],[20,5,8,86]);
  const ownCustomer=(await portal('queryStoreCustomers',{exportAll:true})).customers[0];
  eq([ownCustomer.totalRechargeCount,ownCustomer.totalVerificationCount],[20,8]);
  const analysis=await portal('getStoreBusinessAnalytics',{storeId:1,allTime:true});eq(counts(analysis.totals),[20,8,4,5]);
  const normalExport=await portal('queryStoreBusinessRecords',{recordType:'VERIFICATION',verificationType:'NORMAL',statusCategory:'APPROVED',exportAll:true});
  eq(normalExport.records.reduce((n,r)=>n+r.unitCount,0),8);
  eq(normalExport.records.some(r=>r.recordCode==='QA-FOREIGN-SAME-CUSTOMER'||r.originalType==='EXPERIENCE'),false);
  const refundExport=await portal('queryStoreBusinessRecords',{recordType:'RECHARGE',rechargeType:'REFUND',statusCategory:'APPROVED',exportAll:true});
  eq(refundExport.records.reduce((n,r)=>n+r.unitCount,0),5);
  await db.query(`INSERT INTO retail_products VALUES(1,'QA-RETAIL','示例产品','ACTIVE');
    INSERT INTO retail_product_purchase_records(id,customer_id,teacher_id,store_id,retail_product_id,unit_count,record_status,purchase_code,product_name_snapshot,product_code_snapshot,submitted_at,submitted_by_account_id) VALUES
     (100,1,1,1,1,2,'APPROVED','QA-PURCHASE-OWN','示例产品','QA-RETAIL',now(),2),
     (101,1,1,1,1,9,'PENDING','QA-PURCHASE-PENDING','示例产品','QA-RETAIL',now(),2),
     (200,2,2,2,1,7,'APPROVED','QA-PURCHASE-OTHER','示例产品','QA-RETAIL',now(),3);
    INSERT INTO recharge_product_gifts VALUES(100,100,1,'示例产品','QA-RETAIL',3,1,1,1,1),(200,200,1,'示例产品','QA-RETAIL',8,1,2,2,2);`);
  const retail=await portal('queryStoreRetailProductRecords',{storeId:1,status:'APPROVED',exportAll:true});eq(retail.ok,true);
  eq(retail.orders.some(r=>r.record_code==='QA-PURCHASE-OTHER'),false);
  const retailSummary=(await portal('getCustomerProfile',{customerCode:'QA-C-1'})).retailProductSummary[0];eq([retailSummary.purchasedCount,retailSummary.giftedCount],[2,3]);
  eq(retail.orders.reduce((n,r)=>n+Number(r.unit_count),0),5);
  eq((await portal('listProducts')).products.length,3);eq((await portal('listRetailProducts')).products.length,1);
  eq((await portal('getProductReceiptTemplate',{productRef:'1'})).template.productName,'合成项目一');
  eq((await portal('getProductReceiptLogoData',{productRef:'1'})).code,'PRODUCT_LOGO_INVALID');
  const ratings=await portal('queryRatingAnalysis',{exportAll:true});eq(ratings.data.summary.total,4);eq(ratings.data.summary.rated,1);
  const low=await portal('queryLowBalanceCustomers',{storeId:1,remainingBelow:100,balanceCategory:'BOTH',exportAll:true});
  assert.equal(low.ok,true,JSON.stringify(low));eq([low.exportBalances[0].purchasedCount,low.exportBalances[0].consumedCount,low.exportBalances[0].remainingCount],[20,8,86]);
  // Untrusted filters and target IDs cannot widen the server-side scope.
  eq((await portal('queryStoreCustomers',{mode:'manual',storeId:1,name:"' OR TRUE --",exportAll:true})).customers,[]);
  eq((await portal('getHqDashboard',{startDate:'2026-02-30',endDate:'2026-03-01'})).ok,false);
  eq((await portal('getHqDashboard',{mode:'ranking',pageNumber:1e99})).ok,false);
  eq((await portal('getVerificationPhotos',{recordId:"100 OR 1=1"})).ok,false);
  eq((await portal('getVerificationPhotoOriginalUrl',{recordId:100,slot:5})).code,'PHOTO_NOT_FOUND');
  for(const table of ['distributor_profiles','distributor_operations','distributor_store_assignments'])for(const role of ['anon','authenticated']){
   eq((await db.query(`SELECT has_table_privilege('${role}','public.${table}','SELECT,INSERT,UPDATE,DELETE') AS allowed`)).rows[0].allowed,false);
  }
  for(const signature of ['distributor_can_read_store_v109(text,bigint)','distributor_snapshot_v109(bigint)','distributor_operation_v109(text,text,text,text,bigint,text,jsonb,jsonb)','distributor_log_photo_read_v109(text,bigint,smallint)'])for(const role of ['anon','authenticated'])eq((await db.query(`SELECT has_function_privilege('${role}','public.${signature}','EXECUTE') AS allowed`)).rows[0].allowed,false);
  const writesBeforeReplay=authWrites;
  await assert.rejects(call('createDistributorAccount',{clientRequestId:'dealer_fixture_one',name:'不能覆盖原账号',contactName:'不变',phone:'13900009999',initialPassword:'Aa1!fixture'}),/原提交不一致/);checks++;
  eq(authWrites,writesBeforeReplay);
  // Adjacent bigint IDs above JS safe-integer range must never share evidence.
  const bigOwn='9007199254740993',bigOther='9007199254740992';
  await db.query(`INSERT INTO verification_records(id,verification_code,verification_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at) VALUES
   (${bigOwn},'QA-BIG-OWN','NORMAL',1,1,1,1,'APPROVED',2,now()),(${bigOther},'QA-BIG-OTHER','NORMAL',2,2,1,1,'APPROVED',3,now());
   INSERT INTO verification_photos(verification_id,photo_slot,photo_kind,thumbnail_object_ref,original_object_ref,original_bytes,thumbnail_bytes,image_width,image_height,created_at,updated_at) VALUES
   (${bigOwn},1,'FACE','pg://verification-photos/own-big-thumb.jpg','pg://verification-photos/own-big-original.jpg',12,12,100,100,now(),now()),
   (${bigOther},1,'FACE','pg://verification-photos/other-big-thumb.jpg','pg://verification-photos/other-big-original.jpg',12,12,100,100,now(),now());`);
  eq((await portal('getVerificationPhotos',{recordId:bigOwn})).photos[0].thumbnailUrl.includes('own-big-thumb'),true);
  eq((await portal('getVerificationPhotos',{recordId:bigOther})).code,'FORBIDDEN');
  const mixed=await Promise.all(Array.from({length:32},(_,i)=>identities.run({uid:i%2?second.profile.authUid:uid},()=>portal('listStores'))));
  mixed.forEach((r,i)=>eq(r.stores.map(s=>String(s.id)),[i%2?'2':'1']));
  const beforeRevoke=await call('getDistributorAccount',{staffId:first.staffId});
  intercept=()=>call('saveDistributorStores',{clientRequestId:'midflight_scope_change',staffId:first.staffId,revision:beforeRevoke.revision,storeIds:[]});
  eq((await portal('listStores')).code,'SCOPE_CHANGED');
  eq((await portal('getStoreSubaccountRoster',{storeId:1})).code,'FORBIDDEN');
  const revoked=await call('getDistributorAccount',{staffId:first.staffId});
  eq((await call('saveDistributorStores',{clientRequestId:'restore_after_midflight',staffId:first.staffId,revision:revoked.revision,storeIds:['1']})).completed,true);
  // Detect scope expansion followed by restoration during one request (ABA).
  intercept=async()=>{
   let profile=await call('getDistributorAccount',{staffId:first.staffId});
   await call('saveDistributorStores',{clientRequestId:'scope_expand_fixture',staffId:first.staffId,revision:profile.revision,storeIds:['1','3']});
   profile=await call('getDistributorAccount',{staffId:first.staffId});
   await call('saveDistributorStores',{clientRequestId:'scope_restore_fixture',staffId:first.staffId,revision:profile.revision,storeIds:['1']});
  };
  eq((await portal('listStores')).code,'SCOPE_CHANGED');
  const beforePhone=await call('getDistributorAccount',{staffId:first.staffId});
  const changed=await call('saveDistributorProfile',{clientRequestId:'phone_fixture_change',staffId:first.staffId,revision:beforePhone.revision,
   name:beforePhone.profile.name,contactName:beforePhone.profile.contactName,phone:'13900009003',confirmPhoneChange:true});
  eq(changed.completed,true);eq(changed.profile.authUid,uid);eq(changed.profile.storeIds,['1']);
  eq(users.get(uid).Phone,'13900009003');eq(users.get(uid).Name,'staff_13900009003');
  eq([...users.values()].some(u=>u.Phone==='13900009001'||u.Name==='staff_13900009001'),false);
  eq((await db.query("SELECT count(*)::int n FROM staff_accounts WHERE phone='13900009001'")).rows[0].n,0);
  await db.query("SELECT setval('public.distributor_account_code_seq',999)");
  eq((await call('createDistributorAccount',{clientRequestId:'phone_fixture_reuse',name:'复用旧号示例',contactName:'负责人丙',phone:'13900009001',initialPassword:'Aa1!fixture'})).completed,true);
  eq((await db.query("SELECT staff_code FROM staff_accounts WHERE phone='13900009001'")).rows[0].staff_code,'DLR1000');
  current=await call("getDistributorAccount",{staffId:first.staffId});
  eq((await call("saveDistributorStores",{clientRequestId:"unassign_fixture_one",staffId:first.staffId,revision:current.revision,storeIds:[]})).completed,true);
  eq((await model.queryStoreCustomers({exportAll:true})).customers,[]);
  await assert.rejects(model.getStoreDashboard({storeId:1}),/不在当前经销商名下/);checks++;
  eq((await portal('getHqDashboard',{mode:'product-summary',allTime:true})).productSummary.rows,[]);
  for(const [action,options,key] of [['queryStoreCustomers',{},'customers'],['queryStoreBusinessRecords',{recordType:'RECHARGE'},'records'],['queryStoreBusinessRecords',{recordType:'VERIFICATION'},'records'],['queryStoreRetailProductRecords',{},'orders']]){
   eq((await portal(action,{...options,exportAll:true}))[key],[]);
   const outside=await portal(action,{...options,storeId:2});
   if(key==='orders'){eq(outside.orders,[]);eq(outside.total,0);}
   else eq(outside.code,'FORBIDDEN');
  }
  // A two-store brand sees the union, and the empty third store remains out of scope.
  async function assignSecond(storeIds,clientRequestId){
   const profile=await call('getDistributorAccount',{staffId:second.staffId});
   eq((await call('saveDistributorStores',{staffId:second.staffId,revision:profile.revision,storeIds,clientRequestId})).completed,true);
  }
  await assignSecond(['1','2'],'two_stores_fixture');
  actorUid=second.profile.authUid;
  eq((await portal('listStores')).stores.map(r=>String(r.id)).sort(),['1','2']);
  eq((await portal('queryStoreCustomers',{exportAll:true})).customers.map(r=>String(r.storeId)).filter((v,i,a)=>a.indexOf(v)===i).sort(),['1','2']);
  for(const recordType of ['RECHARGE','VERIFICATION']){
   const records=(await portal('queryStoreBusinessRecords',{recordType,exportAll:true})).records;
   eq([...new Set(records.map(r=>String(r.storeId)))].sort(),['1','2']);
   eq((await portal('queryStoreBusinessRecords',{recordType,storeId:3})).code,'FORBIDDEN');
  }
  const bothProducts=await portal('queryStoreRetailProductRecords',{status:'APPROVED',exportAll:true});
  for(const code of ['QA-PURCHASE-OWN','QA-PURCHASE-OTHER'])eq(bothProducts.orders.some(r=>r.record_code===code),true);
  if(process.env.BRAND_BUSINESS_FIXTURE==='1') {
   return await require('./helpers/brand-business-fixture.cjs')({db,pool,portal,read,brandId:second.staffId,
    otherBrandId:first.staffId,assignSecond,withActor:(uid,fn)=>identities.run({uid},fn)});
  }
  await assignSecond(['2'],'restore_one_fixture');
  actorUid=uid;
  eq(authWrites,4);
  // Pending archival revokes reads even while external Auth acknowledgement is uncertain.
  current=await call('getDistributorAccount',{staffId:second.staffId});const archiveWrites=authWrites;
  const archiveFields={staffId:second.staffId,revision:current.revision,status:'ARCHIVED'};
  await assert.rejects(call('setDistributorStatus',{...archiveFields,clientRequestId:'dealer_legacy_archive'}),/更新小程序/);checks++;
  await db.query("INSERT INTO store_subaccount_profile_changes(store_id,actor_id,state) VALUES(2,3,'APPLYING')");
  await assert.rejects(call('setDistributorStatus',{...archiveFields,clientRequestId:'archiveTree_busy'}),/未完成/);checks++;
  await db.query("DELETE FROM store_subaccount_profile_changes");eq(authWrites,archiveWrites);
  authMode='before';const archive=await call('setDistributorStatus',{staffId:second.staffId,revision:current.revision,status:'ARCHIVED',clientRequestId:'archiveTree_uncertain_fixture'});authMode='';
  await assert.rejects(db.query("INSERT INTO store_subaccount_operations(store_id,state) VALUES(2,'PREPARED')"),/正在封存/);checks++;
  eq(archive.pendingResult,true);actorUid=second.profile.authUid;eq((await portal('listStores')).code,'FORBIDDEN');
  eq((await call('recoverDistributorOperation',{clientRequestId:'archiveTree_uncertain_fixture'})).pendingResult,true);eq(authWrites,archiveWrites+1);
  users.get(second.profile.authUid).UserStatus='BLOCKED';eq((await call('recoverDistributorOperation',{clientRequestId:'archiveTree_uncertain_fixture'})).completed,true);eq(authWrites,archiveWrites+1);
  await assert.rejects(db.query("UPDATE stores SET store_status='ACTIVE' WHERE id=2"),/品牌商/);checks++;
  eq((await db.query("SELECT s.store_status,a.account_status FROM stores s JOIN staff_accounts a ON a.id=s.store_account_id WHERE s.id IN (1,2) ORDER BY s.id")).rows,[{store_status:'ACTIVE',account_status:'ACTIVE'},{store_status:'ARCHIVED',account_status:'ARCHIVED'}]);
  eq((await portal('getVerificationPhotos',{recordId:200})).code,'FORBIDDEN');
  actorUid='qa-hq';eq((await portal('listStores',{distributorId:second.staffId})).stores.map(r=>String(r.id)),['2']);
  for (const action of ['saveDistributorProfile','resetDistributorPassword','saveDistributorStores']) {
    await assert.rejects(call(action,{staffId:second.staffId,clientRequestId:'test_archived_'+action}),/非活跃状态，无法修改/);checks++;
  }
  eq(authWrites,archiveWrites+1);
  current=await call('getDistributorAccount',{staffId:second.staffId});eq((await call('setDistributorStatus',{staffId:second.staffId,revision:current.revision,status:'ACTIVE',clientRequestId:'activate_fixture'})).completed,true);
  actorUid=second.profile.authUid;eq((await portal('listStores')).stores.map(r=>String(r.id)),['2']);
  eq(authWrites,archiveWrites+2);
  eq((await db.query("SELECT store_status FROM stores WHERE id=2")).rows[0].store_status,'ARCHIVED');
  await db.query("UPDATE stores SET store_status='ACTIVE' WHERE id=2;UPDATE staff_accounts SET account_status='ACTIVE' WHERE id=3");
  await db.query(`INSERT INTO customers(id,customer_code,customer_name,birth_date,created_store_id,created_by_account_id)
    SELECT 1000+n,'QA-LARGE-'||n,'大数据示例'||n,'2000-01-01',2,3 FROM generate_series(1,1001)n;
   INSERT INTO verification_records(id,verification_code,verification_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at)
    SELECT 1000+n,'QA-LARGE-V-'||n,'NORMAL',2,2,1,1,'APPROVED',3,'2026-12-11T00:00:00Z' FROM generate_series(1,10000)n;`);
  eq((await portal('queryStoreCustomers',{exportAll:true})).code,'EXPORT_LIMIT_EXCEEDED');
  eq((await portal('queryStoreBusinessRecords',{recordType:'VERIFICATION',statusCategory:'APPROVED',exportAll:true})).code,'EXPORT_LIMIT_EXCEEDED');
  const largeReadStart=Date.now();const largeReads=await Promise.all(Array.from({length:8},()=>identities.run({uid:second.profile.authUid},()=>portal('getHqDashboard',{allTime:true}))));
  largeReads.forEach(result=>eq(result.totals.verification,10020));
  const largeReadElapsedMs=Date.now()-largeReadStart;
  for(const action of exports.ACTIONS){assert.ok(visitedActions.has(action),'API route not exercised: '+action);checks++;}
  console.log(JSON.stringify({checks,legacyRegistry,largeReadRows:10000,parallelLargeReads:8,largeReadElapsedMs,productionWrites:0,scope:"assigned stores only, empty never global"}));
 }finally{if(pool)await pool.end();if(db)await db.end();await admin.query(`DROP DATABASE ${name}`);await admin.end();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
