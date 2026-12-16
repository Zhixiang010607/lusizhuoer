"use strict";
// Runs only within verify-distributor-scope-db's disposable loopback database.
module.exports=async function({query,one,check,db,pool,brandId,otherBrandId,faceFor}){
 const prefix='SQL118 ';
 const c=(name,a,b)=>check(prefix+name,a,b);
 await query("INSERT INTO customers(id,customer_code,customer_name,created_store_id,created_by_account_id) VALUES(118001,'MOVE118-OWN','老师本人建档',2,11),(118002,'MOVE118-OTHER','无关系客户',2,1),(118003,'MOVE118-FOREIGN','其他品牌客户',4,11)");
 const call=(uid,code='MOVE118-OWN',target=1,source=2,brand=brandId,request='move_118_request_0001',revision=0)=>db.query('SELECT transfer_customer_store_v115($1,$2,$3,$4,$5,$6,$7) AS result',[uid,code,source,target,brand,revision,request]).then(r=>r.rows[0].result);
 const atomic=async(name,setup,run)=>{await db.query('BEGIN');try{await setup();await run();}finally{await db.query('ROLLBACK');}};
 for(const uid of ['qa-hq','qa-teacher1','qa-store2','child-b']){
  const result=await faceFor(uid).exports.main({action:'getCustomerTransferContext',customerCode:'MOVE118-OWN'});
  c(uid+' same brand targets',result.stores.map(s=>s.id),['1']);
  await atomic(uid+' moves',async()=>{},async()=>{
   c(uid+' completion',await call(uid),'COMPLETED');
   c(uid+' duplicate replay',await call(uid),'COMPLETED');
   const row=(await db.query("SELECT a.staff_name,h.actor_name,a.role_code,h.actor_role,h.actor_id::text,h.from_store_id::text,h.to_store_id::text FROM customer_store_transfers h JOIN staff_accounts a ON a.id=h.actor_id WHERE h.customer_id=118001")).rows;
   c(uid+' audit count',row.length,1);c(uid+' audit role',row[0].actor_role,row[0].role_code);c(uid+' audit name',row[0].actor_name,row[0].staff_name);
   if(uid==='child-b')c('child actual actor retained',row[0].actor_id,'8002');
   c(uid+' origin and destination',[row[0].from_store_id,row[0].to_store_id],['2','1']);
   c(uid+' original identity',Object.values((await db.query('SELECT id::text,created_by_account_id::text FROM customers WHERE id=118001')).rows[0]),['118001','11']);
  });
 }
 for(const uid of ['qa-hq','qa-teacher1','child-b']){
  for(const target of [3,4,5,999])await atomic('invalid scope',async()=>{},async()=>c(uid+' target '+target,await call(uid,undefined,target),'DENIED'));
  await atomic('foreign brand',async()=>{},async()=>c(uid+' forged brand',await call(uid,undefined,1,2,otherBrandId),'DENIED'));
  await atomic('no brand',async()=>{},async()=>{await db.query("UPDATE customers SET created_store_id=3 WHERE id=118001");c(uid+' standalone store',await call(uid,undefined,1,3),'DENIED');});
  await atomic('archived customer',async()=>{await db.query("UPDATE customers SET customer_status='ARCHIVED' WHERE id=118001")},async()=>c(uid+' archived customer',await call(uid),'CHANGED'));
  await atomic('archived source',async()=>{await db.query("UPDATE stores SET store_status='ARCHIVED' WHERE id=2")},async()=>c(uid+' archived source',await call(uid),'DENIED'));
  await atomic('stale revision',async()=>{},async()=>c(uid+' stale revision',await call(uid,undefined,1,2,brandId,'move_118_stale_0001',1),'CHANGED'));
  await atomic('active qualification',async()=>{await db.query("INSERT INTO verification_ble_qualifications(id,submitted_by_account_id,store_id,customer_id) VALUES(118001,11,2,118001)")},async()=>c(uid+' checkout blocks',await call(uid),'BUSY'));
 }
 for(const uid of ['qa-teacher2','child-a','free','third'])await atomic('denied role',async()=>{},async()=>c(uid+' cannot move',await call(uid),'DENIED'));
 await atomic('unrelated teacher',async()=>{},async()=>c('teacher lookup only denied',await call('qa-teacher1','MOVE118-OTHER'),'DENIED'));
 await atomic('teacher profile inactive',async()=>{await db.query("UPDATE teachers SET teacher_status='ARCHIVED' WHERE staff_account_id=11")},async()=>c('inactive teacher profile',await call('qa-teacher1'),'DENIED'));
 await atomic('teacher account inactive',async()=>{await db.query("UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=11")},async()=>c('inactive teacher login',await call('qa-teacher1'),'DENIED'));
 await atomic('approved business relationship',async()=>{
  await db.query("INSERT INTO recharge_records(id,recharge_code,recharge_type,store_id,customer_id,product_id,teacher_id,unit_count,record_status,submitted_by_account_id,submitted_at,idempotency_key) VALUES(118002,'RC-MOVE118','NEW',2,118002,1,1,1,'PENDING',3,now(),'RC-MOVE118')");
 },async()=>{
  c('pending business does not grant transfer',await call('qa-teacher1','MOVE118-OTHER'),'DENIED');
  await db.query("SELECT * FROM review_order_application('RECHARGE',118002,1,'APPROVED','fixture')");
  c('approved trusted business grants teacher transfer',await call('qa-teacher1','MOVE118-OTHER'),'COMPLETED');
  c('approved order keeps original store',Object.values((await db.query('SELECT store_id::text,teacher_id::text,submitted_by_account_id::text FROM recharge_records WHERE id=118002')).rows[0]),['2','1','3']);
 });
 await atomic('archived child',async()=>{await db.query("UPDATE staff_accounts SET account_status='ARCHIVED' WHERE id=8002")},async()=>c('archived child denied',await call('child-b'),'DENIED'));
 await atomic('child wrong source',async()=>{},async()=>c('child cannot forge other source',await call('child-b',undefined,2,1),'DENIED'));
 c('client helper inaccessible',await one("SELECT has_function_privilege('authenticated','can_transfer_customer_v118(text,bigint,bigint,bigint)','EXECUTE') OR has_function_privilege('anon','can_transfer_customer_v118(text,bigint,bigint,bigint)','EXECUTE')"),false);
 const concurrent=await Promise.all(Array.from({length:8},(_,i)=>pool.query("SELECT transfer_customer_store_v115($1,'MOVE118-OWN',2,1,$2,0,$3) AS result",[['qa-hq','qa-teacher1','child-b','qa-store2'][i%4],brandId,'move_118_race_'+i+'000']).then(r=>r.rows[0].result)));
 c('HQ teacher competition one winner',concurrent.filter(x=>x==='COMPLETED').length,1);
 c('HQ teacher competition one audit',await one('SELECT count(*)::int FROM customer_store_transfers WHERE customer_id=118001'),1);
 await query('DELETE FROM customer_store_transfers WHERE customer_id BETWEEN 118001 AND 118003');
 await query('DELETE FROM customers WHERE id BETWEEN 118001 AND 118003');
};
