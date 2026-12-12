'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const migration=fs.readFileSync(path.join(root,'database/migrations/110_two_letter_ble_device_prefix.sql'),'utf8');
const consoleSql=fs.readFileSync(path.join(root,'database/cloudbase-console/110-01-two-letter-ble-device-prefix.sql'),'utf8');
test('110 changes only the serial constraint and is identical to the standalone console SQL',()=>{
 assert.equal(migration,consoleSql);
 assert.doesNotMatch(migration,/CREATE (?:OR REPLACE )?FUNCTION|UPDATE public\.|DELETE FROM|TRUNCATE|CASCADE/i);
 assert.equal((migration.match(/ALTER TABLE/g)||[]).length,2);
});
test('110 executes against real PostgreSQL semantics, preserving rows and existing unit checks',async()=>{
 const {PGlite}=require(path.join(root,'.codex-private/review-sms-activation-20261128/isolated-deps/node_modules/@electric-sql/pglite'));
 const db=new PGlite();
 try {
  await db.exec(`CREATE TABLE public.verification_ble_authorizations(id serial primary key,qr_sn text NOT NULL,device_id text NOT NULL,unit_count int CHECK(unit_count BETWEEN 1 AND 9),CONSTRAINT verification_ble_authorizations_qr_sn_check CHECK(qr_sn ~ '^(NCM[0-9A-F]{11}|LA[0-9A-F]{12})$')); INSERT INTO public.verification_ble_authorizations(qr_sn,device_id,unit_count) VALUES('LA001122334455','LA001122334455',2),('NCM00112233445','NCM00112233445',9); CREATE FUNCTION public.synthetic_unchanged() RETURNS int LANGUAGE sql AS 'SELECT 1';`);
  const before=(await db.query('SELECT * FROM public.verification_ble_authorizations ORDER BY id')).rows;
  const functionBefore=(await db.query("SELECT pg_get_functiondef('public.synthetic_unchanged()'::regprocedure) AS definition")).rows;
  await db.exec(migration);
  assert.deepEqual((await db.query('SELECT * FROM public.verification_ble_authorizations ORDER BY id')).rows,before);
  assert.deepEqual((await db.query("SELECT pg_get_functiondef('public.synthetic_unchanged()'::regprocedure) AS definition")).rows,functionBefore);
  for(let a=65;a<=90;a++)for(let b=65;b<=90;b++) {
   const sn=String.fromCharCode(a,b)+'001122334455';
   await db.query('INSERT INTO public.verification_ble_authorizations(qr_sn,device_id,unit_count) VALUES($1,$1,1)',[sn]);
  }
  for(const sn of ['LS00112233445G','L001122334455','LS0011223344550']) await assert.rejects(db.query('INSERT INTO public.verification_ble_authorizations(qr_sn,device_id,unit_count) VALUES($1,$1,1)',[sn]),/check constraint/);
  await assert.rejects(db.exec("INSERT INTO public.verification_ble_authorizations(qr_sn,device_id,unit_count) VALUES('LS001122334455','LS001122334455',10)"),/check constraint/);
  const check=(await db.query(fs.readFileSync(path.join(root,'database/cloudbase-console/110-readonly-verify.sql'),'utf8'))).rows[0];
  assert.equal(check.identity_constraint_ready,true);assert.equal(check.supported_two_letter_prefixes,676);assert.equal(check.legacy_ncm_ready,true);assert.equal(check.incompatible_rows,0);
  await assert.rejects(db.exec(migration),/do not rerun/);await db.exec('ROLLBACK');
 }finally{await db.close();}
});
