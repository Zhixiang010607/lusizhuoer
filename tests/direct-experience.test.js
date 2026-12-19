'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const direct = require('../cloudfunctions/faceRecognition/direct-experience');
const source = path => fs.readFileSync(__dirname + '/../miniprogram-app/miniprogram/' + path, 'utf8');
const receipt = id => ({
  clientRequestId:id, verificationType:'EXPERIENCE', experienceMode:'DIRECT', recordStatus:'APPROVED',
  verificationId:'123', verificationCode:'VX123', complete:true, unitCount:2, availableAfterCount:7
});
function fixture(handler, options={}) {
  const calls=[], urls=[], storage=options.storage || new Map();
  const session={uid:'qa', teacherId:'8', role:'teacher'};
  const wx={
    getStorageSync:key=>storage.get(key), setStorageSync:(key,value)=>storage.set(key,value),
    removeStorageSync:key=>storage.delete(key), redirectTo:args=>urls.push(args.url)
  };
  const api={callFace:async(action,data)=>{
    calls.push({action,data});
    return handler ? handler(action,data,calls.length) : receipt(data.clientRequestId);
  }};
  let current=session;
  const deps=id=>id.endsWith('/api')?api:id.endsWith('/session')?{readSession:()=>current}
    :id.endsWith('/submission')?module.exports:{readProgress:()=>options.progress||null};
  const module={exports:{}};
  vm.runInNewContext(source('services/submission.js'),{wx,module,require:deps});
  let p;
  vm.runInNewContext(source('pages/verification/index.js'),{wx,require:deps,Page:def=>p=def,clearInterval,setInterval});
  p.setData=values=>Object.assign(p.data,values);
  p.selectComponent=()=>null;
  p.setData({session, experience:true, store:{id:'7', name:'门店'},customer:{customerCode:'C9',customerName:'客户'},
    selectedTeacher:{teacherId:'8'},selectedProduct:{productId:'10',productName:'项目'},unitCount:'2',unitCountMax:9});
  p.syncReady();
  const choose=(mode='DIRECT')=>p.chooseExperienceMode({currentTarget:{dataset:{mode}}});
  return {p,choose,calls,urls,storage,submission:module.exports,changeUser:()=>current={...session,uid:'other'}};
}
test('confirmed direct experience is final without approval, photo, BLE, SMS or customer debit',async()=>{
  const h=fixture();
  assert.equal(h.p.data.directExperience,false);
  h.choose();h.choose('SCAN');assert.equal(h.p.data.directExperience,false);h.choose();
  await Promise.all(Array.from({length:32},()=>h.p.submit()));
  assert.deepEqual(h.calls.map(x=>x.action),['createDirectExperience']);
  const body=h.calls[0].data;
  assert.match(body.clientRequestId,/^dx:/);
  assert.equal(body.experienceMode,'DIRECT');
  assert.equal(body.unitCount,2);
  assert.equal(h.p.data.directReceipt.remaining,7);
  assert.equal(h.p.data.locked,true);
  h.p.openDirectOrder();h.p.openDirectOrder();
  assert.equal(h.urls.length,1);
  assert.match(h.urls[0],/category=EXPERIENCE&recordId=123&recordCode=VX123&submissionClientRequestId=dx%3A/);
  assert.equal(h.submission.acknowledge('VERIFICATION','124',body.clientRequestId),false);
  assert.equal(h.submission.acknowledge('VERIFICATION','123',body.clientRequestId),true);
  assert.equal(h.storage.size,0);
});
for(const key of ['busy','locked','qualificationActive','bleRunning','bleAuthorizationSent','blePermanentlyClosed']){
  test('cannot switch to direct when '+key,async()=>{
    const h=fixture();h.p.setData({[key]:true});h.choose();
    assert.equal(h.p.data.directExperience,false);
    h.p.setData({directExperience:true});await h.p.submitDirectExperience();
    assert.equal(h.calls.length,0);
  });
}
test('normal and supplement stay out of direct submission',async()=>{
  for(const supplement of [true,false]){
    const h=fixture();h.p.setData({experience:false,supplement});h.choose();
    assert.equal(h.p.data.directExperience,false);
    h.p.setData({directExperience:true});await h.p.submitDirectExperience();
    assert.equal(h.calls.length,0);
  }
});
test('existing BLE progress, identity change or exhausted storage prevents sending a direct request',async()=>{
  for(const option of ['ble','user','storage']){
    const h=fixture(null,{progress:option==='ble'?{deviceResult:{status:2}}:null});
    h.choose();
    if(option==='user')h.changeUser();
    if(option==='storage')h.storage.set=()=>{throw Error('full')};
    await h.p.submit();assert.equal(h.calls.length,0);
  }
});
test('failed connection only resolves the original key, never creates a second request',async()=>{
  const h=fixture((action,body,n)=>{if(n===1)throw Error('timeout');return receipt(body.clientRequestId)});
  h.choose();await h.p.submit();
  assert.deepEqual(h.calls.map(x=>x.action),['createDirectExperience','resolveDirectExperience']);
  assert.equal(h.calls[0].data.clientRequestId,h.calls[1].data.clientRequestId);
  assert.equal(h.urls.length,1);assert.equal(h.submission.read('VERIFICATION').state,'CONFIRMED');
});
test('pending or mismatched replies never show success, locked after restart until original result is known',async()=>{
  const h=fixture((a,b)=>({...receipt(b.clientRequestId),recordStatus:'PENDING'}));
  h.choose();await h.p.submit();await h.p.submit();
  assert.equal(h.p.data.locked,true);assert.equal(h.p.data.directReceipt,null);
  assert.equal(h.calls.length,2);assert.equal(h.urls.length,0);
  const next=fixture(null,{storage:h.storage});
  next.p.setData({experience:false,supplement:true,locked:true});
  await next.p.recoverCurrentPending();
  assert.equal(next.calls[0].action,'resolveDirectExperience');
  assert.match(next.urls[0],/category=EXPERIENCE/);
});
test('closed response releases only the rejected key and discards old customer data',async()=>{
  const h=fixture((a,b,n)=>{if(n===1)throw Object.assign(Error('体验次数不足。'),{code:'DIRECT_QUOTA'});
    return {closed:true,clientRequestId:b.clientRequestId}});
  h.choose();await h.p.submit();
  assert.equal(h.storage.size,0);assert.equal(h.p.data.locked,false);assert.equal(h.p.data.customer,null);
  assert.match(h.p.data.message,/次数不足.*未扣次/);
});
test('late response cannot update another login, navigate or clear original lock',async()=>{
  let release;
  const h=fixture((a,b)=>new Promise(resolve=>{release=()=>resolve(receipt(b.clientRequestId))}));
  h.choose();const pending=h.p.submit();h.changeUser();release();await pending;
  assert.equal(h.storage.size,1);assert.equal(h.urls.length,0);assert.equal(h.p.data.directReceipt,null);
});
const event={verificationType:'EXPERIENCE',experienceMode:'DIRECT',unitCount:2,customerCode:'C9',teacherId:'8',
  storeId:'7',productId:'10',clientRequestId:'dx:test_123456789'};
