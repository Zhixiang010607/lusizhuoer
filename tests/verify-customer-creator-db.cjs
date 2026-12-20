"use strict";
// node tests/verify-customer-creator-db.cjs /path/to/@electric-sql/pglite
// Runs the shipping SQL builders against an in-memory, synthetic database only.
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const assert = require("node:assert/strict");
const { createReadModel } = require("../cloudfunctions/distributorPortal/read-model");
const { PGlite } = require(path.resolve(process.argv[2]));
const source = name => fs.readFileSync(path.resolve(__dirname,"../cloudfunctions",name,"index.js"),"utf8");
const face = source("faceRecognition"), portal = source("distributorPortal");
function part(code, name) {
  const start = code.indexOf("function " + name + "(");
  assert.ok(start > 0, name);
  return code.slice(start - (code.slice(start-6,start) === "async " ? 6 : 0),code.indexOf("\n}",start)+2);
}
async function run() {
  const db = new PGlite();
  let checks = 0, reads = 0;
  const eq = (a,b) => { assert.deepEqual(JSON.parse(JSON.stringify(a)),b); checks++; };
  const rejects = async (fn, code) => { await assert.rejects(fn, {code}); checks++; };
  const env = {
    async executeSql(sql) { assert.match(sql,/^SELECT/); reads++;return (await db.query(sql)).rows; },
    sqlText: v => "'" + String(v).replaceAll("'","''") + "'",
    fail(message,code) { throw Object.assign(Error(message),{code}); }
  };
  try {
    await db.exec(`CREATE TABLE staff_accounts(id bigint PRIMARY KEY, role_code text);
      CREATE TABLE teachers(id bigint PRIMARY KEY,staff_account_id bigint UNIQUE,teacher_name text, teacher_status text);
      CREATE TABLE stores(id bigint PRIMARY KEY,store_code text,store_name text,store_status text);
      CREATE TABLE customers(id bigint PRIMARY KEY, customer_code text, customer_name text, birth_date date,created_at timestamptz,
        customer_status text, customer_process_status text, created_by_account_id bigint, created_store_id bigint);
      CREATE TABLE recharge_records(customer_id bigint, store_id bigint, unit_count int, record_status text,recharge_type text);
      CREATE TABLE verification_records(customer_id bigint,store_id bigint,unit_count int,record_status text,verification_type text);
      CREATE TABLE distributor_store_assignments(distributor_id bigint,store_id bigint);
      CREATE FUNCTION distributor_can_read_store_v109(text,bigint) RETURNS boolean LANGUAGE sql AS $$ SELECT $1='brand' AND $2 IN(1,2) $$;
      INSERT INTO distributor_store_assignments VALUES(1,1),(1,2),(2,3);
      INSERT INTO stores SELECT id,'S'||id,'店'||id,'ACTIVE' FROM generate_series(1,3) id;
      INSERT INTO staff_accounts VALUES(1,'store'),(2,'teacher'),(3,'teacher'),(4,'teacher'),(5,'hq');
      INSERT INTO teachers VALUES(21,2,'同名','ACTIVE'),(22,3,'同名','ARCHIVED'),(23,4,'其他','ACTIVE'),(24,1,'错位','ACTIVE');
      INSERT INTO customers SELECT id,'C'||id,'客户'||id,'2000-01-01','2026-12-19T16:00:00Z',
        CASE WHEN id=12 THEN 'ARCHIVED' ELSE 'ACTIVE' END,'INFORMATION_ONLY',
        CASE WHEN id<=12 THEN 2 WHEN id=13 THEN 1 WHEN id=14 THEN 3 WHEN id=15 THEN 4 WHEN id=16 THEN 5 END,
        CASE WHEN id=15 THEN 3 WHEN id=14 THEN 2 ELSE 1 END FROM generate_series(1,17) id;
      INSERT INTO recharge_records VALUES(1,1,7,'APPROVED','NEW'),(1,1,3,'APPROVED','REFUND');
      INSERT INTO verification_records VALUES(1,1,2,'APPROVED','NORMAL'),(1,1,5,'APPROVED','EXPERIENCE');`);
    const company = {uid:"brand",distributorId:"1",actorRole:"distributor"};
    const scope = vm.runInNewContext(portal.slice(portal.indexOf("function storePredicate"),portal.indexOf("async function membershipRevision"))+"\ncallerScope",env);
    const brand = createReadModel({...env,caller:company,storeScope:column=>scope(company,column)});
    const client = user => vm.runInNewContext([
      "positiveDatabaseId","businessQueryDatabaseId","optionalBusinessQueryDate","scopedQueryCursorTimestamp",
      "activeScopedQueryCaller","scopedStoreClause","queryStoreCustomers"
    ].map(n=>part(face,n)).join("\n")+"\nqueryStoreCustomers",{...env,activeCustomerStatusCaller:async()=>user});
    const hq = client({role:"hq"}), store = client({role:"store",storeId:"1"});
    const pick = async (read,extra={}) => (await read({creatorTeachersOnly:true,...extra})).creatorTeachers.map(t=>t.id).sort();
    const ids = async (read,filter) => (await read(filter)).customers.map(c=>c.customerCode).sort();
    eq(await pick(hq),["21","22","23"]);
    eq(await pick(store),["21"]);
    eq(await pick(brand.queryStoreCustomers),["21","22"]);
    eq(await pick(brand.queryStoreCustomers,{storeId:"2"}),["22"]);
    for (const read of [hq,store,brand.queryStoreCustomers]) {
      const filter={creatorTeacherId:"21",limit:10};
      const first=await read(filter);
      eq(first.customers[0].creatorTeacherId || "",read===hq?"21":"");
      eq(first.summary.selectedTotal,12);
      eq(first.summary.archived,1);
      eq(first.customers.length,10);
      eq(first.customers.every(t=>t.creatorTeacherName==="同名"),true);
      const last=await read({...filter,cursorCreatedAt:first.nextCursor.createdAt,cursorId:first.nextCursor.id});
      eq(last.customers.map(t=>t.customerCode),["C2","C1"]);
      eq(last.customers[1].totalRechargeCount,7);
      eq(last.customers[1].totalVerificationCount,2);
      eq(last.summary.selectedTotal,12);
      eq((await read({...filter,exportAll:true})).customers.length,12);
      eq(await ids(read,{...filter,customerStatus:"ARCHIVED"}),["C12"]);
      eq(await ids(read,{...filter,endDate:"2026-12-19"}),[]);
      eq(await ids(read,{creatorTeacherId:"UNASSIGNED"}),["C13","C16","C17"]);
      eq((await read({mode:"manual",name:"客户13"})).customers[0].creatorTeacherName,"");
      eq((await read({processStatus:"INFORMATION_ONLY"})).summary.selectedTotal,read===hq?17:read===store?15:16);
      await rejects(()=>read({creatorTeacherId:"1.2"}),"BAD_REQUEST");
      await rejects(()=>read({creatorTeacherId:"9223372036854775808"}),"BAD_REQUEST");
      if (read!==hq) {
        eq(await ids(read,{creatorTeacherId:"23"}),[]);
        await rejects(()=>read({storeId:"3",creatorTeachersOnly:true}),"FORBIDDEN");
        await rejects(()=>read({storeId:"3",exportAll:true}),"FORBIDDEN");
      }
    }
    eq(await ids(hq,{creatorTeacherId:"22"}),["C14"]);
    await db.exec("UPDATE customers SET created_store_id=1 WHERE id=14");
    eq(await ids(store,{creatorTeacherId:"22"}),["C14"]);
    eq(await pick(brand.queryStoreCustomers,{storeId:"2"}),[]);
    await db.exec("DELETE FROM distributor_store_assignments WHERE store_id=1");
    eq(await pick(brand.queryStoreCustomers),[]);
    eq(await ids(brand.queryStoreCustomers,{creatorTeacherId:"21",exportAll:true}),[]);
    eq(await pick(store),["21","22"]);
    console.log({checks,reads,productionWrites:0});
  } finally { await db.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
