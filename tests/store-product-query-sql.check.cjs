// Real SQL against synthetic PGlite only. Supply an absolute local module path.
const {PGlite}=require(require('path').resolve(process.argv[2]));const fs=require('fs'),assert=require('assert/strict'),vm=require('vm');
(async()=>{const db=new PGlite();const q=async sql=>(await db.query(sql)).rows;await db.exec(`
CREATE TABLE stores(id bigint PRIMARY KEY,store_code text,store_name text);
CREATE TABLE customers(id bigint PRIMARY KEY,customer_code text,customer_name text,birth_date date);
CREATE TABLE teachers(id bigint PRIMARY KEY,teacher_code text,teacher_name text);
CREATE TABLE staff_accounts(id bigint PRIMARY KEY,staff_name text);
CREATE TABLE retail_products(id bigint PRIMARY KEY,product_code text,product_name text,product_status text);
CREATE TABLE retail_product_purchase_records(id bigint PRIMARY KEY,purchase_code text,unit_count integer,record_status text,message text,review_note text,submitted_at timestamptz,reviewed_at timestamptz,store_id bigint,customer_id bigint,retail_product_id bigint,teacher_id bigint,product_code_snapshot text,product_name_snapshot text,submitted_by_account_id bigint,reviewed_by_account_id bigint);
CREATE TABLE recharge_records(id bigint PRIMARY KEY,recharge_code text,recharge_type text,record_status text,message text,review_note text,submitted_at timestamptz,reviewed_at timestamptz,submitted_by_account_id bigint,reviewed_by_account_id bigint);
CREATE TABLE recharge_product_gifts(id bigint PRIMARY KEY,recharge_id bigint,unit_count integer,store_id bigint,customer_id bigint,retail_product_id bigint,teacher_id bigint,product_code_snapshot text,product_name_snapshot text);
INSERT INTO stores VALUES(7,'S7','甲店'),(8,'S8','乙店');INSERT INTO customers VALUES(1,'C1','王甲','1990-01-01'),(2,'C2','王乙','1990-01-01');INSERT INTO teachers VALUES(9,'T9','老师');INSERT INTO staff_accounts VALUES(5,'职员');INSERT INTO retail_products VALUES(10,'P10','产品','ACTIVE');
INSERT INTO retail_product_purchase_records VALUES(1,'PP20261212000001',3,'APPROVED','','','2026-12-12',NULL,7,1,10,9,'P10','产品',5,NULL),(2,'PP20261212000002',1,'PENDING','','','2026-12-12',NULL,7,1,10,9,'P10','产品',5,NULL),(3,'PP20261212000003',100,'APPROVED','','','2026-12-12',NULL,8,2,10,9,'P10','产品',5,NULL);
INSERT INTO recharge_records VALUES(4,'RC202612120001','NEW','APPROVED','','','2026-12-12',NULL,5,NULL),(5,'RC202612120002','NEW','APPROVED','','','2026-12-12',NULL,5,NULL);
INSERT INTO recharge_product_gifts VALUES(6,4,5,7,1,10,9,'P10','产品'),(7,5,200,8,2,10,9,'P10','产品');`);
const source=fs.readFileSync('cloudfunctions/staffAccount/index.js','utf8');const code=source.slice(source.indexOf('async function listRetailProductPurchaseReviews('),source.indexOf('async function reviewRetailProductPurchase('));
const query=vm.runInNewContext('('+code.trim()+')',{requireReviewer:c=>{if(c.profile.role!=='hq')throw Error('HQ only')},requireRetailProductPurchaseSchema:async()=>{},hasRechargeProductGiftSchema:async()=>true,numericId:x=>String(Number(x)),strictDashboardDate:x=>x,sqlText:x=>"'"+String(x).replaceAll("'","''")+"'",fail:(m,c)=>{throw Object.assign(Error(m),{code:c})},executeSql:q});
const caller={profile:{role:'store',storeId:'7'}};let checks=0;
let r=await query(caller,{status:'',limit:10},true);assert.equal(r.total,3);assert.equal(r.summary.total,3);assert.equal(r.summary.purchase,2);assert.equal(r.summary.gift,1);assert.equal(r.summary.approved,2);assert.equal(r.summary.pending,1);assert.ok(r.orders.every(x=>String(x.store_id)==='7'));assert.equal(r.stores.length,1);checks++;
r=await query(caller,{status:'APPROVED',limit:10},true);assert.equal(r.total,2);assert.equal(r.summary.total,3);checks++;
r=await query(caller,{status:'',exportAll:true,customerName:'王'},true);assert.equal(r.total,3);assert.equal(r.orders.reduce((n,x)=>n+Number(x.unit_count),0),9);checks++;
r=await query(caller,{status:'',purchaseCode:'PP20261212000003'},true);assert.equal(r.total,0);checks++;
r=await query(caller,{status:'',recordCode:'RC202612120002'},true);assert.equal(r.total,0);checks++;
r=await query(caller,{status:'',purchaseCode:'PP20261212000001'},true);assert.equal(r.total,1);assert.equal(String(r.orders[0].id),'1');checks++;
r=await query({profile:{role:'hq'}},{status:'',limit:10});assert.equal(r.total,5);checks++;
await db.close();console.log(JSON.stringify({checks,passed:true,storeOnlyRows:true,exportCounts:true,foreignExactReadsEmpty:true,hqUnchanged:true,productionCalls:0,productionWrites:0}));})().catch(e=>{console.error(e.stack);process.exitCode=1});