function server(role='teacher',response=receipt(event.clientRequestId)){
  const calls=[];
  const caller=async()=>({role,teacherId:'8',storeId:'7',staffId:'5'});
  const deps={activeBusinessCaller:caller,activeVerificationPhotoCaller:caller,positiveDatabaseId:x=>String(x),
    sqlText:x=>"'"+x+"'",executeSql:async text=>{calls.push(text);return [{receipt:JSON.stringify(response)}]},
    fail:(message,code)=>{throw Object.assign(Error(message),{code})}};
  return {calls,run:(payload,action='createDirectExperience')=>direct(action,payload,deps)};
}
for(const role of ['store','hq','distributor','store_subaccount']){
  test(role+' cannot submit or resolve direct teacher quota',async()=>{
    const h=server(role);
    for(const action of ['createDirectExperience','resolveDirectExperience'])await assert.rejects(h.run(event,action),{code:'FORBIDDEN'});
    assert.equal(h.calls.length,0);
  });
}
test('direct server rejects invalid units, wrong teacher, scan payloads, NORMAL and SUPPLEMENT before writing',async()=>{
  const h=server();
  for(const update of [{teacherId:'7'},{unitCount:0},{unitCount:10},{unitCount:1.5},{unitCount:'1'},
    {verificationType:'NORMAL'},{verificationType:'SUPPLEMENT'},{experienceMode:'SCAN'},
    {faceEvidenceToken:'x'},{authorizationToken:'x'},{deviceResult:{status:2}},{clientRequestId:'old_key'},{message:'长'.repeat(501)}])
    await assert.rejects(h.run({...event,...update}),/老师|核销|体验/);
  assert.equal(h.calls.length,0);
});
test('only completed approved server receipts are reported as a successful direct experience',async()=>{
  for(const change of [{complete:false},{recordStatus:'PENDING'},{verificationCode:''},{unitCount:1},{verificationType:'NORMAL'}]){
    await assert.rejects(server('teacher',{...receipt(event.clientRequestId),...change}).run(event),{code:'DIRECT_UNKNOWN'});
  }
  const h=server();assert.equal((await h.run(event)).recordStatus,'APPROVED');
  assert.equal(h.calls.length,1);assert.match(h.calls[0],/^SELECT public.direct_experience_v120/);
});
for (const brand of [false,true]) {
  test((brand?'brand':'staff')+' machine detail identifies direct experience only after scoped order lookup',async()=>{
    const fn=brand?'distributorPortal':'faceRecognition';
    const code=fs.readFileSync(__dirname+'/../cloudfunctions/'+fn+'/index.js','utf8');
    const start=code.indexOf(brand?'async function photoRead(':'async function getVerificationMachineInfo(');
    const method=code.slice(start,code.indexOf('\n}',start)+2);
    const row={id:'123',verification_type:'EXPERIENCE',verification_code:'VX123',mode_prefix:'dx:',idempotency_key:event.clientRequestId};
    let visible=true,lookups=0,deviceReads=0;
    async function exactVerification(){lookups++;if(!visible)throw Error('scope');return row}
    const context={exactVerification,verificationPhotoContext:async()=>({record:await exactVerification(),verificationId:row.id}),
      executeSql:async sql=>{assert.match(sql,/FINALIZED/);deviceReads++;return [{device_id:'QA'}]},
      fail:msg=>{throw Error(msg)}};
    vm.runInNewContext(method,context);
    const run=(recordCode='VX123')=>brand?context.photoRead('getVerificationMachineInfo',{recordCode}):context.getVerificationMachineInfo({recordCode});
    const directResult=await run();
    assert.equal(directResult.experienceMode,'DIRECT');assert.equal(directResult.machineNumber,'');
    await assert.rejects(run('VX124'),/工单/);
    visible=false;await assert.rejects(run(),/scope/);assert.equal(lookups,3);assert.equal(deviceReads,0);
    visible=true;row.idempotency_key='legacy';row.mode_prefix='leg';
    assert.equal((await run()).machineNumber,'QA');
    row.verification_type='NORMAL';assert.equal((await run()).machineNumber,'QA');
    row.verification_type='SUPPLEMENT';assert.equal((await run()).machineNumber,'');
    assert.equal(deviceReads,2);
  });
}
