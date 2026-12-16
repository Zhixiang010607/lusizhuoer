'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');
test('subaccount transfer migration replaces only the shared source-store authorization function',()=>{
 const old=read('database/migrations/118_customer_transfer_roles.sql'),sql=read('database/migrations/119_customer_transfer_subaccounts.sql');
 assert.equal(sql,read('database/cloudbase-console/119-01-customer-transfer-subaccounts.sql'));
 const expected=old.slice(old.indexOf('CREATE FUNCTION public.can_transfer_customer_v118('),old.indexOf('CREATE OR REPLACE FUNCTION public.transfer_customer_store_v115(')).replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION').replace("OR (a.role_code='store' AND s.store_account_id=a.id)","OR (a.role_code='store' AND EXISTS(SELECT 1 FROM public.store_account_bindings_v102 binding\n   WHERE binding.staff_account_id=a.id AND binding.store_id=p_source))");
 assert(sql.includes(expected));
 assert.equal((sql.match(/CREATE OR REPLACE FUNCTION/g)||[]).length,1);
 assert.doesNotMatch(sql,/ALTER TABLE|INSERT INTO|UPDATE public|DELETE FROM|CREATE TRIGGER|CREATE OR REPLACE FUNCTION public.transfer_customer_store_v115/);
});
