'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
async function main(){const {PGlite}=require(path.resolve(process.argv[2]));const db=new PGlite();let checks=0,authWrites=0,mode='';const r=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');try{
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
 CREATE TABLE staff_accounts(id bigserial primary key,auth_uid text unique,phone char(11) unique,staff_name text,role_code text,account_status text,updated_at timestamptz default now(),password_initialized_at timestamptz,password_change_required boolean default false);
 CREATE TABLE stores(id bigint primary key,store_code text,store_account_id bigint unique references staff_accounts(id),store_name text,province text,city text,district text,address_detail text,store_status text,updated_at timestamptz default now());
 CREATE TABLE store_contacts(id bigint primary key,store_id bigint references stores(id),contact_name text,contact_phone char(11),contact_status text,is_primary boolean,updated_at timestamptz default now());
 CREATE TABLE credential_events(id bigserial primary key,target_staff_account_id bigint references staff_accounts(id),actor_staff_account_id bigint references staff_accounts(id),event_type text CONSTRAINT credential_events_event_type_check CHECK(event_type IN ('ACCOUNT_CREATED','HQ_PASSWORD_RESET','SELF_PASSWORD_CHANGED')));
 INSERT INTO staff_accounts(auth_uid,phone,staff_name,role_code,account_status) VALUES('hq-fixture','13900000001','总部示例','hq','ACTIVE'),('main-fixture','13900000002','主账号','store','ACTIVE'),('other-main','13900000003','其他店主','store','ACTIVE'),('teacher-fixture','13900000004','老师示例','teacher','ACTIVE');
 INSERT INTO stores VALUES(10,'S10',2,'示例店','广东省','广州市','天河区','示例地址','ACTIVE'),(20,'S20',3,'其他店','江西省','南昌市','东湖区','其他地址','ACTIVE');
 INSERT INTO store_contacts VALUES(1,10,'主账号','13900000002','ACTIVE',true),(2,20,'其他店主','13900000003','ACTIVE',true);
 CREATE TABLE fixture_business(store_id bigint,account_id bigint,balance int,units int);INSERT INTO fixture_business VALUES(10,2,500,40),(20,3,800,30);`);
 await db.exec(`ALTER TABLE staff_accounts ADD COLUMN password_changed_at timestamptz;
 CREATE TABLE teachers(id bigint PRIMARY KEY,staff_account_id bigint,teacher_status text,teacher_name text,teacher_code text,updated_at timestamptz default now());INSERT INTO teachers VALUES(40,4,'ACTIVE','老师示例','T40',now());CREATE TABLE fixture_teacher_face(teacher_id bigint,photo text,face_id text);INSERT INTO fixture_teacher_face VALUES(40,'private-original-photo','same-face');
 CREATE TABLE recharge_records(id bigserial PRIMARY KEY,store_id bigint,submitted_by_account_id bigint,teacher_id bigint);
 CREATE TABLE verification_records(id bigserial PRIMARY KEY,store_id bigint,submitted_by_account_id bigint,teacher_id bigint,verification_type text);
 CREATE TABLE staff_store_assignments(staff_account_id bigint,store_id bigint,assignment_status text);
 CREATE FUNCTION current_staff_account_id() RETURNS bigint LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.staff',true),'')::bigint $$;
 CREATE FUNCTION current_staff_role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT role_code FROM staff_accounts WHERE id=current_staff_account_id() AND account_status='ACTIVE' $$;
 CREATE FUNCTION has_store_scope(target_store_id bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$ SELECT CASE WHEN public.current_staff_role() = 'hq' THEN TRUE WHEN public.current_staff_role() = 'store' THEN EXISTS (SELECT 1 FROM public.staff_store_assignments a WHERE a.staff_account_id = public.current_staff_account_id() AND a.store_id = target_store_id AND a.assignment_status = 'ACTIVE') ELSE FALSE END $$;`);
 for(const [file,name] of [['065_store_optional_business_teacher.sql','enforce_business_teacher_matrix_v65'],['079_supplement_verification_review.sql','enforce_verification_teacher_matrix_v79']]){
  const source=r('database/migrations/'+file),start=source.indexOf('CREATE OR REPLACE FUNCTION public.'+name+'()'),end=source.indexOf('$$;',source.indexOf('AS $$',start))+3;assert.ok(start>=0&&end>start);await db.exec(source.slice(start,end));
 }
 await db.exec(`CREATE TRIGGER fixture_recharge_scope BEFORE INSERT ON recharge_records FOR EACH ROW EXECUTE FUNCTION enforce_business_teacher_matrix_v65();CREATE TRIGGER fixture_verification_scope BEFORE INSERT ON verification_records FOR EACH ROW EXECUTE FUNCTION enforce_verification_teacher_matrix_v79();`);
 await db.exec(r('database/migrations/101_store_profile_edit.sql'));assert.equal(r('database/migrations/102_store_subaccounts.sql'),r('database/cloudbase-console/102-01-store-subaccounts.sql'));await db.exec(r('database/migrations/102_store_subaccounts.sql'));checks++;assert.equal(r('database/migrations/103_teacher_profile_edit.sql'),r('database/cloudbase-console/103-01-teacher-profile-edit.sql'));await db.exec(r('database/migrations/103_teacher_profile_edit.sql'));checks++;assert.equal(r('database/migrations/104_store_subaccount_profile_edit.sql'),r('database/cloudbase-console/104-01-store-subaccount-profile-edit.sql'));await db.exec(r('database/migrations/104_store_subaccount_profile_edit.sql'));checks++;
 const archiveSql=r('database/migrations/111_store_archive_subaccounts.sql');
 assert.equal(archiveSql,r('database/cloudbase-console/111-01-store-archive-subaccounts.sql'));
 await db.exec(archiveSql);
 // Current assignment helper and the exact child operation tables, no live identities.
 await db.exec(`CREATE TABLE distributor_store_assignments(distributor_id bigint,store_id bigint UNIQUE);
 CREATE TABLE distributor_operations(target_staff_id bigint,kind text,fields jsonb,state text,request_id text DEFAULT 'archiveTree_test');
 INSERT INTO staff_accounts(id,auth_uid,phone,staff_name,role_code,account_status)
 VALUES(900,'brand-fixture','13900009900','合成品牌商','distributor','ACTIVE');
 INSERT INTO distributor_store_assignments VALUES(900,10);`);
 const brandSql=r('database/migrations/109_distributor_accounts.sql');
 await db.exec(brandSql.slice(brandSql.indexOf('CREATE FUNCTION public.distributor_can_read_store_v109'),brandSql.indexOf('CREATE FUNCTION public.distributor_snapshot_v109')));
 const childPolicy=r('database/migrations/113_brand_store_subaccounts.sql');
 assert.equal(childPolicy,r('database/cloudbase-console/113-01-brand-store-subaccounts.sql'));
 await db.exec(childPolicy);
 const storeAccess=r('database/migrations/114_hq_store_profile_access.sql');
 assert.equal(storeAccess,r('database/cloudbase-console/114-01-hq-store-profile-access.sql'));
 await db.exec(storeAccess);
 const customerPolicy=r('database/migrations/116_store_archive_customers.sql');
 assert.equal(customerPolicy,r('database/cloudbase-console/116-01-store-archive-customers.sql'));
 await db.exec(`CREATE TABLE customers(id bigint PRIMARY KEY, created_store_id bigint, customer_status text, updated_at timestamptz);
 INSERT INTO customers VALUES(1,10,'ACTIVE'),(2,10,'ARCHIVED'),(3,20,'ACTIVE');`);
 await db.exec(customerPolicy);
 const customerStates=()=>one("SELECT jsonb_agg(customer_status ORDER BY id) FROM customers");
 const initialStatuses=['ACTIVE','ARCHIVED','ACTIVE'], archivedStatuses=['ARCHIVED','ARCHIVED','ACTIVE'];
 const accessCheck=(await db.query(r('database/cloudbase-console/114-readonly-verify.sql'))).rows[0];
 assert.ok(accessCheck.profile_guard&&!accessCheck.client_execute);
 assert.equal(Number(accessCheck.protected_operations),3);
 assert.equal(Number(accessCheck.hq_child_writes),0);checks+=4;
 const brand={uid:'brand-fixture',profile:{role:'distributor'}},otherMain={uid:'other-main',profile:{role:'store'}};
 const one=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0],before=await one('SELECT jsonb_agg(to_jsonb(t)) FROM fixture_business t');
 const users=new Map();const service=require('../cloudfunctions/staffAccount/store-subaccounts').createStoreSubaccounts({executeSql:async sql=>(await db.query(sql)).rows,sqlText:v=>"'"+String(v).replace(/'/g,"''")+"'",numericId:v=>{assert.match(String(v),/^[1-9]\d*$/);return Number(v);},validatePassword:v=>{assert.match(v,/^[A-Za-z0-9]/);return v;},manager:()=>({user:{
  async describeUserList({phone,name,uidList}){return{Data:{UserList:[...users.values()].filter(u=>uidList?uidList.includes(u.Uid):phone?u.Phone===phone.replace(/^\+86/,''):u.Name===name)}};},
  async createUser(v){authWrites++;if(mode==='before')throw Error('synthetic timeout before create');users.set(v.uid,{Uid:v.uid,Phone:v.phone,Name:v.name,NickName:v.nickName,Description:v.description,UserStatus:v.userStatus,Password:v.password});if(mode==='after')throw Error('synthetic reply lost');return{Data:{Uid:v.uid}};},
  async modifyUser(v){authWrites++;assert.deepEqual(Object.keys(v).sort(),v.phone?['name','phone','uid']:['uid','userStatus']);if(mode==='before')throw Error('synthetic status timeout');if(v.phone){users.get(v.uid).Phone=v.phone;users.get(v.uid).Name=v.name;}else users.get(v.uid).UserStatus=v.userStatus;if(mode==='after')throw Error('synthetic reply lost');return{Data:{Success:true}};}
 }})});
 const snapshot=await one('SELECT store_profile_snapshot_v110(10)'),revision=await one('SELECT md5(store_profile_snapshot_v110(10)::text)');
 const {storeId:ignoredStore,storeCode:ignoredCode,accountId:ignoredAccount,authUid:ignoredUid,contactId:ignoredContact,...profileFields}=snapshot;
 await one("SELECT change_store_profile_v110('hq-fixture',10,'profile_reserved_fixture','PREPARE',$1,$2::jsonb)",[revision,JSON.stringify({...profileFields,contactPhone:'13900001990'})]);
 const hq={uid:'hq-fixture',profile:{role:'hq'}},main={uid:'main-fixture',profile:{role:'store'}},call=(action,event={},caller=main)=>service.handle(action,caller,{storeId:10,...event});
 assert.equal((await call('getStoreSubaccountAccess')).canManage,true);checks++;
 await assert.rejects(call('createStoreSubaccount',{name:'保留号码冲突示例',phone:'13900001990',initialPassword:'Aa1!fixture',clientRequestId:'reserved_phone_fixture'}),/已被占用/);assert.equal(authWrites,0);checks++;
 await one("SELECT change_store_profile_v110('hq-fixture',10,'profile_reserved_fixture','FAIL')");
 await assert.rejects(call('getStoreSubaccountAccess',{storeId:20}),/本店主账号/);checks++;
 await assert.rejects(call('getStoreSubaccountAccess',{}, {uid:'teacher-fixture',profile:{role:'teacher'}}),/本店主账号/);checks++;
 const create=(i,caller=main)=>call('createStoreSubaccount',{name:'子账号示例'+i,phone:'1390000'+String(1000+i),initialPassword:'Aa1!fixture',clientRequestId:'create_sub_fixture_'+i},caller);
 assert.equal((await call('getStoreSubaccountAccess',{},hq)).canManage,false);
 assert.equal((await call('getStoreSubaccountAccess',{},brand)).canManage,true);
 await assert.rejects(call('getStoreSubaccountAccess',{storeId:20},brand),{code:'SUBACCOUNT_MANAGER_ONLY'});
 for(const action of ['createStoreSubaccount','setStoreSubaccountStatus','recoverStoreSubaccountOperation'])
  await assert.rejects(call(action,{},hq),{code:'SUBACCOUNT_MANAGER_ONLY'});
 assert.equal(await one("SELECT can_manage_store_subaccounts_v102('hq-fixture',10)"),false);
 assert.equal(authWrites,0);checks+=8;
 for(let i=1;i<=5;i++){assert.equal((await create(i,i===5?brand:main)).completed,true);checks++;}
 let list=await call('listStoreSubaccounts');assert.equal(list.counts.active,5);assert.equal(list.total,5);assert.equal(authWrites,5);checks++;
 assert.equal((await create(1)).completed,true);assert.equal(authWrites,5);checks++;
 const childOne=await one("SELECT id FROM staff_accounts WHERE staff_name='子账号示例1'");
 for(const account of [2,childOne]){
  await db.exec(`SET fixture.staff='${account}'`);assert.equal(await one('SELECT has_store_scope(10)'),true);assert.equal(await one('SELECT has_store_scope(20)'),false);checks++;
  await db.query('INSERT INTO recharge_records(store_id,submitted_by_account_id) VALUES(10,$1)',[account]);checks++;
  for(const type of ['NORMAL','SUPPLEMENT']){await db.query('INSERT INTO verification_records(store_id,submitted_by_account_id,verification_type) VALUES(10,$1,$2)',[account,type]);checks++;}
  await assert.rejects(db.query("INSERT INTO verification_records(store_id,submitted_by_account_id,verification_type) VALUES(20,$1,'NORMAL')",[account]),/store scope denied/);checks++;
  await assert.rejects(db.query("INSERT INTO verification_records(store_id,submitted_by_account_id,verification_type) VALUES(10,$1,'EXPERIENCE')",[account]),/store cannot submit EXPERIENCE/);checks++;
 }
 assert.equal(await one('SELECT count(*) FROM store_account_bindings_v102 WHERE staff_account_id=$1 AND store_id=10 AND NOT is_primary',[childOne]),1);checks++;
 const lookups=[];
 let persistStoreStatus, findStaffProfile;
 for(const [functionName,method] of [['staffAccount','findStaffProfile'],['faceRecognition','activeStoreCaller'],['customerRating','currentStaff']]){
  const source=r('cloudfunctions/'+functionName+'/index.js'),extract=name=>{const start=source.indexOf('async function '+name+'(');assert.ok(start>=0);return source.slice(start,source.indexOf('\n}',start)+2);};
  let actor='';const context={ROLES:new Set(['hq','store','teacher']),storeBindingLayout:null,hasStoreSubaccountBindings:false,databaseBoolean:v=>[true,'true','t',1,'1'].includes(v),sqlText:v=>"'"+String(v).replace(/'/g,"''")+"'",executeSql:async sql=>(await db.query(sql)).rows,fail:(message,code)=>{throw Object.assign(Error(message),{code});},asDatabaseError:error=>{throw error;},app:()=>({auth:()=>({getUserInfo:()=>({uid:actor})})}),getAuth:()=>({getUserInfo:()=>({uid:actor})})};
  vm.createContext(context);vm.runInContext(extract('getStoreBindingLayout')+'\n'+extract(method)+`\nglobalThis.lookup=${method};`,context);
  const lookup=async uid=>{actor=uid;return context.lookup(uid);};lookups.push(lookup);
  if (functionName === 'staffAccount') {
   findStaffProfile = lookup;
   persistStoreStatus = vm.runInContext(extract('persistStoreStatusById') + '\npersistStoreStatusById', context);
  }
  for(const [uid,primary] of [['main-fixture',true],['child-placeholder',false]]){
   const actualUid=uid==='child-placeholder'?await one('SELECT auth_uid FROM staff_accounts WHERE id=$1',[childOne]):uid;
   const profile=await lookup(actualUid);assert.equal(String(profile.storeId||profile.store_id),'10');assert.equal(String(profile.staffId||profile.staff_id||profile.id),String(primary?2:childOne));
   if(functionName==='staffAccount')assert.equal(profile.canManageStoreSubaccounts,primary);checks++;
  }
 }


 const child=await one("SELECT auth_uid FROM staff_accounts WHERE staff_name='子账号示例1'");
 await assert.rejects(call('getStoreSubaccountAccess',{}, {uid:child,profile:{role:'store'}}),/本店主账号/);checks++;
 users.set('orphan-blocked',{Uid:'orphan-blocked',Phone:'13900001999',Name:'occupied',UserStatus:'BLOCKED'});
 await assert.rejects(call('createStoreSubaccount',{name:'冲突示例',phone:'13900001999',initialPassword:'Aa1!fixture',clientRequestId:'blocked_phone_fixture'}),/已被占用/);assert.equal(authWrites,5);checks++;
 const id=list.rows[0].id,uid=await one('SELECT auth_uid FROM staff_accounts WHERE id=$1',[id]);
 mode='after';assert.equal((await call('setStoreSubaccountStatus',{staffId:id,status:'ARCHIVED',clientRequestId:'archive_sub_fixture'})).completed,true);mode='';assert.equal(users.get(uid).UserStatus,'BLOCKED');assert.equal(await one('SELECT account_status FROM staff_accounts WHERE id=$1',[id]),'ARCHIVED');checks++;
 await db.exec(`SET fixture.staff='${id}'`);assert.equal(await one('SELECT coalesce(has_store_scope(10),false)'),false);await assert.rejects(db.query("INSERT INTO verification_records(store_id,submitted_by_account_id,verification_type) VALUES(10,$1,'NORMAL')",[id]),/inactive submitter/);checks++;
 for(const lookup of lookups){await assert.rejects(lookup(uid),/封存|archived/i);checks++;}


 assert.equal((await call('recoverStoreSubaccountOperation',{clientRequestId:'archive_sub_fixture'})).completed,true);assert.equal(authWrites,6);checks++;
 assert.equal((await call('listStoreSubaccounts',{status:'ARCHIVED'})).counts.archived,1);checks++;
 // Exercise the Mini Program's session service against the real store binding query.
 // Model successful SDK authentication even while the parent store is archived.
 const sessionSource = r('miniprogram-app/miniprogram/services/session.js');
 function storeDevice(account) {
  const storage = new Map();
  const app = {globalData: {session: null}};
  const authenticate = async () => ({data: {user: {uid: account.auth_uid}}});
  const auth = {
   signInWithPassword: authenticate,
   async grantProviderToken() { return {provider_token: 'fixture-grant'}; },
   async signInWithProvider(body) {
    assert.equal(body.force_disable_sign_up, true);
    return {user: {uid: account.auth_uid}};
   },
   async getSession() { return {data: {session: {user: {uid: account.auth_uid}}}}; },
   async signOut() {}
  };
  const sandbox = {
   module: {exports: {}}, setTimeout, getApp: () => app,
   wx: {
    getAccountInfoSync: () => ({miniProgram: {appId: 'fixture'}}),
    login: async () => ({code: 'login-code'}),
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key)
   },
   require(name) {
    if (name === './cloudbase') return {getAuth: () => auth};
    if (name === './api') return {async callStaff(action) {
     assert.equal(action, 'session');
     return {uid: account.auth_uid, profile: await findStaffProfile(account.auth_uid)};
    }};
    throw Error(name);
   }
  };
  vm.runInNewContext(sessionSource, sandbox);
  const api = sandbox.module.exports;
  return {
   password: () => api.passwordLogin(account.phone, 'Aa1!fixture'),
   phone: () => api.wechatPhoneLogin('fixture-code'),
   restore: api.restoreAndValidateSession,
   assertSignedOut() {
    assert.equal(app.globalData.session, null);
    assert.equal(api.readSession(), null);
   }
  };
 }
 const accounts = (await db.query(`SELECT a.id,a.auth_uid,a.phone,b.is_primary
  FROM store_account_bindings_v102 b JOIN staff_accounts a ON a.id=b.staff_account_id
  WHERE b.store_id=10 AND a.account_status='ACTIVE'`)).rows;
 assert.equal(accounts.filter(a => a.is_primary).length, 1);
 assert.equal(accounts.filter(a => !a.is_primary).length, 4);
 const devices = accounts.map(storeDevice);
 for (const device of devices) assert.equal((await device.password()).storeId, '10');
 const historicalRecords=await one('SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM verification_records v');
 const staffSnapshot=()=>one("SELECT jsonb_agg(jsonb_build_array(a.id,a.auth_uid,a.phone,a.staff_name,b.store_id) ORDER BY a.id) FROM staff_accounts a JOIN store_account_bindings_v102 b ON b.staff_account_id=a.id");
 const initialStaff=await staffSnapshot();
 await persistStoreStatus(10, 'ARCHIVED');
 assert.deepEqual((await call('listStoreSubaccounts',{status:'ARCHIVED'},hq)).counts,{active:0,archived:5});
 assert.equal(await one('SELECT count(*) FROM store_child_archive_events_v111'),4);
 await persistStoreStatus(10,'ARCHIVED');
 assert.equal(await one('SELECT count(*) FROM store_child_archive_events_v111'),4);
 assert.deepEqual(await staffSnapshot(),initialStaff);
 assert.deepEqual(await one('SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM verification_records v'),historicalRecords);
 assert.equal(await one("SELECT has_table_privilege('authenticated','store_child_archive_events_v111','INSERT,UPDATE,DELETE,SELECT')"),false);
 await assert.rejects(call('createStoreSubaccount',{
  storeId:20,name:'原主账号',phone:accounts.find(a=>a.is_primary).phone,
  initialPassword:'Aa1!fixture',clientRequestId:'main_phone_still_bound'
 }, otherMain),/占用/);checks+=7;
 // Disabling store access by itself does not detach a phone.
 await assert.rejects(call('createStoreSubaccount',{
  storeId:20, name:'原店员工', phone:accounts.find(a=>!a.is_primary).phone,
  initialPassword:'Bb2!fixture',clientRequestId:'still_bound_archived_store'
 }, otherMain),/占用/);checks++;
 for (const [index, device] of devices.entries()) {
  const account = accounts[index];
  const code = 'ARCHIVED_ACCOUNT';
  for (const login of [device.restore, device.password, device.phone]) {
   await assert.rejects(login(), {code});
   device.assertSignedOut();
   checks++;
  }
  await db.exec(`SET fixture.staff='${account.id}'`);
  assert.equal(await one('SELECT coalesce(has_store_scope(10),false)'), false);
  for (const lookup of lookups) await assert.rejects(lookup(account.auth_uid), {code: /ARCHIVED/});
  checks++;
 }
 assert.equal((await findStaffProfile('other-main')).storeId, '20');checks++;
 await assert.rejects(call('setStoreSubaccountStatus', {
  staffId:id, status:'ACTIVE', clientRequestId:'activate_child_during_store_archive'
 }, brand), /本店主账号/);checks++;
 await persistStoreStatus(10, 'ACTIVE');
 assert.deepEqual(await customerStates(),archivedStatuses);
 await db.exec("UPDATE customers SET customer_status='ACTIVE' WHERE id=1");checks++;
 for (const [index,device] of devices.entries()) {
  if(accounts[index].is_primary) assert.equal((await device.phone()).storeId, '10');
  else await assert.rejects(device.phone(),{code:'ARCHIVED_ACCOUNT'});
  checks++;
 }
 assert.deepEqual((await call('listStoreSubaccounts')).counts,{active:0,archived:5});checks++;
 await assert.rejects(findStaffProfile(uid), {code:'ARCHIVED_ACCOUNT'});
 assert.equal(users.get(uid).UserStatus,'BLOCKED');checks++;
 assert.equal((await call('setStoreSubaccountStatus',{staffId:id,status:'ACTIVE',clientRequestId:'activate_sub_fixture'},brand)).completed,true);assert.equal(users.get(uid).UserStatus,'ACTIVE');assert.equal(users.get(uid).Password,'Aa1!fixture');checks++;
 await assert.rejects(call('setStoreSubaccountStatus',{staffId:'2',status:'ARCHIVED',clientRequestId:'archive_primary_fixture'}),/未找到/);checks++;
 const otherId=await one("INSERT INTO staff_accounts(auth_uid,phone,staff_name,role_code,account_status) VALUES('other-child','13900001998','其他子账号','store','ACTIVE') RETURNING id");
 await db.query('INSERT INTO store_subaccounts VALUES($1,20,1,now())',[otherId]);await assert.rejects(call('setStoreSubaccountStatus',{staffId:String(otherId),status:'ARCHIVED',clientRequestId:'cross_store_fixture'}),/未找到/);checks++;
 mode='before';let pending=await create(6);mode='';assert.equal(pending.pendingResult,true);
 await assert.rejects(one("SELECT change_store_profile_v110('hq-fixture',10,'sub_reserved_profile_fixture','PREPARE',$1,$2::jsonb)",[revision,JSON.stringify({...profileFields,contactPhone:'13900001006'})]),/STORE_EDIT_PHONE_TAKEN/);checks++;
 const pendingUid=await one("SELECT target_uid FROM store_subaccount_operations WHERE request_id='create_sub_fixture_6'");
 await assert.rejects(db.query("INSERT INTO staff_accounts(auth_uid,phone,staff_name,role_code,account_status) VALUES($1,'13900001995','错误复用','store','ACTIVE')",[pendingUid]),/SUBACCOUNT_PENDING/);checks++;
 await assert.rejects(db.query("INSERT INTO staff_accounts(auth_uid,phone,staff_name,role_code,account_status) VALUES('forged-fixture','13900001006','错误复用','store','ACTIVE')"),/SUBACCOUNT_PENDING/);checks++;
 await assert.rejects(db.query("INSERT INTO store_contacts VALUES(3,20,'错误联系人','13900001006','ACTIVE',false,now())"),/SUBACCOUNT_PHONE_TAKEN/);checks++;
 await assert.rejects(db.query("UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=$1",[id]),/SUBACCOUNT_PENDING/);checks++;
 await assert.rejects(db.query("UPDATE staff_accounts SET staff_name='错误覆盖' WHERE id=$1",[id]),/SUBACCOUNT_BINDING_IMMUTABLE/);checks++;
const written=authWrites;pending=await call('recoverStoreSubaccountOperation',{clientRequestId:'create_sub_fixture_6'});assert.equal(pending.pendingResult,true);assert.equal(authWrites,written);checks++;
 await assert.rejects(persistStoreStatus(10,'ARCHIVED'),/未封存/);
 assert.equal(await one('SELECT store_status FROM stores WHERE id=10'),'ACTIVE');
 assert.equal(await one('SELECT account_status FROM staff_accounts WHERE id=2'),'ACTIVE');
 assert.equal(await one('SELECT account_status FROM staff_accounts WHERE id=$1',[id]),'ACTIVE');checks+=4;
 // Simulate a late provider acknowledgement and reconcile the original creation.
 users.set(pendingUid,{Uid:pendingUid,Phone:'13900001006',Name:'staff_13900001006',UserStatus:'ACTIVE',Description:'LSG_STORE_SUB:create_sub_fixture_6:10:2'});
 assert.equal((await call('recoverStoreSubaccountOperation',{clientRequestId:'create_sub_fixture_6'})).completed,true);checks++;
 mode='after';assert.equal((await create(7)).completed,true);mode='';checks++;
 await assert.rejects(db.query('UPDATE store_subaccounts SET store_id=20 WHERE staff_account_id=$1',[id]),/SUBACCOUNT_BINDING_IMMUTABLE/);checks++;
 await assert.rejects(db.query('UPDATE stores SET store_account_id=$1 WHERE id=20',[id]),/SUBACCOUNT_PRIMARY_CONFLICT/);checks++;
 assert.deepEqual(await customerStates(),initialStatuses);checks++;
 await db.exec("UPDATE stores SET store_status='ARCHIVED' WHERE id=10");await assert.rejects(create(8,brand),/本店主账号/);checks++;
 assert.deepEqual(await one('SELECT jsonb_agg(to_jsonb(t)) FROM fixture_business t'),before);checks++;
 for(const t of ['store_subaccounts','store_subaccount_operations']){assert.equal(await one(`SELECT has_table_privilege('authenticated','${t}','SELECT,INSERT,UPDATE,DELETE')`),false);checks++;}

 const selfMigration=r('database/migrations/124_teacher_self_profile.sql');
 assert.equal(selfMigration,r('database/cloudbase-console/124-01-teacher-self-profile.sql'));
 await db.exec(selfMigration);
 const verified=(await db.query(r('database/cloudbase-console/124-readonly-verify.sql'))).rows[0];
 assert(verified.writer_updated && verified.definer && verified.server_only);checks++;
 const teacherService=require('../cloudfunctions/staffAccount/teacher-profile').createTeacherProfiles({executeSql:async sql=>(await db.query(sql)).rows,sqlText:v=>"'"+String(v).replace(/'/g,"''")+"'",numericId:v=>Number(v),manager:()=>({user:{
  async describeUserList({phone,name,uidList}){return{Data:{UserList:[...users.values()].filter(u=>uidList?uidList.includes(u.Uid):name?u.Name===name:u.Phone===phone.replace(/^\+86/,''))}};},
  async modifyUser(v){authWrites++;assert.deepEqual(Object.keys(v).sort(),['name','phone','uid']);if(mode==='before')throw Error('synthetic before write');const u=users.get(v.uid);u.Phone=v.phone;u.Name=v.name;if(mode==='after')throw Error('synthetic lost reply');return{Data:{Success:true}};}
 }})});
 const tc=(action,event={},caller=hq)=>teacherService.handle(action,caller,{teacherId:40,...event});users.set('teacher-fixture',{Uid:'teacher-fixture',Phone:'13900000004',Name:'staff_13900000004',UserStatus:'ACTIVE',Password:'same-teacher-password'});
 const faceBefore=await one('SELECT jsonb_agg(to_jsonb(f)) FROM fixture_teacher_face f');
 for(const caller of [main,{uid:child,profile:{role:'store'}},{uid:'teacher-fixture',profile:{role:'teacher'}}]){await assert.rejects(tc('getTeacherEditableProfile',{},caller),/仅在职总部/);checks++;}
 let tp=await tc('getTeacherEditableProfile'),original=tp.profile;
 const ti=(tp,phone=tp.profile.phone)=>({revision:tp.revision,teacherName:tp.profile.teacherName,phone,confirmPhoneChange:true});
 const writesBefore=authWrites;let changed=await tc('saveTeacherProfile',{...ti(tp),teacherName:'新老师姓名',clientRequestId:'teacher_name_fixture'});assert.equal(changed.completed,true);assert.equal(changed.profile.teacherName,'新老师姓名');assert.equal(await one('SELECT teacher_name FROM teachers WHERE id=40'),'新老师姓名');assert.equal(authWrites,writesBefore);checks++;
 await assert.rejects(tc('saveTeacherProfile',{...ti(tp),clientRequestId:'teacher_stale_fixture'}),/资料已被更新/);checks++;
 tp=await tc('getTeacherEditableProfile');await assert.rejects(tc('saveTeacherProfile',{...ti(tp,'13900000002'),clientRequestId:'teacher_existing_business_fixture'}),/已被占用/);checks++;
 await assert.rejects(tc('saveTeacherProfile',{...ti(tp,'13900001999'),clientRequestId:'teacher_existing_auth_fixture'}),/已被占用/);checks++;
 await assert.rejects(tc('saveTeacherProfile',{...ti(tp,'13900001006'),clientRequestId:'teacher_reserved_child_fixture'}),/已被占用/);checks++;
 await assert.rejects(tc('saveTeacherProfile',{...ti(tp,'13900002901'),confirmPhoneChange:false,clientRequestId:'teacher_unconfirmed_fixture'}),/确认换号/);checks++;
 mode='after';changed=await tc('saveTeacherProfile',{...ti(tp,'13900002901'),clientRequestId:'teacher_phone_fixture'});mode='';assert.equal(changed.completed,true);assert.equal(changed.profile.authUid,original.authUid);assert.equal(changed.profile.accountId,original.accountId);assert.equal(changed.profile.teacherId,original.teacherId);assert.equal(changed.profile.teacherCode,original.teacherCode);assert.equal(users.get('teacher-fixture').Password,'same-teacher-password');checks++;
 const once=authWrites;assert.equal((await tc('recoverTeacherProfileChange',{clientRequestId:'teacher_phone_fixture'})).completed,true);assert.equal(authWrites,once);checks++;
 tp=await tc('getTeacherEditableProfile');mode='before';changed=await tc('saveTeacherProfile',{...ti(tp,'13900002902'),clientRequestId:'teacher_pending_fixture'});mode='';assert.equal(changed.pendingResult,true);const pendingWrites=authWrites;assert.equal((await tc('recoverTeacherProfileChange',{clientRequestId:'teacher_pending_fixture'})).pendingResult,true);assert.equal(authWrites,pendingWrites);checks++;
 await assert.rejects(db.exec("UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=4"),/TEACHER_EDIT_PENDING/);checks++;
 await assert.rejects(db.exec("UPDATE teachers SET teacher_name='racing name' WHERE id=40"),/TEACHER_EDIT_PENDING/);checks++;
 await assert.rejects(db.exec("INSERT INTO store_contacts VALUES(4,20,'占用', '13900002902','ACTIVE',false,now())"),/TEACHER_EDIT_PENDING/);checks++;
 const storeRevision=await one('SELECT md5(store_profile_snapshot_v110(20)::text)'),storeProfile=await one('SELECT store_profile_snapshot_v110(20)');
 const {storeId:si,storeCode:sc,accountId:ai,authUid:au,contactId:ci,...storeFields}=storeProfile;
 await assert.rejects(one("SELECT change_store_profile_v110('hq-fixture',20,'teacher_store_reserve_fixture','PREPARE',$1,$2::jsonb)",[storeRevision,JSON.stringify({...storeFields,contactPhone:'13900002902'})]),/TEACHER_EDIT_PHONE_TAKEN/);checks++;
 users.get('teacher-fixture').Phone='13900002902';users.get('teacher-fixture').Name='staff_13900002902';assert.equal((await tc('recoverTeacherProfileChange',{clientRequestId:'teacher_pending_fixture'})).completed,true);assert.equal(authWrites,pendingWrites);checks++;
 const me={uid:'teacher-fixture',profile:{role:'teacher',staffId:'4',teacherId:'40',accountStatus:'ACTIVE',teacherStatus:'ACTIVE'}};
 const self=(action,data={})=>teacherService.handle(action,me,data);
 const personal=await self('getOwnTeacherProfile');
 assert.deepEqual(Object.keys(personal.profile).sort(),['phone','teacherName']);
 await assert.rejects(self('getOwnTeacherProfile',{teacherId:40}),/只能修改本人/);
 await assert.rejects(one("SELECT change_teacher_profile_v111('teacher-fixture',41,'another_teacher','PREPARE')"),/SELF_ONLY/);checks++;
 const passClaim={passwordRevision:personal.passwordRevision,clientRequestId:'self_password_claim'};
 await self('claimOwnTeacherPassword',passClaim);
 await assert.rejects(self('claimOwnTeacherPassword',passClaim),/已被更新/);checks++;
 const request={revision:personal.revision,teacherName:'本人改名',phone:'13900002904',clientRequestId:'self_test_teacher'};
 const accountsBefore=await one('SELECT count(*)::int FROM staff_accounts');
 const ownWrites=authWrites;
 await assert.rejects(self('saveOwnTeacherProfile',{...request,phone:'13900000002',clientRequestId:'self_store_duplicate'}),/占用/);
 mode='after';
 assert((await self('saveOwnTeacherProfile',request)).completed);
 mode='';
 assert((await self('saveOwnTeacherProfile',request)).completed);
 assert((await self('recoverOwnTeacherProfileChange',{clientRequestId:request.clientRequestId})).completed);
 assert.equal(authWrites,ownWrites+1);
 assert.equal(await one('SELECT count(*)::int FROM staff_accounts'),accountsBefore);
 assert.equal(await one("SELECT count(*)::int FROM staff_accounts WHERE phone='13900002902'"),0);
 assert.equal([...users.values()].some(u=>u.Phone==='13900002902'||u.Name==='staff_13900002902'),false);
 assert.equal(users.get(me.uid).Name,'staff_13900002904');
 assert.equal(users.get(me.uid).Password,'same-teacher-password');
 assert.equal(await one("SELECT count(*)::int FROM teachers t JOIN staff_accounts a ON t.staff_account_id=a.id WHERE a.id=4 AND t.id=40 AND t.teacher_code='T40' AND a.staff_name=t.teacher_name AND t.teacher_name='本人改名' AND a.auth_uid='teacher-fixture'"),1);checks++;
 await db.exec("UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=4;UPDATE teachers SET teacher_status='ARCHIVED' WHERE id=40");users.get('teacher-fixture').UserStatus='BLOCKED';tp=await tc('getTeacherEditableProfile');
 await assert.rejects(self('getOwnTeacherProfile'),/非活跃/);checks++;
 await assert.rejects(tc('saveTeacherProfile',{...ti(tp,'13900002903'),clientRequestId:'teacher_archived_fixture'}),/非活跃状态，无法修改/);
 assert.equal(tp.profile.accountStatus,'ARCHIVED');assert.equal(tp.profile.teacherStatus,'ARCHIVED');assert.equal(users.get('teacher-fixture').UserStatus,'BLOCKED');checks++;
 assert.deepEqual(await one('SELECT jsonb_agg(to_jsonb(f)) FROM fixture_teacher_face f'),faceBefore);assert.deepEqual(await one('SELECT jsonb_agg(to_jsonb(t)) FROM fixture_business t'),before);checks++;
 assert.equal(await one("SELECT has_table_privilege('authenticated','teacher_profile_changes','SELECT,INSERT,UPDATE,DELETE')"),false);assert.equal(await one("SELECT has_function_privilege('authenticated','change_teacher_profile_v111(text,bigint,text,text,text,jsonb,jsonb)','EXECUTE')"),false);checks++;

 assert.deepEqual(await customerStates(),archivedStatuses);
 await assert.rejects(db.exec("UPDATE customers SET customer_status='ACTIVE' WHERE id=1"),/门店已封存/);
 await assert.rejects(db.exec("INSERT INTO customers VALUES(4,10,'ACTIVE')"),/门店已封存/);
 await db.exec("UPDATE stores SET store_status='ACTIVE' WHERE id=10");
 assert.deepEqual(await customerStates(),archivedStatuses);
 await db.exec("UPDATE customers SET customer_status='ACTIVE' WHERE id=1");
 assert.deepEqual(await customerStates(),initialStatuses);checks+=5;
 assert.equal((await call('setStoreSubaccountStatus',{staffId:id,status:'ACTIVE',clientRequestId:'restore_for_edit'},brand)).completed,true);checks++;
 const childProfiles=require('../cloudfunctions/staffAccount/store-subaccount-profile').createStoreSubaccountProfiles({executeSql:async sql=>(await db.query(sql)).rows,sqlText:v=>"'"+String(v).replace(/'/g,"''")+"'",numericId:v=>Number(v),validatePassword:v=>v,manager:()=>({user:{
  async describeUserList({phone,name,uidList}){return{Data:{UserList:[...users.values()].filter(u=>uidList?uidList.includes(u.Uid):name?u.Name===name:u.Phone===phone.replace(/^\+86/,''))}};},
  async modifyUser(v){authWrites++;const u=users.get(v.uid);if(mode==='before')throw Error('synthetic request failure');if(v.phone){assert.deepEqual(Object.keys(v).sort(),['name','phone','uid']);u.Phone=v.phone;u.Name=v.name;}else{assert.deepEqual(Object.keys(v).sort(),['password','uid']);u.Password=v.password;}if(mode==='after')throw Error('synthetic lost reply');return{Data:{Success:true}};}
 }})});
 const cs=String(childOne),cu=await one('SELECT auth_uid FROM staff_accounts WHERE id=$1',[cs]);
 const cc=(action,event={},caller=main)=>childProfiles.handle(action,caller,{storeId:'10',staffId:cs,...event});
 for(const caller of [hq,{uid:cu,profile:{role:'store'}},{uid:'teacher-fixture',profile:{role:'teacher'}},{uid:'other-main',profile:{role:'store'}}]){await assert.rejects(cc('getStoreSubaccountEditableProfile',{},caller),/本店主账号/);checks++;}
 await assert.rejects(cc('getStoreSubaccountEditableProfile',{staffId:'2'}),/未找到/);checks++;
 for(const action of ['saveStoreSubaccountProfile','recoverStoreSubaccountProfileChange','resetStoreSubaccountPassword'])
  await assert.rejects(cc(action,{},hq),{code:'CHILD_EDIT_MANAGER_ONLY'});
 const beforeUnassign=await cc('getStoreSubaccountEditableProfile',{},brand);
 await db.exec('DELETE FROM distributor_store_assignments WHERE store_id=10');
 await assert.rejects(cc('saveStoreSubaccountProfile',{revision:beforeUnassign.revision,name:'旧页提交',phone:beforeUnassign.profile.phone,clientRequestId:'brand_stale_fixture'},brand),{code:'CHILD_EDIT_MANAGER_ONLY'});
 await assert.rejects(call('listStoreSubaccounts',{},brand),{code:'SUBACCOUNT_MANAGER_ONLY'});
 await db.exec('INSERT INTO distributor_store_assignments VALUES(900,10)');checks+=5;
 let cp=await cc('getStoreSubaccountEditableProfile');const originalChild=cp.profile,originalPassword=users.get(cu).Password;
 const childInput=(cp,phone=cp.profile.phone)=>({revision:cp.revision,name:cp.profile.name,phone,confirmPhoneChange:true});
 const childWrites=authWrites;
 let cr=await cc('saveStoreSubaccountProfile',{...childInput(cp),name:'修改后子账号',clientRequestId:'child_name_fixture'},brand);assert.equal(cr.completed,true);assert.equal(cr.profile.name,'修改后子账号');assert.equal(authWrites,childWrites);checks++;
 await assert.rejects(cc('saveStoreSubaccountProfile',{...childInput(cp),clientRequestId:'child_stale_fixture'}),/资料已变化/);checks++;
 cp=await cc('getStoreSubaccountEditableProfile');
 await assert.rejects(cc('saveStoreSubaccountProfile',{...childInput(cp,'13900000001'),clientRequestId:'child_hq_phone_fixture'}),/占用/);checks++;
 await assert.rejects(cc('saveStoreSubaccountProfile',{...childInput(cp,'13900001999'),clientRequestId:'child_blocked_phone_fixture'}),/占用/);assert.equal(authWrites,childWrites);checks++;
 await assert.rejects(cc('saveStoreSubaccountProfile',{...childInput(cp,'13900003901'),confirmPhoneChange:false,clientRequestId:'child_confirm_fixture'}),/确认换号/);checks++;
 // Reuse the original phone at another store after a verified profile change.
 const openAtB = clientRequestId => call('createStoreSubaccount', {
  storeId:20, name:cp.profile.name, phone:originalChild.phone, initialPassword:'Bb2!fixture', clientRequestId
 }, {uid:'other-main',profile:{role:'store'}});
 const oldOrder = await one("INSERT INTO verification_records(store_id,submitted_by_account_id,verification_type) VALUES(10,$1,'NORMAL') RETURNING id",[cs]);
 await assert.rejects(openAtB('original_phone_still_bound'), /占用/);
 assert.equal(authWrites,childWrites);checks++;
 mode='after';cr=await cc('saveStoreSubaccountProfile',{...childInput(cp,'13900003901'),clientRequestId:'child_phone_fixture'},brand);mode='';assert.equal(cr.completed,true);assert.equal(cr.profile.phone,'13900003901');assert.equal(cr.profile.authUid,originalChild.authUid);assert.equal(cr.profile.staffId,originalChild.staffId);assert.equal(cr.profile.storeId,originalChild.storeId);assert.equal(cr.profile.status,originalChild.status);assert.equal(users.get(cu).Password,originalPassword);checks++;
 assert.equal((await openAtB('released_phone_new_store')).completed,true);checks++;
 const newStaff = await one("SELECT id FROM staff_accounts WHERE phone=$1",[originalChild.phone]);
 const newUid = await one("SELECT auth_uid FROM staff_accounts WHERE id=$1",[newStaff]);
 assert.notEqual(String(newStaff),cs);assert.notEqual(newUid,cu);
 assert.equal(users.get(newUid).Phone,originalChild.phone);
 assert.equal(users.get(newUid).Password,'Bb2!fixture');checks++;
 assert.equal(String((await findStaffProfile(newUid)).storeId),'20');
 await db.query("SELECT set_config('fixture.staff',$1,false)",[String(newStaff)]);
 assert.equal(await one("SELECT has_store_scope(20)"),true);
 assert.equal(await one("SELECT coalesce(has_store_scope(10),false)"),false);checks++;
 assert.equal(await one("SELECT count(*)::int FROM verification_records v JOIN staff_accounts a ON a.id=v.submitted_by_account_id WHERE v.id=$1 AND v.store_id=10 AND a.id=$2 AND a.auth_uid=$3",[oldOrder,cs,cu]),1);checks++;
 await assert.rejects(openAtB('released_phone_already_used'), /占用/);checks++;
 await persistStoreStatus(10, 'ARCHIVED');
 await assert.rejects(findStaffProfile(cu), {code:'ARCHIVED_ACCOUNT'});
 const deviceB = storeDevice({auth_uid:newUid,phone:originalChild.phone});
 assert.equal((await deviceB.phone()).storeId,'20');checks++;
 await persistStoreStatus(10, 'ACTIVE');
 assert.deepEqual(await customerStates(),archivedStatuses);
 await db.exec("UPDATE customers SET customer_status='ACTIVE' WHERE id=1");checks++;
 assert.equal((await deviceB.restore()).storeId,'20');
 assert.equal(await one('SELECT auth_uid FROM staff_accounts WHERE phone=$1',[originalChild.phone]),newUid);checks++;
 const inactive=await cc('getStoreSubaccountEditableProfile');
 for (const actor of [main,brand]) {
   await assert.rejects(cc('saveStoreSubaccountProfile',{...childInput(inactive),name:'不可编辑',clientRequestId:'archived_name_attempt'},actor),/非活跃状态，无法修改/);
   await assert.rejects(cc('resetStoreSubaccountPassword',{revision:inactive.revision,newPassword:'Test2!fixture',clientRequestId:'archived_pwd_attempt'},actor),/非活跃状态，无法修改/);
   checks+=2;
 }
 assert.equal((await call('setStoreSubaccountStatus',{staffId:cs,status:'ACTIVE',clientRequestId:'restore_after_transfer'},brand)).completed,true);checks++;
 const onceChild=authWrites;assert.equal((await cc('recoverStoreSubaccountProfileChange',{clientRequestId:'child_phone_fixture'},brand)).completed,true);assert.equal(authWrites,onceChild);checks++;
 cp=await cc('getStoreSubaccountEditableProfile');mode='before';cr=await cc('saveStoreSubaccountProfile',{...childInput(cp,'13900003902'),clientRequestId:'child_pending_fixture'});mode='';assert.equal(cr.pendingResult,true);const pendingChildWrites=authWrites;
 assert.equal((await cc('recoverStoreSubaccountProfileChange',{clientRequestId:'child_pending_fixture'})).pendingResult,true);assert.equal(authWrites,pendingChildWrites);checks++;
 await assert.rejects(db.query("UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=$1",[cs]),/CHILD_EDIT_PENDING/);checks++;
 await assert.rejects(call('setStoreSubaccountStatus',{staffId:cs,status:'ARCHIVED',clientRequestId:'child_edit_status_fixture'}),/尚待核对|CHILD_EDIT_PENDING/);checks++;
 await assert.rejects(db.exec("INSERT INTO store_contacts VALUES(8,20,'占用', '13900003902','ACTIVE',false,now())"),/CHILD_EDIT_PENDING/);checks++;
 await assert.rejects(persistStoreStatus(10,'ARCHIVED'),/未封存/);
 assert.equal(await one('SELECT store_status FROM stores WHERE id=10'),'ACTIVE');checks+=2;
 const tr=await one('SELECT md5(teacher_profile_snapshot_v111(40)::text)'),tf=await one('SELECT teacher_profile_snapshot_v111(40)');
 await assert.rejects(one("SELECT change_teacher_profile_v111('hq-fixture',40,'child_reserved_teacher','PREPARE',$1,$2::jsonb)",[tr,JSON.stringify({teacherName:tf.teacherName,phone:'13900003902'})]),/CHILD_EDIT_PENDING/);checks++;
 users.get(cu).Phone='13900003902';users.get(cu).Name='staff_13900003902';assert.equal((await cc('recoverStoreSubaccountProfileChange',{clientRequestId:'child_pending_fixture'})).completed,true);assert.equal(authWrites,pendingChildWrites);checks++;
 cp=await cc('getStoreSubaccountEditableProfile');cr=await cc('resetStoreSubaccountPassword',{revision:cp.revision,newPassword:'New1!fixture',clientRequestId:'child_password_fixture'},brand);assert.equal(cr.completed,true);assert.equal(users.get(cu).Password,'New1!fixture');assert.equal(await one('SELECT password_change_required FROM staff_accounts WHERE id=$1',[cs]),true);assert.equal(await one("SELECT count(*)::int FROM credential_events WHERE event_type='STORE_SUBACCOUNT_PASSWORD_RESET'"),1);checks++;
 await assert.rejects(cc('resetStoreSubaccountPassword',{revision:cp.revision,newPassword:'Stale1!fixture',clientRequestId:'child_password_stale_fixture'}),/资料已变化/);checks++;
 cp=await cc('getStoreSubaccountEditableProfile');mode='after';cr=await cc('resetStoreSubaccountPassword',{revision:cp.revision,newPassword:'Next1!fixture',clientRequestId:'child_password_lost_fixture'},brand);mode='';assert.equal(cr.passwordPending,true);const lostPasswordWrites=authWrites;
 cr=await cc('recoverStoreSubaccountProfileChange',{clientRequestId:'child_password_lost_fixture'},brand);assert.equal(cr.passwordPending,true);assert.equal(authWrites,lostPasswordWrites);checks++;
 for(const [kind,fields] of [['ASSIGN',{storeIds:[]}],['STATUS',{status:'ARCHIVED'}]]){
  await assert.rejects(db.query("INSERT INTO distributor_operations VALUES(900,$1,$2::jsonb,'PREPARED')",[kind,JSON.stringify(fields)]),/DISTRIBUTOR_CHILD_PENDING/);checks++;
 }
 // Real 111 trigger nested under a brand archive. Keep old orders, phones and other stores.
 await db.exec("BEGIN;UPDATE store_subaccount_profile_changes SET state='COMPLETED' WHERE state='APPLYING';");
 const editArchive=async(id)=>{
  const snapshot=await one("SELECT store_profile_snapshot_v110(10)");
  const rev=await one("SELECT md5(store_profile_snapshot_v110(10)::text)");
  const {storeId,storeCode,accountId,authUid,contactId,...editable}=snapshot;
  const fields={...editable,storeName:'更新后门店',contactName:'更新联系人',addressDetail:'更新后地址'};
  await one("SELECT change_store_profile_v110('hq-fixture',10,$1,'PREPARE',$2,$3::jsonb)",[id,rev,JSON.stringify(fields)]);
  return one("SELECT change_store_profile_v110('hq-fixture',10,$1,'COMPLETE')",[id]);
 };
 await db.exec("SAVEPOINT pending_brand;INSERT INTO distributor_operations VALUES(900,'STATUS','{\"status\":\"ARCHIVED\"}','PREPARED')");
 await assert.rejects(editArchive('pending_brand_edit'),/正在封存/);
 await db.exec("ROLLBACK TO pending_brand");
 const bound=await one("SELECT jsonb_agg(jsonb_build_array(id,auth_uid,phone) ORDER BY id) FROM staff_accounts");
 const otherStore=await one("SELECT jsonb_agg(to_jsonb(s)) FROM stores s WHERE id=20");
 await db.exec("UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=900");
 assert.deepEqual(await customerStates(),archivedStatuses);checks++;
 const archivedEdit=await editArchive('hq_edit_archived_shop');
 assert.equal(archivedEdit.state,'COMPLETED');
 assert.equal(await one("SELECT store_name FROM stores WHERE id=10"),'更新后门店');
 assert.equal(await one("SELECT staff_name FROM staff_accounts WHERE id=2"),'更新联系人');
 assert.equal(await one("SELECT address_detail FROM stores WHERE id=10"),'更新后地址');
 assert.equal(await one("SELECT can_manage_store_subaccounts_v102('hq-fixture',10)"),false);checks+=6;
 assert.equal(await one("SELECT store_status FROM stores WHERE id=10"),'ARCHIVED');
 assert.equal(await one("SELECT count(*)::int FROM staff_accounts WHERE account_status<>'ARCHIVED' AND (id=(SELECT store_account_id FROM stores WHERE id=10) OR id IN (SELECT staff_account_id FROM store_subaccounts WHERE store_id=10))"),0);
 assert.deepEqual(await one("SELECT jsonb_agg(jsonb_build_array(id,auth_uid,phone) ORDER BY id) FROM staff_accounts"),bound);
 assert.deepEqual(await one("SELECT jsonb_agg(to_jsonb(s)) FROM stores s WHERE id=20"),otherStore);
 await assert.rejects(findStaffProfile(cu),{code:'ARCHIVED_ACCOUNT'});checks+=5;
 await db.exec("ROLLBACK");
 // Force failure at the second store after the first has already cascaded.
 await db.exec(`BEGIN;
 UPDATE store_subaccount_profile_changes SET state='COMPLETED' WHERE state='APPLYING';
 INSERT INTO distributor_store_assignments VALUES(900,20);
 CREATE FUNCTION fixture_abort_last() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'stop_last_store'; END$$;
 CREATE TRIGGER fixture_abort_last BEFORE UPDATE OF store_status ON stores FOR EACH ROW WHEN (OLD.id=20) EXECUTE FUNCTION fixture_abort_last();
 SAVEPOINT before_tree;`);
 const statuses=()=>one('SELECT jsonb_agg(jsonb_build_array(id,account_status) ORDER BY id) FROM staff_accounts');
 const initialStates=await statuses();
 await assert.rejects(db.exec("UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=900"),/stop_last_store/);
 await db.exec("ROLLBACK TO before_tree");
 assert.deepEqual(await statuses(),initialStates);
 assert.equal(await one("SELECT count(*)::int FROM stores WHERE store_status='ACTIVE' AND id IN(10,20)"),2);
 assert.deepEqual(await customerStates(),initialStatuses);checks++;
 await db.exec("DROP TRIGGER fixture_abort_last ON stores;UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=900");
 assert.equal(await one("SELECT count(*)::int FROM stores WHERE store_status='ARCHIVED' AND id IN(10,20)"),2);
 assert.equal(await one("SELECT count(*)::int FROM staff_accounts WHERE account_status<>'ARCHIVED' AND (id IN (2,3,900) OR id IN (SELECT staff_account_id FROM store_subaccounts WHERE store_id IN (10,20)))"),0);
 await assert.rejects(findStaffProfile(newUid),{code:'ARCHIVED_ACCOUNT'});
 await db.exec("UPDATE staff_accounts SET account_status='ACTIVE' WHERE id=900");
 assert.equal(await one("SELECT count(*)::int FROM stores WHERE store_status='ARCHIVED' AND id IN(10,20)"),2);
 assert.deepEqual(await customerStates(),Array(3).fill("ARCHIVED"));checks++;
 await db.exec("ROLLBACK");checks+=7;
 const check=(await db.query(r('database/cloudbase-console/113-readonly-verify.sql'))).rows[0];
 assert.ok(check.pending_guard&&!check.client_execute);assert.equal(Number(check.enabled_guards),7);checks++;
 for(const key of ['active_under_archived_brand','active_store_owners','active_store_children','hq_writable','scope_mismatches','child_managers'])assert.equal(Number(check[key]),0);checks+=7;

 await assert.rejects(db.query('UPDATE store_subaccounts SET store_id=20 WHERE staff_account_id=$1',[cs]),/IMMUTABLE/);checks++;
 assert.equal(await one("SELECT has_table_privilege('authenticated','store_subaccount_profile_changes','SELECT,INSERT,UPDATE,DELETE')"),false);assert.deepEqual(await one('SELECT jsonb_agg(to_jsonb(t)) FROM fixture_business t'),before);assert.deepEqual(await one('SELECT jsonb_agg(to_jsonb(f)) FROM fixture_teacher_face f'),faceBefore);checks++;
 console.log(JSON.stringify({ok:true,checks,authWrites,unlimitedProvedByFiveActiveChildren:true,businessHistoryUnchanged:true}));
 }finally{await db.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
