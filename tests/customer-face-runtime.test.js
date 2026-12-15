"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const factory=require('../cloudfunctions/faceRecognition/customer-face');
function fixture(options={}) {
 let current={id:'9',customer_status:'ACTIVE',customer_code:'C9',customer_name:'示例客户',created_store_id:'7',face_person_id:options.empty?null:'OLD',profile_photo_file_id:options.empty?null:'pg://bucket/old.jpg'};
 const saved=new Map(),calls=[],deleted=[];let actorReads=0,readFailure=false;
 const fail=(message,code)=>{throw Object.assign(new Error(message),{code});};
 const q=x=>"'"+String(x).replaceAll("'","''")+"'";
 const d={sqlText:q,fail,customerCode:e=>e.customerCode,requestKey:x=>x||'',
 activeCaller:async()=>{if(options.revoke&&++actorReads>1)fail('权限已撤销','FORBIDDEN');return {staffId:'5',uid:'qa',role:options.role||'store'};},
 scope:caller=>caller.role==='hq'?'':caller.role==='teacher'?" AND c.created_by_account_id = '5'::bigint":" AND c.created_store_id = 7",
 cleanImage:value=>{if(!value)fail('照片不能为空','BAD_IMAGE');return {base64:value,buffer:Buffer.from(value)};},
 required:()=> 'qa-group',faceClient:()=>({CreatePerson:async args=>{calls.push(['create',args]);if(options.noFaceId)return {};return {FaceId:'face'};}}),
 inspectFaceImage:async()=>{calls.push(['quality']);if(options.qualityError)fail('质量不通过','BAD_QUALITY');},inspectLiveness:async()=>{calls.push(['liveness']);},
 uploadPhoto:async(store,id)=>{calls.push(['upload']);return {reference:'pg://bucket/'+id+'.jpg'};},
 deletePhoto:async()=>deleted.push('photo'),deletePerson:async()=>deleted.push('person'),
 executeSql:async sql=>{
  calls.push(['sql',sql]);
  if(sql.includes('SELECT * FROM public.customer_face_enrollment_receipts')){if(readFailure)throw Error('read unavailable');const key=/client_request_id = '([^']+)'/.exec(sql)[1];return saved.has(key)?[saved.get(key)]:[];}
  if(sql.includes('SELECT c.id'))return options.forbidden?[]:[{...current}];
  if(sql.includes('WITH changed AS')){
   if(options.writeUnknown){readFailure=true;throw Error('write uncertain');}
   if(options.conflict){current.face_person_id='OTHER';return [];}
   const person=/SET face_person_id = '([^']+)'/.exec(sql)[1],photo=/profile_photo_file_id = '([^']+)'/.exec(sql)[1];
   const key=/SELECT id, '5'::bigint, '([^']+)'/.exec(sql)[1];
   current={...current,face_person_id:person,profile_photo_file_id:photo};
   saved.set(key,{actor_account_id:'5',image_sha256:crypto.createHash('sha256').update('image').digest('hex'),new_face_person_id:person,enrollment_kind:options.empty?'INITIAL':'REPLACE'});
   if(options.writeTransportError)throw Error('timeout after commit');return [saved.get(key)];
  }
  throw Error('Unexpected SQL');
 }};
 return {service:factory(d),d,calls,deleted,current:()=>current,event:()=>({customerCode:'C9',clientRequestId:'request_123',consent:true,imageBase64:'image',expectedFaceVersion:factory.version(current)})};
}
for(const empty of [true,false])test(empty?'missing customer photo enrolls face and photo atomically':'replacement changes current photo and face without deleting previous resources',async()=>{
 const f=fixture({empty}),r=await f.service.save(f.event());assert.equal(r.completed,true);assert.equal(r.replaced,!empty);assert.notEqual(f.current().face_person_id,'OLD');assert.match(f.current().profile_photo_file_id,/CF-/);assert.deepEqual(f.deleted,[]);
 const write=f.calls.find(x=>x[0]==='sql'&&x[1].includes('WITH changed AS'))[1];assert.match(write,/INSERT INTO public.customer_face_enrollment_receipts/);assert.match(write,/COALESCE\(c.face_person_id, ''\)/);assert.match(write,/COALESCE\(c.profile_photo_file_id, ''\)/);assert.match(write,/actor.account_status = 'ACTIVE'/);assert.doesNotMatch(write,/recharge_records|verification_records|customer_product_balances/);
});
test('same request replay performs no second face/storage write',async()=>{const f=fixture(),e=f.event();await f.service.save(e);const n=f.calls.length;assert.equal((await f.service.save(e)).idempotentReplay,true);assert.ok(f.calls.slice(n).every(x=>x[0]==='sql'));});
test('same request with another image is rejected',async()=>{const f=fixture(),e=f.event();await f.service.save(e);await assert.rejects(f.service.save({...e,imageBase64:'another'}),{code:'FACE_REQUEST_CONFLICT'});});
test('consent and expected current version are required before external writes',async()=>{for(const extra of [{consent:false},{expectedFaceVersion:'stale'},{imageBase64:''}]){const f=fixture();await assert.rejects(f.service.save({...f.event(),...extra}));assert.ok(!f.calls.some(x=>x[0]==='create'));}});
test('quality rejection retains the previous customer face and photo',async()=>{const f=fixture({qualityError:true});await assert.rejects(f.service.save(f.event()),{code:'BAD_QUALITY'});assert.equal(f.current().face_person_id,'OLD');assert.deepEqual(f.deleted,[]);});
test('failed new person enrollment cleans only its own attempt',async()=>{const f=fixture({noFaceId:true});await assert.rejects(f.service.save(f.event()),{code:'FACE_ENROLLMENT_INCOMPLETE'});assert.deepEqual(f.deleted,['person']);assert.equal(f.current().face_person_id,'OLD');});
test('write transport timeout after commit recovers from immutable completion receipt',async()=>{const f=fixture({writeTransportError:true});assert.equal((await f.service.save(f.event())).completed,true);assert.deepEqual(f.deleted,[]);});
test('unknown database result retains new resources and asks for receipt verification',async()=>{const f=fixture({writeUnknown:true});await assert.rejects(f.service.save(f.event()),{code:'FACE_SAVE_RESULT_UNCERTAIN'});assert.deepEqual(f.deleted,[]);});
test('competing update never overwrites the winner',async()=>{const f=fixture({conflict:true});await assert.rejects(f.service.save(f.event()),{code:'FACE_PROFILE_CHANGED'});assert.equal(f.current().face_person_id,'OTHER');assert.deepEqual(f.deleted,['photo','person']);});
test('permission is rechecked after face processing and before any customer write',async()=>{const f=fixture({revoke:true});await assert.rejects(f.service.save(f.event()),{code:'FORBIDDEN'});assert.equal(f.current().face_person_id,'OLD');assert.deepEqual(f.deleted,['photo','person']);});
test('unrelated lookup-only teacher has no write target',async()=>{const f=fixture({role:'teacher',forbidden:true});await assert.rejects(f.service.save(f.event()),{code:'CUSTOMER_NOT_FOUND'});assert.ok(!f.calls.some(x=>x[0]==='create'));});
test('current photo metadata reports missing normally and returns only an opaque version',async()=>{const f=fixture({empty:true});const r=await f.service.get({customerCode:'C9'});assert.equal(r.hasProfilePhoto,false);assert.equal(r.enrolled,false);assert.match(r.faceVersion,/^[0-9a-f]{64}$/);assert.equal(r.facePersonId,undefined);assert.equal(r.photoReference,undefined);});

test('a malformed database acknowledgement keeps resources until an authoritative receipt is available',async()=>{
 const f=fixture();const original=f.d.executeSql;f.d.executeSql=async sql=>sql.includes('WITH changed AS')?null:original(sql);
 await assert.rejects(f.service.save(f.event()),{code:'FACE_SAVE_RESULT_UNCERTAIN'});
 assert.equal(f.current().face_person_id,'OLD');assert.deepEqual(f.deleted,[]);
});

test('identical in-flight requests return one committed result and retain only the winning resources',async()=>{
 const f=fixture(),base=f.d.executeSql;let writes=0;
 f.d.executeSql=async sql=>sql.includes('WITH changed AS')&&++writes===2?[]:base(sql);
 const e=f.event(),results=await Promise.all([f.service.save(e),f.service.save(e)]);
 assert(results.every(r=>r.completed===true));assert.equal(results.filter(r=>r.idempotentReplay===true).length,1);
 assert.equal(f.deleted.length,2);assert.equal((await f.service.get(e)).requestCompleted,true);
});
