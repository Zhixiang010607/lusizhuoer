'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=p=>fs.readFileSync(p,'utf8'),sql=read('database/migrations/118_customer_transfer_roles.sql');
test('transfer-only migration preserves all existing write logic except explicit role expansion',()=>{
 assert.equal(sql,read('database/cloudbase-console/118-01-customer-transfer-roles.sql'));
 const old=read('database/migrations/115_customer_store_transfers.sql');
 let expected=old.slice(old.indexOf('CREATE FUNCTION public.transfer_customer_store_v115('),old.indexOf('REVOKE ALL ON FUNCTION public.guard_customer_order_store_v115()'));
 expected=expected.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION').replace("role_code IN ('store','distributor')","role_code IN ('store','distributor','hq','teacher')").replace("((actor.role_code='store' AND s.store_account_id=actor.id) OR (actor.role_code='distributor' AND actor.id=p_brand))","public.can_transfer_customer_v118(p_uid,(SELECT c.id FROM public.customers c WHERE c.customer_code=p_code),p_source,p_brand)");
 assert(sql.includes(expected));
 assert.doesNotMatch(sql,/CREATE(?: OR REPLACE)? FUNCTION public\.(?:guard_customer_order|reserve_|finalize_|review_|refresh_)/);
});
test('teacher transfer scope uses the exact existing maintenance relationship, independent of lookup access',()=>{
 const src=read('cloudfunctions/faceRecognition/index.js');const a=src.indexOf('function teacherBusinessAttributionSourceCondition('),b=src.indexOf('function customerStatusScope(',a);
 const predicate=vm.runInNewContext(src.slice(a,b)+'\nteacherCustomerAccessCondition',{sqlText:x=>"'"+x+"'"})({staffId:'ACTOR',teacherId:'TEACHER'},'c').replaceAll("'ACTOR'",'a.id').replaceAll("'TEACHER'",'t.id');
 assert(sql.includes(predicate));
 const service=read('cloudfunctions/faceRecognition/customer-transfer.js');
 assert.match(service,/public.can_transfer_customer_v118\(\$\{q\(uid\)\},c.id,s.id,x.distributor_id\)/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION public.can_transfer_customer_v118\(text,bigint,bigint,bigint\) TO service_role/);
});
