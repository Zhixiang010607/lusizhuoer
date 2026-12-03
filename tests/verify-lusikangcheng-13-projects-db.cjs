'use strict';
// Local PostgreSQL only. No production credentials or network access.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const {PGlite}=require(path.resolve(process.argv[2])); let checks=0;
 const originalSql=fs.readFileSync('database/cloudbase-console/098-01-replace-lusikangcheng-project.sql','utf8');
 const catalog=JSON.parse(fs.readFileSync('docs/ble/2026-12-03-lusikangcheng-13-projects.json','utf8'));
 async function fixture(){
  const db=new PGlite();
  await db.exec(`CREATE SEQUENCE product_code_seq START 100;
   CREATE FUNCTION next_product_code() RETURNS text LANGUAGE sql AS $$SELECT 'PRD'||nextval('product_code_seq')::text$$;
   CREATE TABLE products(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,product_code text UNIQUE DEFAULT next_product_code(),product_name text UNIQUE,product_type text,description text,product_status text,idempotency_key text UNIQUE,receipt_logo_file_id text,verification_receipt_instructions text,recharge_receipt_instructions text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),future_config text);
   INSERT INTO products(product_name,product_type,description,product_status,idempotency_key,receipt_logo_file_id,verification_receipt_instructions,recharge_receipt_instructions,future_config)
    VALUES('海洋之蕴','护理','ocean','ACTIVE','ocean-fixture','pg://test/products/1/original.jpg','原海洋核销','原海洋充值','海洋配置'),('魔法柔肤','柔肤','magic','ACTIVE','magic-fixture','pg://test/products/2/original.jpg','原魔法核销','原魔法充值','魔法配置'),('露思康辰','护理','source','ACTIVE','source-fixture','pg://test/products/3/original.jpg',E'保持原文\n换行🙂',E'充值\n完整保留','后续新增字段也保留');
   CREATE TABLE teacher_product_experience_quotas(id bigint PRIMARY KEY,product_id bigint REFERENCES products(id),available_count int,monthly_allowance int,used_count int,manual_recharge_count int);
   CREATE TABLE teacher_experience_quota_configuration_events(id bigint PRIMARY KEY,quota_id bigint REFERENCES teacher_product_experience_quotas(id),product_id bigint REFERENCES products(id),event_type text);
   CREATE TABLE customer_product_balances(id bigint PRIMARY KEY,product_id bigint REFERENCES products(id),remaining_count int);
   CREATE TABLE teacher_experience_quota_resets(id bigint PRIMARY KEY,quota_id bigint REFERENCES teacher_product_experience_quotas(id),previous_quota_month date,quota_month date,available_before_count int,monthly_allowance int,reset_at timestamptz,reset_by_account_id bigint);
   CREATE TABLE teacher_experience_quota_recharges(id bigint PRIMARY KEY,quota_id bigint REFERENCES teacher_product_experience_quotas(id));
   INSERT INTO teacher_product_experience_quotas VALUES(1,2,97,100,3,0),(2,3,10,10,0,0);
   INSERT INTO teacher_experience_quota_configuration_events VALUES(1,1,2,'CONFIGURED'),(2,2,3,'CONFIGURED'),(3,2,3,'REMOVED'),(4,2,3,'CONFIGURED');
   INSERT INTO teacher_experience_quota_resets VALUES(1,1,'2026-10-01','2026-11-01',100,100,'2026-11-01T00:00:00+08:00',NULL),(2,2,'2026-10-01','2026-11-01',30,30,'2026-11-01T00:00:13+08:00',NULL);`);
  const source=(await db.query("SELECT *,md5(to_jsonb(p)::text) AS digest FROM products p WHERE product_name='露思康辰'")).rows[0];
  const resetDigest=(await db.query('SELECT md5(to_jsonb(r)::text) AS digest FROM teacher_experience_quota_resets r WHERE id=2')).rows[0].digest;
  const sql=originalSql.replace('9a100525e82a9a11ced7b5673e369e69',source.digest).replace('290dee8ee2f80fe2396158ad015432da',resetDigest);
  return {db,sql,source};
 }
 let {db,sql,source}=await fixture();
 const protectedBefore=(await db.query("SELECT to_jsonb(p) AS row FROM products p WHERE product_name<>'露思康辰' ORDER BY id")).rows;
 const protectedResets=(await db.query('SELECT to_jsonb(r) AS row FROM teacher_experience_quota_resets r WHERE quota_id=1 ORDER BY id')).rows;
 await db.exec(sql);
 const result=(await db.query("SELECT * FROM products WHERE idempotency_key LIKE 'lskc13-%' ORDER BY id")).rows;
 assert.equal(result.length,13);checks++;
 assert.deepEqual(result.map(p=>p.product_name),catalog.projects.map(p=>p.name));checks++;
 assert.deepEqual(catalog.projects.map(p=>p.command),Array.from({length:13},(_,i)=>i+1));checks++;
 const strip=p=>Object.fromEntries(Object.entries(p).filter(([k])=>!['id','product_code','product_name','idempotency_key','created_at','updated_at','receipt_logo_file_id','digest'].includes(k)));
 for(const p of result){assert.deepEqual(strip(p),strip(source));assert.equal(p.product_status,'ACTIVE');checks+=2;}
 assert.equal(new Set(result.map(p=>p.receipt_logo_file_id)).size,13);checks++;
 assert.deepEqual((await db.query("SELECT to_jsonb(p) AS row FROM products p WHERE idempotency_key NOT LIKE 'lskc13-%' ORDER BY id")).rows,protectedBefore);checks++;
 assert.equal((await db.query("SELECT count(*)::int AS n FROM products WHERE product_name='露思康辰'")).rows[0].n,0);checks++;
 assert.deepEqual((await db.query('SELECT * FROM teacher_product_experience_quotas ORDER BY id')).rows,[{id:1,product_id:2,available_count:97,monthly_allowance:100,used_count:3,manual_recharge_count:0}]);checks++;
 assert.deepEqual((await db.query('SELECT * FROM teacher_experience_quota_configuration_events ORDER BY id')).rows,[{id:1,quota_id:1,product_id:2,event_type:'CONFIGURED'}]);checks++;
 assert.deepEqual((await db.query('SELECT to_jsonb(r) AS row FROM teacher_experience_quota_resets r ORDER BY id')).rows,protectedResets);checks++;
 await assert.rejects(db.exec(sql));await db.exec('ROLLBACK');checks++;
 assert.equal((await db.query('SELECT count(*)::int AS n FROM products')).rows[0].n,15);checks++;
 await db.close();
 for(const [mutation,error] of [
  ["INSERT INTO customer_product_balances VALUES(1,3,1)",/LSKC98_BUSINESS_DEPENDENCY_EXISTS/],
  ["INSERT INTO teacher_experience_quota_recharges VALUES(1,2)",/LSKC98_QUOTA_HISTORY_EXISTS/],
  ["INSERT INTO teacher_experience_quota_resets VALUES(3,2,'2026-11-01','2026-12-01',10,10,now(),NULL)",/LSKC98_RESET_CONFIGURATION_CHANGED/],
  ["UPDATE teacher_experience_quota_resets SET reset_by_account_id=99 WHERE id=2",/LSKC98_RESET_CONFIGURATION_CHANGED/],
  ["UPDATE teacher_experience_quota_resets SET available_before_count=29 WHERE id=2",/LSKC98_RESET_CONFIGURATION_CHANGED/],
  ["UPDATE teacher_product_experience_quotas SET used_count=1 WHERE id=2",/LSKC98_RESET_CONFIGURATION_CHANGED/],
  ["UPDATE teacher_experience_quota_configuration_events SET quota_id=1 WHERE id=2",/LSKC98_CONFIGURATION_LINK_MISMATCH/],
  ["UPDATE products SET description='changed' WHERE product_name='露思康辰'",/LSKC98_SOURCE_CHANGED/]
 ]){
  ({db,sql}=await fixture());await db.exec(mutation);
  await assert.rejects(db.exec(sql),error);await db.exec('ROLLBACK');checks++;
  assert.equal((await db.query('SELECT count(*)::int AS n FROM products')).rows[0].n,3);checks++;
  await db.close();
 }
 console.log(JSON.stringify({checks,postgres:'isolated PGlite',productionWrites:0}));
})().catch(e=>{console.error(e);process.exitCode=1;});
