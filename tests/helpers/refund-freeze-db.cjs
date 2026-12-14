"use strict";
// Independent PostgreSQL connections from the disposable distributor fixture.
module.exports = async function freezeCases({query,one,check,denied,main,child,ownerB,hq,portal,brandId,pool,teacher}) {
 const add = async (customer, units, product=1) => {
   await query("INSERT INTO customers(id,customer_code,customer_name,birth_date,created_store_id,created_by_account_id) VALUES($1,$2,'冻结测试','1990-01-01',1,2) ON CONFLICT DO NOTHING",[customer,'HOLD-'+customer]);
   const id=customer*10+product;
   await apply(id,customer,units,product,'NEW');
   await review(id);
 };
 const apply = (id,c,n,p=1,type='REFUND',key='H-'+id,account=2) => query(`INSERT INTO recharge_records(id,recharge_code,recharge_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at,idempotency_key,balance_before_count)
  VALUES($1,$2,$3,1,$4,$5,$6,'PENDING',$7,now(),$8,CASE WHEN $3='REFUND' THEN (SELECT remaining_count FROM customer_product_balances WHERE customer_id=$4 AND product_id=$5) END)
  ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,[id,'RC-'+id,type,c,p,n,account,key]);
 const spend = (id,c,n,p=1,type='NORMAL',key='V-'+id,store=1,actor=2) => query(`INSERT INTO verification_records(id,verification_code,verification_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at,idempotency_key)
 VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $3='SUPPLEMENT' THEN 'PENDING' ELSE 'APPROVED' END,$8,now(),$9)`,[id,'VC-'+id,type,store,c,p,n,actor,key]);
 const review=(id,decision='APPROVED',kind='RECHARGE')=>query("SELECT * FROM review_order_application($1,$2,1,$3,'fixture')",[kind,id,decision]);
 const state=async(c,p=1)=>{
  const [r]=await query(`SELECT b.remaining_count balance,
   (SELECT COALESCE(sum(unit_count),0) FROM recharge_records WHERE customer_id=$1 AND product_id=$2 AND record_status='PENDING' AND recharge_type='REFUND') frozen,
   (SELECT COALESCE(sum(CASE WHEN recharge_type='NEW' THEN unit_count ELSE -unit_count END),0) FROM recharge_records WHERE customer_id=$1 AND product_id=$2 AND record_status='APPROVED') bought,
   (SELECT COALESCE(sum(unit_count),0) FROM verification_records WHERE customer_id=$1 AND product_id=$2 AND record_status='APPROVED' AND verification_type IN ('NORMAL','SUPPLEMENT')) used
   FROM customer_product_balances b WHERE customer_id=$1 AND product_id=$2`,[c,p]);
  if(!r || Number(r.bought)-Number(r.used)!==r.balance || Number(r.frozen)>r.balance) throw Error('ledger mismatch '+JSON.stringify(r));
  return [r.balance,Number(r.frozen),r.balance-Number(r.frozen)];
 };
 const blocked=/REFUND_AVAILABLE_UNITS_EXCEEDED|insufficient purchased units/;
 const race=async(tasks)=>{
  const results=await Promise.allSettled(tasks);
  for(const r of results)if(r.status==='rejected' && !(r.reason.code==='23514' && blocked.test(r.reason.message)))throw r.reason;
  return results.map(r=>r.status==='fulfilled');
 };
 const qualify=(id,c,n)=>query(`INSERT INTO verification_ble_qualifications(id,submitted_by_account_id,store_id,customer_id,product_id,unit_count,verification_type,idempotency_key)
 VALUES($1,2,1,$2,1,$3,'NORMAL',$4)`,[id,c,n,'Q-'+id]);
 const reserve=id=>query('SELECT * FROM reserve_verification_ble_units($1)',[id]);
 await add(801,10);
 await apply(81001,801,8);
 check('holds do not post',await state(801),[10,8,2]);
 for(const [role,api] of [['main',main],['child',child],['hq',hq],['brand',null]]) {
  const params={customerCode:'HOLD-801'};
  const profile=api?await api.getCustomerProfile(params):await portal('getCustomerProfile',params);
  const b=profile.balances[0];
  check(role+' balance view',[b.remainingCount,b.frozenCount,b.usableCount,b.totalRefundCount],[10,8,2,0]);
 }
 const opts=await main.getCustomerProductBalances({customerCode:'HOLD-801',storeId:1});
 const b=opts.balances[0];
 check('existing verification limit',[b.remainingCount,b.frozenCount,b.usableCount,b.bookRemainingCount],[2,8,2,10]);
 await denied('cannot hold more',apply(81002,801,3),blocked);
 await denied('cannot consume held units',spend(81003,801,3),blocked);
 await spend(81004,801,3,1,'SUPPLEMENT');
 await denied('supplement blocked',review(81004,'APPROVED','VERIFICATION'),blocked);
 check('supplement remains pending',await one('SELECT record_status FROM verification_records WHERE id=81004'),'PENDING');
 check('transfer with hold',await one("SELECT transfer_customer_store_v115('qa-store','HOLD-801',1,2,$1,0,'hold_transfer_801')",[brandId]),'COMPLETED');
 const moved=await ownerB.getCustomerProductBalances({customerCode:'HOLD-801',storeId:2});
 check('transferred usable',moved.balances[0].remainingCount,2);
 await denied('new store overdraw',spend(81005,801,3,1,'NORMAL','new-3',2,3),blocked);
 await spend(81006,801,2,1,'NORMAL','new-2',2,3);
 check('exhaust carried',await state(801),[8,8,0]);
 await review(81001);
 check('one debit original store',await query('SELECT store_id,record_status,balance_after_count FROM recharge_records WHERE id=81001'),[{store_id:'1',record_status:'APPROVED',balance_after_count:0}]);
 await denied('no double approval',review(81001),/no longer pending/);
 check('no debt after approval',await one('SELECT count(*) FROM customer_product_balances WHERE customer_id=801 AND remaining_count<>0'),'0');
 await add(802,10);
 await apply(82001,802,8);
 await spend(82002,802,2);
 await review(82001,'REJECTED');
 check('reject restores only held',await state(802),[8,0,8]);
 await apply(82003,802,8);
 const twice=await Promise.allSettled([review(82003),review(82003,'REJECTED')]);
 check('opposite reviews only one wins',twice.filter(r=>r.status==='fulfilled').length,1);
 check('other review loses',twice.find(r=>r.status==='rejected').reason.message.includes('no longer pending'),true);
 check('opposite reviews final',await state(802),twice[0].status==='fulfilled'?[0,0,0]:[8,0,8]);
 await add(803,6);
 const replay=await Promise.all(Array.from({length:16},(_,i)=>apply(83000+i,803,6,1,'REFUND','same-key')));
 check('16 retries one hold',replay.flat().length,1);
 check('replay balance',await state(803),[6,6,0]);
 await add(804,10);
 const tx=await pool.connect();
 try{
  await tx.query('BEGIN');
  await tx.query("INSERT INTO recharge_records(id,recharge_code,recharge_type,store_id,customer_id,product_id,unit_count,record_status,submitted_by_account_id,submitted_at,idempotency_key) VALUES(84000,'ROLL','REFUND',1,804,1,10,'PENDING',2,now(),'ROLL')");
  const waiter=spend(84001,804,9);
  await tx.query('ROLLBACK');await waiter;
 }finally{tx.release();}
 check('rollback leaves no hold',await state(804),[1,0,1]);
 await add(805,10);
 await qualify(85001,805,6);await reserve(85001);
 await denied('device reserves before refund',apply(85002,805,5),blocked);
 await apply(85003,805,4);
 check('same qualification retry',(await reserve(85001))[0].newly_reserved,false);
 await qualify(85004,805,1);
 await denied('second device refused',reserve(85004),blocked);
 await spend(85005,805,6,1,'NORMAL','Q-85001');
 await review(85003);
 check('own reservation counted once',await state(805),[0,0,0]);
 await add(806,5);await apply(86000,806,4);await qualify(86001,806,2);
 await denied('hold before device',reserve(86001),blocked);
 await review(86000,'REJECTED');await reserve(86001);
 await query("UPDATE verification_ble_qualifications SET expires_at=now()-interval '1s' WHERE id=86001");
 await query("INSERT INTO verification_ble_authorizations(id,qualification_id,authorization_status) VALUES(86001,86001,'DEVICE_WORKING')");
 await denied('working device after timeout',apply(86002,806,5),blocked);
 await query("UPDATE verification_ble_authorizations SET authorization_status='FAILED' WHERE id=86001");
 await apply(86002,806,5);
 check('expired no hold',await state(806),[5,5,0]);
 // Use the actual cloud submission SQL with synthetic identity/default columns.
 await query(`CREATE SEQUENCE freeze_fixture_id START 2000000;
 ALTER TABLE recharge_records ALTER COLUMN id SET DEFAULT nextval('freeze_fixture_id'),
 ALTER COLUMN recharge_code SET DEFAULT ('F-'||currval('freeze_fixture_id')),
 ALTER COLUMN submitted_at SET DEFAULT now();`);
 await add(807,10);
 const payload={storeId:1,customerCode:'HOLD-807',applicationType:'REFUND',productId:1,unitCount:7,clientRequestId:'freeze_refund_807'};
 const first=await main.createRechargeApplication(payload);
 check('server accepts hold',first.createdNow,true);
 check('cloud retry returns same key',(await main.createRechargeApplication(payload)).rechargeId,first.rechargeId);
 await denied('server conflict after freezing',child.createRechargeApplication({...payload,unitCount:4,clientRequestId:'freeze_more_807'}),{code:'REFUND_AVAILABLE_UNITS_EXCEEDED'});
 await denied('cloud reuses id with other units',main.createRechargeApplication({...payload,unitCount:2}),{code:'IDEMPOTENCY_CONFLICT'});
 const smaller=await child.createRechargeApplication({...payload,unitCount:3,clientRequestId:'freeze_child_807'});
 check('multiple holds exhaust',await state(807),[10,10,0]);
 await review(smaller.rechargeId);
 check('one approval leaves other frozen',await state(807),[7,7,0]);
 await review(first.rechargeId,'REJECTED');
 check('one rejection releases only itself',await state(807),[7,0,7]);
 await spend(87001,807,7);
 await denied('no second refund after spending',main.createRechargeApplication({...payload,unitCount:1,clientRequestId:'freeze_empty_807'}),{code:'REFUND_COUNT_EXCEEDS_PURCHASED'});
 await add(810,9);
 const teacherOrder=await teacher.createRechargeApplication({...payload,customerCode:'HOLD-810',clientRequestId:'teacher_hold_810',unitCount:8});
 check('teacher hold actor',await one('SELECT teacher_id FROM recharge_records WHERE id=$1',[teacherOrder.rechargeId]),'1');
 check('teacher hold state',await state(810),[9,8,1]);
 await denied('teacher and staff share limit',child.createRechargeApplication({...payload,customerCode:'HOLD-810',clientRequestId:'child_hold_810',unitCount:2}),{code:'REFUND_AVAILABLE_UNITS_EXCEEDED'});
 await review(teacherOrder.rechargeId,'REJECTED');
 check('teacher hold released',await state(810),[9,0,9]);
 await add(808,10);await add(808,6,2);
 await apply(88001,808,10);
 await denied('all held blocks paid',spend(88002,808,1),blocked);
 await spend(88003,808,6,2);
 check('other project independent',await state(808,2),[0,0,0]);
 check('frozen project untouched',await state(808),[10,10,0]);
 await apply(88004,808,4,1,'NEW');await review(88004);
 check('credit during hold',await state(808),[14,10,4]);
 await Promise.all([spend(88005,808,4),review(88001)]);
 check('approval and exactly unheld spend',await state(808),[0,0,0]);
 await add(809,10);await qualify(89000,809,7);await reserve(89000);
 await query("INSERT INTO verification_ble_authorizations(id,qualification_id,authorization_status,expires_at) VALUES(89000,89000,'ISSUED',now()+interval '25 seconds')");
 await query("UPDATE verification_ble_qualifications SET expires_at=now()-interval '1 second' WHERE id=89000");
 await denied('issued still live after qualification expiry',apply(89001,809,5),blocked);
 await query("UPDATE verification_ble_authorizations SET expires_at=now()-interval '1 second' WHERE id=89000");
 await apply(89001,809,5);
 await spend(89002,809,5,1,'SUPPLEMENT');
 await review(89002,'APPROVED','VERIFICATION');
 check('supplement uses unheld only',await state(809),[5,5,0]);
 await review(89001,'REJECTED');
 check('reject restores while supplement retained',await state(809),[5,0,5]);
 await add(811,10);
 const concurrentPayload={...payload,customerCode:'HOLD-811',unitCount:10,clientRequestId:'same_request_811'};
 const repeated=await Promise.all(Array.from({length:12},()=>main.createRechargeApplication(concurrentPayload)));
 check('cloud duplicate response',new Set(repeated.map(r=>r.rechargeId)).size,1);
 check('cloud duplicate creation',repeated.filter(r=>r.createdNow).length,1);
 check('cloud duplicate frozen',await state(811),[10,10,0]);
 for(let j=0;j<4;j++){
  const c=812+j, base=120000+j*100;
  await add(c,10);
  const won=await race(Array.from({length:32},(_,i)=>i%2
   ?spend(base+i,c,1,1,'NORMAL','burst-v-'+(base+i),1,i%4===1?2:8001)
   :apply(base+i,c,1,1,'REFUND','burst-r-'+(base+i),i%4===0?8001:2)));
  check('32 single project exact '+j,won.filter(Boolean).length,10);
  check('32 single project no remaining '+j,(await state(c))[2],0);
  check('32 single project counts '+j,(await state(c))[1],won.filter((ok,i)=>ok && i%2===0).length);
 }
 for(let i=0;i<12;i++){
  const c=900+i,start=100000+i*100;
  await add(c,10);await add(c,5,2);
  const jobs=Array.from({length:32},(_,k)=>{
   const p=k%4===0?2:1;
   return (i+k)%2===0?apply(start+k,c,1,p,'REFUND','mixed-'+(start+k),k%3?2:8001):spend(start+k,c,1,p,'NORMAL','mixed-v-'+(start+k),1,k%3?8001:2);
  });
  const ok=await race(jobs);
  check('32 concurrent writers '+i,ok.filter(Boolean).length,15);
  for(const p of [1,2])check('exact exhaustion '+i+'/'+p,(await state(c,p))[2],0);
  const holds=await query("SELECT id FROM recharge_records WHERE customer_id=$1 AND record_status='PENDING' ORDER BY id",[c]);
  await race([...holds.map((r,k)=>review(r.id,k%2?'APPROVED':'REJECTED')),spend(start+40,c,1),apply(start+41,c,1)]);
  for(const p of [1,2])check('parallel review ledger '+i+'/'+p,(await state(c,p))[2]>=0,true);
  await add(c+100,5);
  await qualify(start+50,c+100,4);
  const two=await race([reserve(start+50),apply(start+51,c+100,4)]);
  check('authorization vs refund '+i,two.filter(Boolean).length,1);
 }
 // EXPLAIN in a rolled-back copy with 100k historical orders and three pending holds.
 const scale=await pool.connect();
 try{
  await scale.query('BEGIN');
  await scale.query(`CREATE TEMP TABLE freeze_scale (LIKE public.recharge_records INCLUDING INDEXES);
   INSERT INTO freeze_scale(id,customer_id,product_id,unit_count,recharge_type,record_status)
   SELECT g,1+g%1000,1,1,'REFUND',CASE WHEN g>100000 THEN 'PENDING' ELSE 'APPROVED' END
   FROM generate_series(1,100003) g;
   ANALYZE freeze_scale;`);
  const sql="SELECT sum(unit_count) FROM freeze_scale WHERE customer_id=2 AND product_id=1 AND recharge_type='REFUND' AND record_status='PENDING'";
  check('100k history excluded',(await scale.query(sql)).rows[0].sum,'1');
  const plan=(await scale.query("EXPLAIN (ANALYZE,FORMAT JSON) "+sql)).rows;
  check('pending partial index selected',JSON.stringify(plan).includes('Index'),true);
 }finally{await scale.query('ROLLBACK');scale.release();}
 console.log('refund freeze race checks passed');
};
