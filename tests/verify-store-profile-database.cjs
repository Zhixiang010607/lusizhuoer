"use strict";
// Synthetic in-memory PostgreSQL + actual service. Never connects to production.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
async function main(){
 const {PGlite}=require(path.resolve(process.argv[2]));const db=new PGlite();let checks=0,authWrites=0,mode="",dropSql="";
 const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
 try{
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
 CREATE TABLE staff_accounts(id bigint primary key,auth_uid text unique,phone char(11) unique,staff_name text,role_code text,account_status text,updated_at timestamptz default now());
 CREATE TABLE stores(id bigint primary key,store_code text unique,store_account_id bigint unique references staff_accounts(id),store_name text,province text,city text,district text,address_detail text,store_status text,updated_at timestamptz default now());
 CREATE TABLE store_contacts(id bigint primary key,store_id bigint references stores(id),contact_name text,contact_phone char(11),contact_status text,is_primary boolean,updated_at timestamptz default now());
 INSERT INTO staff_accounts VALUES(1,'hq-test','13900000001','总部','hq','ACTIVE'),(2,'store-test','13900000002','门店联系人','store','ACTIVE'),(3,'teacher-test','13900000003','老师','teacher','ACTIVE'),(4,'hq-other','13900000004','其他总部','hq','ACTIVE');
 INSERT INTO stores VALUES(10,'STORE-TEST',2,'示例门店','广东省','广州市','天河区','示例地址','ACTIVE');
 INSERT INTO store_contacts VALUES(20,10,'门店联系人','13900000002','ACTIVE',true);
 CREATE TABLE fixture_history(store_id bigint,account_id bigint,balance int,units int,uid text);INSERT INTO fixture_history VALUES(10,2,500,35,'store-test');`);
 const sql=read("database/migrations/101_store_profile_edit.sql");assert.equal(sql,read("database/cloudbase-console/101-01-store-profile-edit.sql"));
 await db.exec(sql);checks++;
 const one=async(s,args=[])=>Object.values((await db.query(s,args)).rows[0])[0];
 const accounts=new Map([['store-test',{Uid:'store-test',Phone:'13900000002',Name:'staff_13900000002',UserStatus:'ACTIVE',Password:'unchanged-fixture'}]]);
 const executeSql=async s=>{const r=await db.query(s);if(dropSql && s.includes(dropSql)){dropSql="";throw Error("fixture acknowledgement lost");}return r.rows;};
 const service=require("../cloudfunctions/staffAccount/store-profile").createStoreProfiles({executeSql,sqlText:s=>"'"+String(s).replace(/'/g,"''")+"'",numericId:v=>{assert.match(String(v),/^\d+$/);return Number(v);},manager:()=>({user:{
  async describeUserList({uidList,phone,name}){if(mode==='lookup-fail')throw Error('fixture lookup offline');return {Data:{UserList:[...accounts.values()].filter(u=>uidList?uidList.includes(u.Uid):name?u.Name===name:u.Phone===phone.replace(/^\+86/,''))}};},
  async modifyUser(v){authWrites++;assert.deepEqual(Object.keys(v).sort(),['name','phone','uid']);if(mode==='before-write')throw Error('fixture timeout before write');const u=accounts.get(v.uid);u.Phone=v.phone;u.Name=v.name;if(mode==='after-write')throw Error('fixture reply lost after write');return {Data:{Success:true}};}
 }})});
 const hq={uid:'hq-test',profile:{role:'hq'}},call=(action,event={},caller=hq)=>service.handle(action,caller,{storeId:10,...event});
 let p=await call('getStoreEditableProfile');const initial=p.profile;
 const input=(p,phone=p.profile.contactPhone)=>({revision:p.revision,storeName:p.profile.storeName,province:p.profile.province,city:p.profile.city,district:p.profile.district,addressDetail:p.profile.addressDetail,contactName:p.profile.contactName,contactPhone:phone,confirmPhoneChange:true});
 for(const role of ['store','teacher']){await assert.rejects(call('getStoreEditableProfile',{}, {uid:role+'-test',profile:{role}}),/仅在职总部/);checks++;}
 await assert.rejects(one("SELECT change_store_profile_v110('teacher-test',10,'forged_req_1','PREPARE','', '{}')"),/STORE_EDIT_HQ_ONLY/);checks++;
 const before=await one("SELECT jsonb_agg(to_jsonb(h)) FROM fixture_history h");
 let result=await call('saveStoreProfile',{...input(p),storeName:'新门店名称',contactName:'新联系人',addressDetail:'新地址',clientRequestId:'basic_request_1'});
 assert.equal(result.completed,true);assert.equal(result.profile.storeName,'新门店名称');assert.equal(authWrites,0);checks++;
 result=await call('saveStoreProfile',{...input(p),storeName:'新门店名称',contactName:'新联系人',addressDetail:'新地址',clientRequestId:'basic_request_1'});assert.equal(result.completed,true);assert.equal(authWrites,0);checks++;
 await assert.rejects(call('saveStoreProfile',{...input(p),clientRequestId:'stale_request_1'}),/资料已被更新/);checks++;
 p=await call('getStoreEditableProfile');await assert.rejects(call('saveStoreProfile',{...input(p,'13900000003'),clientRequestId:'used_business_1'}),/已被占用/);checks++;
 accounts.set('blocked-orphan',{Uid:'blocked-orphan',Phone:'13900000006',Name:'orphan',UserStatus:'BLOCKED'});
 await assert.rejects(call('saveStoreProfile',{...input(p,'13900000006'),clientRequestId:'used_auth_1'}),/已被占用/);assert.equal(authWrites,0);assert.equal((await call('getStoreEditableProfile')).pending,null);checks++;
 accounts.set('name-orphan',{Uid:'name-orphan',Phone:'',Name:'staff_13900000007',UserStatus:'BLOCKED'});
 await assert.rejects(call('saveStoreProfile',{...input(p,'13900000007'),clientRequestId:'used_username_1'}),/已被占用/);checks++;
 await assert.rejects(call('saveStoreProfile',{...input(p,'13900000005'),confirmPhoneChange:false,clientRequestId:'unconfirmed_1'}));assert.equal(authWrites,0);checks++;
 mode='after-write';result=await call('saveStoreProfile',{...input(p,'13900000005'),clientRequestId:'phone_change_1'});mode='';
 assert.equal(result.completed,true);assert.equal(result.profile.authUid,initial.authUid);assert.equal(result.profile.storeId,initial.storeId);assert.equal(result.profile.accountId,initial.accountId);assert.equal(result.profile.storeCode,initial.storeCode);assert.equal(authWrites,1);
 assert.equal(accounts.get('store-test').Name,'staff_13900000005');assert.equal(accounts.get('store-test').Password,'unchanged-fixture');checks++;
 result=await call('recoverStoreProfileChange',{clientRequestId:'phone_change_1'});assert.equal(result.completed,true);assert.equal(authWrites,1);checks++;
 p=await call('getStoreEditableProfile');mode='before-write';result=await call('saveStoreProfile',{...input(p,'13900000008'),clientRequestId:'pending_phone_1'});mode='';assert.equal(result.pendingResult,true);assert.equal(result.pending.actorName,'总部');assert.equal(authWrites,2);checks++;
 result=await call('recoverStoreProfileChange',{clientRequestId:'pending_phone_1'});assert.equal(result.pendingResult,true);assert.equal(result.pending.actorName,'总部');assert.equal(authWrites,2);checks++;
 await assert.rejects(call('saveStoreProfile',{...input(p),clientRequestId:'parallel_edit_1'}),/保存尚待核对/);checks++;
 await assert.rejects(db.query("UPDATE stores SET store_name='racing' WHERE id=10"),/STORE_EDIT_PENDING/);checks++;
 await assert.rejects(db.query("UPDATE staff_accounts SET phone='13900000008' WHERE id=3"),/STORE_EDIT_PENDING/);checks++;
 await assert.rejects(db.query("UPDATE store_contacts SET contact_name='racing' WHERE id=20"),/STORE_EDIT_PENDING/);checks++;
 // Existing status writes are permitted; neither Auth nor PG status is reset.
 await db.query("UPDATE stores SET store_status='ARCHIVED' WHERE id=10");await db.query("UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=2");accounts.get('store-test').UserStatus='BLOCKED';
 accounts.get('store-test').Phone='13900000008';accounts.get('store-test').Name='staff_13900000008';
 dropSql="'COMPLETE'";await assert.rejects(call('recoverStoreProfileChange',{clientRequestId:'pending_phone_1'}));
 result=await call('recoverStoreProfileChange',{clientRequestId:'pending_phone_1'});assert.equal(result.completed,true);assert.equal(authWrites,2);assert.equal(await one("SELECT account_status FROM staff_accounts WHERE id=2"),'ARCHIVED');assert.equal(accounts.get('store-test').UserStatus,'BLOCKED');checks++;
 p=await call('getStoreEditableProfile');
 await assert.rejects(call('saveStoreProfile',{...input(p,'13900000009'),clientRequestId:'archived_phone_1'}),/非活跃状态，无法修改/);
 assert.equal(authWrites,2);assert.equal(accounts.get('store-test').UserStatus,'BLOCKED');checks++;
 assert.deepEqual(await one("SELECT jsonb_agg(to_jsonb(h)) FROM fixture_history h"),before);checks++;
 for(const privilege of ['SELECT','INSERT','UPDATE','DELETE']) {assert.equal(await one(`SELECT has_table_privilege('authenticated','store_profile_changes','${privilege}')`),false);checks++;}
 assert.equal(await one("SELECT has_function_privilege('authenticated','change_store_profile_v110(text,bigint,text,text,text,jsonb,jsonb)','EXECUTE')"),false);checks++;
 console.log(JSON.stringify({ok:true,checks,authWrites,scope:'synthetic PostgreSQL and Auth only; UID/password/history/status preserved'}));
 }finally{await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
