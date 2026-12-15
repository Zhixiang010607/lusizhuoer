const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(){let d,session={uid:'main-fixture',role:'store',storeId:'10'},respond=async action=>action==='getStoreSubaccountAccess'?{canManage:true,storeId:'10'}:{rows:[],counts:{active:0,archived:0},page:1,totalPages:1,total:0};const calls=[],storage=new Map();vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../miniprogram-app/miniprogram/pages/store-subaccounts/index.js'),'utf8'),{Page:p=>d=p,Math,Date,wx:{getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),navigateBack(){},showModal:o=>o.success({confirm:true})},require:n=>n.endsWith("/save-result")?require("../miniprogram-app/miniprogram/services/save-result"):n.endsWith('/api')?{callStaff:async(action,payload)=>{calls.push({action,...payload});return respond(action,payload);}}:{requireSession:r=>r.includes(session.role)?session:null}});const p={...d,data:structuredClone(d.data),setData(v){Object.assign(this.data,v);}};return{p,calls,storage,respond:f=>respond=f,session:s=>session=s};}
test('store page uses the signed-in store and a secondary manager gate before any list or write',async()=>{const h=fixture();await h.p.onLoad({storeId:'99'});assert.equal(h.calls[0].storeId,'10');assert.equal(h.p.data.allowed,true);const x=fixture();x.respond(async()=>{throw Error('当前账号无权管理');});await x.p.onLoad({});assert.equal(x.p.data.allowed,false);assert.equal(x.calls.length,1);});
test('creating a child keeps no password in storage and recovery does not recreate Auth after a timeout',async()=>{const h=fixture();await h.p.onLoad({});Object.assign(h.p.data,{creating:true,name:'使用人示例',phone:'13900001001',password:'Aa1!fixture',confirmation:'Aa1!fixture'});h.respond(async()=>{throw Error('synthetic timeout');});await h.p.submit();assert.equal(h.p.data.pending,true);assert.equal(h.p.data.password,'');assert.equal(h.storage.size,1);assert.equal(JSON.stringify([...h.storage.values()]).includes('Aa1!fixture'),false);const count=h.calls.length;await h.p.submit();assert.equal(h.calls.length,count);h.respond(async(action)=>{assert.equal(action,'recoverStoreSubaccountOperation');return{pendingResult:true};});await h.p.recover();assert.equal(h.calls.at(-1).initialPassword,undefined);});
test('late data for a previous logged-in account is discarded and hiding clears both secrets',async()=>{const h=fixture();let resolve;h.respond(()=>new Promise(r=>resolve=r));const loading=h.p.onLoad({});h.session({uid:'different',role:'store',storeId:'20'});resolve({canManage:true,storeId:'10'});await loading;assert.equal(h.p.data.allowed,false);h.p.data.password='Aa1!fixture';h.p.data.confirmation='Aa1!fixture';h.p.onHide();assert.equal(h.p.data.password,'');assert.equal(h.p.data.confirmation,'');});

function event(status, extra = {}) {
  return {currentTarget: {dataset: {status, ...extra}}};
}

function listed(rows, total = rows.length, page = 1) {
  return {rows, page, total, totalPages: Math.max(1, Math.ceil(total / 10))};
}

test('archiving the last active child and restoring it automatically refresh both lists', async () => {
  const h = fixture();
  let row = {id: '7', name: '示例店员', status: 'ACTIVE', pending: false};
  h.respond(async (action, payload) => {
    if (action === 'getStoreSubaccountAccess') return {canManage: true, storeId: '10'};
    if (action === 'listStoreSubaccounts') return listed(row.status === payload.status ? [row] : []);
    assert.equal(action, 'setStoreSubaccountStatus');
    assert.equal(payload.storeId, '10');
    assert.equal(payload.staffId, '7');
    row = {...row, status: payload.status};
    return {completed: true};
  });
  await h.p.onLoad({});
  const groups = () => Array.from(h.p.data.groups, g => [g.status, g.total, g.rows[0]?.id]);
  assert.deepEqual(groups(), [['ACTIVE', 1, '7'], ['ARCHIVED', 0, undefined]]);
  await h.p.setStatus(event('ACTIVE', {id: '7'}));
  assert.deepEqual(groups(), [['ACTIVE', 0, undefined], ['ARCHIVED', 1, '7']]);
  assert.equal(h.p.data.pending, false);
  await h.p.setStatus(event('ARCHIVED', {id: '7'}));
  assert.deepEqual(groups(), [['ACTIVE', 1, '7'], ['ARCHIVED', 0, undefined]]);
  assert.equal(h.calls.filter(c => c.action === 'listStoreSubaccounts').length, 6);
  assert.equal(h.calls.filter(c => c.action === 'setStoreSubaccountStatus').length, 2);
  assert.equal(h.storage.size, 0);
});

test('a delayed archive receipt is reconciled automatically with the same ID before refreshing', async () => {
  const h = fixture();
  await h.p.onLoad({});
  h.p.data.groups[0].rows = [{id: '5', name: '示例', status: 'ACTIVE'}];
  let writes = 0;
  let original;
  h.respond(async (action, payload) => {
    if (action === 'setStoreSubaccountStatus') {
      writes++;
      original = payload.clientRequestId;
      return {pendingResult: true};
    }
    if (action === 'recoverStoreSubaccountOperation') {
      assert.equal(payload.clientRequestId, original);
      assert.equal(h.p.data.busy, true);
      return {completed: true};
    }
    return listed(payload.status === 'ACTIVE' ? [] : [{id: '5', status: 'ARCHIVED'}]);
  });
  await Promise.all([h.p.setStatus(event('ACTIVE', {id: '5'})), h.p.setStatus(event('ACTIVE', {id: '5'}))]);
  assert.equal(writes, 1);
  assert.equal(h.storage.size, 0);
  assert.equal(h.p.data.groups[1].rows[0].id, '5');
  assert.equal(h.p.data.message, '子账号已封存');
});

test('one failed list can be retried and each group keeps its own page', async () => {
  const h = fixture();
  await h.p.onLoad({});
  let unavailable = true;
  h.respond(async (action, {status, page}) => {
    if (status === 'ARCHIVED' && unavailable) throw Error('unavailable');
    return listed([{id: status + page, status}], 25, page);
  });
  await h.p.load();
  assert.equal(h.p.data.groups[1].failed, true);
  assert.equal(h.p.data.groups[1].total, null);
  await h.p.pageTo(event('ACTIVE', {direction: 1}));
  unavailable = false;
  await h.p.retryList(event('ARCHIVED'));
  h.p.inputPage({...event('ARCHIVED'), detail: {value: '3'}});
  await h.p.pageTo(event('ARCHIVED'));
  assert.equal(h.p.data.groups[0].page, 2);
  assert.equal(h.p.data.groups[1].page, 3);
  assert.equal(h.p.data.groups[1].rows[0].id, 'ARCHIVED3');
});

test('conflicting list snapshots are refreshed without displaying a child in both groups', async () => {
  const h = fixture();
  await h.p.onLoad({});
  let reads = 0;
  h.respond(async (_, {status}) => {
    reads++;
    return listed(reads <= 2 || status === 'ARCHIVED' ? [{id: '1', status}] : []);
  });
  await h.p.load();
  assert.equal(reads, 4);
  assert.equal(h.p.data.groups[0].total, 0);
  assert.equal(h.p.data.groups[1].total, 1);
});

test('missing status receipt stays pending until page re-entry reconciles without another write', async () => {
  const h = fixture();
  await h.p.onLoad({});
  h.p.data.groups[0].rows = [{id: '7', status: 'ACTIVE', name: '示例'}];
  let request, recovered = false;
  h.respond(async (action, payload) => {
    if (action === 'getStoreSubaccountAccess') return {canManage:true, storeId:'10'};
    if (action === 'setStoreSubaccountStatus') {
      request = payload.clientRequestId;
      throw Error('lost response');
    }
    if (action === 'recoverStoreSubaccountOperation') {
      assert.equal(payload.clientRequestId, request);
      return recovered ? {completed:true} : {notFound:true};
    }
    return listed(payload.status === 'ARCHIVED' ? [{id:'7',status:'ARCHIVED'}] : []);
  });
  await h.p.setStatus(event('ACTIVE', {id:'7'}));
  assert.equal(h.p.data.pending, true);
  assert.equal(h.p.data.error, true);
  h.p.onUnload();
  recovered = true;
  await h.p.onLoad({});
  assert.equal(h.p.data.pending, false);
  assert.equal(h.p.data.groups[1].total, 1);
  assert.equal(h.calls.filter(c=>c.action==='setStoreSubaccountStatus').length, 1);
});
for(const role of ['hq','distributor'])test(role+' receives the correct store child capabilities',async()=>{
 const h=fixture(),p=h.p;h.session({role,uid:role+'-fixture'});
 h.respond(async(action,data)=>{
  assert.equal(data.storeId,'10');
  if(action==='getStoreSubaccountAccess')return{storeId:'10',canView:true,canManage:role==='distributor'};
  assert.equal(action,'listStoreSubaccounts');
  return {storeId:'10',total:11,page:data.page,totalPages:2,rows:[{id:data.status+'-1',status:data.status,name:'合成员工',phone:'13900001001'}]};
 });
 await p.onLoad({storeId:'10'});assert.ok(p.data.allowed);assert.equal(p.data.readOnly,role==='hq');
 await p.pageTo({currentTarget:{dataset:{status:'ACTIVE',direction:1}}});
 assert.equal(p.data.groups[0].page,2);assert.equal(p.data.groups[1].page,1);
 p.create();assert.equal(p.data.creating,role==='distributor');
 if(role==='hq'){
  const n=h.calls.length,e={currentTarget:{dataset:{status:'ACTIVE',id:'ACTIVE-1'}}};
  p.edit(e);await p.submit();await p.setStatus(e);await p.recover();
  assert.equal(h.calls.length,n);assert.equal(h.storage.size,0);
 }else{
  p.onHide();assert.ok(p.data.groups.every(g=>!g.rows.length));
  h.respond(async()=>{throw Error('门店分配已变化')});await p.onShow();
  assert.equal(p.data.allowed,false);assert.ok(p.data.groups.every(g=>!g.rows.length));
 }
});
