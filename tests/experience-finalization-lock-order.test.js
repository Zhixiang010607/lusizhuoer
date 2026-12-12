'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const read=p=>fs.readFileSync(p,'utf8'),old=read('database/cloudbase-console/107-01-experience-without-face.sql'),fixed=read('database/cloudbase-console/108-01-experience-finalization-lock-order.sql');
function body(s){const a=s.indexOf('FUNCTION public.finalize_experience_without_face_v107(');return s.slice(s.indexOf('AS $$',a)+5,s.indexOf('END $$;',a)+4);}
test('108 changes only project/customer lock ordering while preserving the entire finalization contract',()=>{
 const lock="  PERFORM pg_advisory_xact_lock(hashtext('BLE_EXPERIENCE:' || qualification.teacher_id::TEXT || ':' || qualification.product_id::TEXT));\n";
 const expected=body(old).replace(lock,'').replace('  PERFORM 1 FROM public.stores WHERE id = qualification.store_id',lock+'  PERFORM 1 FROM public.stores WHERE id = qualification.store_id').replace("AND customer_status = 'ACTIVE' FOR SHARE;","AND customer_status = 'ACTIVE' FOR UPDATE;");
 assert.equal(body(fixed),expected);assert.ok(body(fixed).indexOf(lock)<body(fixed).indexOf('PERFORM 1 FROM public.customers'));
});
test('108 is standalone, version-gated and mirrored to the canonical migration',()=>{
 assert.equal(fixed,read('database/migrations/108_experience_finalization_lock_order.sql'));
 for(const s of [old,fixed])assert.ok(fixed.includes(crypto.createHash('md5').update(body(s)).digest('hex')));
 assert.match(fixed,/108 finalizer baseline mismatch/);assert.match(fixed,/BEGIN;/);assert.match(fixed,/COMMIT;/);
 assert.doesNotMatch(fixed,/UPDATE public\.(?:customers|staff_accounts|stores) SET|ALTER TABLE/);
});
test('optional rollback restores precisely the previously deployed finalizer body',()=>{
 assert.equal(body(read('database/cloudbase-console/108-02-rollback-experience-finalization-lock-order.sql')),body(old));
});
