"use strict";
// Isolated PostgreSQL/WASM integration; all identities and photos are synthetic.
const { PGlite } = require("@electric-sql/pglite");
const fs = require("node:fs"), vm = require("node:vm"), path = require("node:path"), assert = require("node:assert/strict"), crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(root,p),"utf8");
async function main() {
 const db = new PGlite(); let checks=0;
 try {
  await db.exec(`CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
   CREATE TABLE staff_accounts(id bigserial primary key,auth_uid text unique,phone text unique,staff_name text,role_code text,account_status text);
   CREATE TABLE teachers(id bigserial primary key,staff_account_id bigint unique references staff_accounts(id),teacher_code text unique,teacher_name text,teacher_status text);
   CREATE TABLE teacher_attendance_records(id bigserial primary key,teacher_id bigint,staff_account_id bigint,attendance_date date,attendance_type text,attendance_method text,checked_in_at timestamptz,created_at timestamptz);
   INSERT INTO staff_accounts(auth_uid,phone,staff_name,role_code,account_status) VALUES
    ('hq-fixture','13900000001','总部示例','hq','ACTIVE'),('teacher-fixture','13900000002','老师示例','teacher','ACTIVE'),('store-fixture','13900000003','门店示例','store','ACTIVE');
   INSERT INTO teachers(staff_account_id,teacher_code,teacher_name,teacher_status) VALUES(2,'T-FIXTURE','老师示例','ACTIVE');`);
  const profileSql = read("database/migrations/075_teacher_attendance.sql");
  const table = profileSql.match(/CREATE TABLE IF NOT EXISTS public\.teacher_attendance_face_profiles[\s\S]*?\n\);/)[0];
  await db.exec(table);
  await db.exec(read("database/cloudbase-console/082-01-teacher-attendance-face-replacement.sql"));
  if(process.argv.includes("--console")) {
    await db.exec(read("database/cloudbase-console/100-01-teacher-self-face.sql"));
    await db.exec(read("database/cloudbase-console/100-02-teacher-face-attendance-guard.sql"));
  } else await db.exec(read("database/migrations/100_teacher_self_face.sql"));
  await db.exec("CREATE TRIGGER attendance_test BEFORE INSERT OR UPDATE OR DELETE ON teacher_attendance_records FOR EACH ROW EXECUTE FUNCTION enforce_teacher_attendance_insert_v78()");
  const grants = (await db.query("SELECT has_table_privilege('service_role','teacher_face_enrollment_receipts','UPDATE') OR has_table_privilege('service_role','teacher_face_enrollment_receipts','DELETE') OR has_table_privilege('service_role','teacher_face_enrollment_receipts','TRUNCATE') AS extra, has_table_privilege('authenticated','teacher_face_enrollment_receipts','SELECT') AS exposed")).rows[0];
  assert.equal(grants.extra,false);checks++;assert.equal(grants.exposed,false);checks++;
  let uid="hq-fixture", faceCalls=0, signed=0, removed=0, inject="";
  const auths=new Map();
  const manager={user:{
   async describeUserList({phone}) {return {Data:{UserList:[...auths.values()].filter(a=>phone.replace(/\D/g,"").endsWith(a.Phone))}};},
   async createUser(v) { const a={Uid:"created-teacher-fixture",Phone:v.phone,NickName:v.nickName,Description:v.description,UserStatus:v.userStatus};auths.set(a.Uid,a);return{Data:{Uid:a.Uid}};}
  },database:{async executePGSql({Sql}) {
   if(inject==="before"&&Sql.includes("INSERT INTO public.teacher_face_enrollment_receipts")){inject="";throw new Error("synthetic transport failure");}
   const r=await db.query(Sql);
   if(inject==="after"&&Sql.includes("INSERT INTO public.teacher_face_enrollment_receipts")){inject="";throw new Error("synthetic reply lost after commit");}
   const columns=r.fields.map(f=>f.name);return {Columns:columns,Rows:r.rows.map(row=>columns.map(k=>row[k]))};
  }},storage:{async uploadObject(){return{};},async deleteObject(){removed++;},async signObject({bucketId,objectName}){signed++;return{signedURL:`/v1/storages/object/sign/${bucketId}/${objectName}?token=fixture%2Btoken`};}}};
  class Face {async DetectFace(){faceCalls++;return {FaceInfos:[{Width:300,Height:300,FaceQualityInfo:{Score:99},FaceAttributesInfo:{EyeOpen:true}}]};}async CreatePerson({PersonId}){return{FaceId:`F-${PersonId}`,RequestId:"fixture"};}async DeletePerson(){removed++;}}
  const sandbox={exports:{},Buffer,URL,console:{error(){}},process:{env:{CLOUDBASE_ENV_ID:"fixture",CLOUDBASE_APIKEY:"fixture",FACE_SECRET_ID:"fixture",FACE_SECRET_KEY:"fixture",FACE_GROUP_ID:"fixture"}},require(n){
   if(n==="node:crypto")return crypto;
   if(n==="@cloudbase/node-sdk")return {init:()=>({auth:()=>({getUserInfo:()=>({uid})})})};
   if(n==="@cloudbase/manager-node")return{init:()=>manager};
   if(n==="tencentcloud-sdk-nodejs")return{iai:{v20200303:{Client:Face}}};
   if(n==="./teacher-face")return require("../cloudfunctions/teacherCreate/teacher-face");
   throw new Error(n);
  }};
  vm.runInNewContext(read("cloudfunctions/teacherCreate/index.js"),sandbox);
  const call=event=>sandbox.exports.main(event), row=async sql=>(await db.query(sql)).rows[0];
  const created=await call({action:"createTeacherAccount",staffName:"新老师示例",phone:"13900000004",initialPassword:"Aa1!fixture",clientRequestId:"new_account_fixture"});
  assert.equal(created.ok,true,created.message);assert.equal(created.attendanceFaceEnrolled,false);assert.equal(created.proof.attendanceFaceStatus,"NOT_ENROLLED");assert.equal(faceCalls,0);checks++;
  assert.equal((await call({action:"recoverTeacherAccountCreation",phone:"13900000004",clientRequestId:"new_account_fixture"})).teacherId,created.teacherId);checks++;
  uid="created-teacher-fixture";
  assert.equal((await call({action:"getTeacherFaceProfile"})).enrolled,false);assert.equal(signed,0);checks++;
  assert.equal((await call({action:"saveOwnTeacherFace",consent:false})).code,"CONSENT_REQUIRED");checks++;
  const save=(key,image="AQ==")=>call({action:"saveOwnTeacherFace",consent:true,imageBase64:image,clientRequestId:key});
  assert.equal((await save("initial_face_fixture")).ok,true);
  const first=await row(`SELECT * FROM teacher_attendance_face_profiles WHERE teacher_id=${created.teacherId}`);
  assert.ok(first.profile_photo_file_id.startsWith("pg://customer-photos/attendance-teachers/"));checks++;
  assert.equal((await save("initial_face_fixture")).idempotent,true);assert.equal(faceCalls,1);checks++;
  assert.equal((await save("initial_face_fixture","Ag==")).code,"FACE_REQUEST_CONFLICT");assert.equal(faceCalls,1);checks++;
  assert.equal((await save("replacement_fixture","Aw==")).ok,true);
  const second=await row(`SELECT * FROM teacher_attendance_face_profiles WHERE teacher_id=${created.teacherId}`);
  assert.notEqual(first.face_person_id,second.face_person_id);assert.equal(second.replacement_count,1);assert.equal(removed,0);checks++;
  inject="after";assert.equal((await save("lost_reply_fixture","BA==")).ok,true);assert.equal((await row("SELECT count(*) n FROM teacher_face_enrollment_receipts")).n,3);checks++;
  const beforeFailure=await row(`SELECT face_person_id FROM teacher_attendance_face_profiles WHERE teacher_id=${created.teacherId}`);
  inject="before";assert.equal((await save("uncertain_fixture","BQ==")).code,"FACE_SAVE_RESULT_UNCERTAIN");
  assert.deepEqual(await row(`SELECT face_person_id FROM teacher_attendance_face_profiles WHERE teacher_id=${created.teacherId}`),beforeFailure);assert.equal(removed,0);checks++;
  assert.equal((await call({action:"getTeacherFaceProfile",clientRequestId:"lost_reply_fixture"})).requestCompleted,true);checks++;
  uid="teacher-fixture";const signedBefore=signed;
  assert.equal((await call({action:"getTeacherFaceProfile",teacherId:created.teacherId})).code,"FORBIDDEN");
  assert.equal((await call({action:"saveOwnTeacherFace",teacherId:created.teacherId})).code,"FORBIDDEN");assert.equal(signed,signedBefore);checks++;
  uid="store-fixture";assert.equal((await call({action:"getTeacherFaceProfile",teacherId:created.teacherId})).code,"FORBIDDEN");checks++;
  uid="hq-fixture";const hq=await call({action:"getTeacherFaceProfile",teacherId:created.teacherId});assert.equal(hq.enrolled,true);assert.equal(hq.expiresIn,120);assert.ok(hq.photoUrl);checks++;
  await assert.rejects(db.query("UPDATE teacher_face_enrollment_receipts SET image_sha256=repeat('b',64)"));checks++;
  const punch=(teacher,staff,kind)=>db.query(`INSERT INTO teacher_attendance_records(teacher_id,staff_account_id,attendance_date,attendance_type,attendance_method) VALUES(${teacher},${staff},(CLOCK_TIMESTAMP() AT TIME ZONE 'Asia/Shanghai')::date,'${kind}','PHOTO')`);
  await assert.rejects(punch(1,2,"CLOCK_IN"),/请先录入人脸/);checks++;
  await assert.rejects(punch(created.teacherId,2,"CLOCK_IN"));checks++;
  const account=(await row(`SELECT staff_account_id FROM teachers WHERE id=${created.teacherId}`)).staff_account_id;
  await assert.rejects(punch(created.teacherId,account,"CLOCK_OUT"));await punch(created.teacherId,account,"CLOCK_IN");await new Promise(resolve=>setTimeout(resolve,20));await punch(created.teacherId,account,"CLOCK_OUT");checks++;
  await assert.rejects(db.query("DELETE FROM teacher_attendance_records"));checks++;
  await db.exec(`UPDATE teachers SET teacher_status='ARCHIVED' WHERE id=${created.teacherId}`);
  assert.equal((await call({action:"replaceTeacherAttendanceFace",teacherId:created.teacherId,consent:true,clientRequestId:"archived_fixture",imageBase64:"Bg=="})).code,"ARCHIVED");checks++;
  console.log(JSON.stringify({ok:true,checks,scope:"isolated PostgreSQL + actual teacherCreate runtime; no production accounts/photos"}));
 } finally {await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
