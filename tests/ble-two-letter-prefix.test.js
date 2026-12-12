'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const client = fs.readFileSync(path.join(root, 'miniprogram-app/miniprogram/services/ble-verification.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'cloudfunctions/faceRecognition/index.js'), 'utf8');
const ble = require('../miniprogram-app/miniprogram/services/ble-verification');
const restore = require('./helpers/ble-prefix-baseline');
const nonce = '00112233445566778899aabbccddeeff';
const signature = '41638537597196183052aecgeigdifkh';
function declaration(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, name);
  const from = source.slice(start - 6, start) === 'async ' ? start - 6 : start;
  return source.slice(from, source.indexOf('\n}', from) + 2);
}
const serverIdentity = new Function(`${declaration(server, 'isSupportedVerificationDeviceSerial')}\n${declaration(server, 'verificationBleName')}\nreturn {valid:isSupportedVerificationDeviceSerial,name:verificationBleName};`)();
const chooseName = new Function(`${declaration(client, 'deviceName')}\nreturn deviceName;`)();
const prefixes = Array.from({length:26}, (_,a) => Array.from({length:26}, (_,b) => String.fromCharCode(a+65,b+65))).flat();

test('all 676 prefixes agree across QR input, backend identity, and actual broadcast fields', () => {
  for (const prefix of prefixes) {
    const sn = `${prefix}001122334455`, name = `${prefix}-334455`;
    for (const qr of [`nc://bind?sn=${sn}&code=123456`, `${sn},123456`, `${sn.toLowerCase()}|123456`]) {
      assert.deepEqual(ble.parseDeviceQr(qr), {sn, code:'123456'});
    }
    assert.equal(serverIdentity.valid(sn), true);
    assert.equal(serverIdentity.name(sn), name);
    assert.equal(chooseName({name:'HC-08',localName:name}), name);
    assert.equal(chooseName({name,localName:'HC-08'}), name);
    const session = new ble.BleVerificationSession({qualification:{expectedDeviceType:'lusikangcheng'}});
    session.connectedBleName = name;
    assert.deepEqual(session.validateInfo({sn}, {q:1,c:'i',s:1,n:nonce}), {
      device_id:sn, device_type:'lusikangcheng', ble_name:name, status:1, nonce
    });
  }
});

test('legacy NCM remains valid and invalid identity envelopes remain rejected', () => {
  const sn='NCM00112233445';
  assert.deepEqual(ble.parseDeviceQr(`${sn};123456`), {sn,code:'123456'});
  assert.equal(serverIdentity.name(sn),'NCM-233445');
  for (const bad of ['L001122334455','LSS001122334455','LS00112233445','LS0011223344550','L1001122334455','中S001122334455','LS00112233445G','LS001122334455junk','LS001122\n334455']) {
    assert.equal(serverIdentity.valid(bad),false,bad);
    assert.throws(()=>ble.parseDeviceQr(`nc://bind?sn=${encodeURIComponent(bad)}&code=123456`),{code:'BLE_QR_INVALID'});
  }
  for (const code of ['12345','1234567','abcdef']) assert.throws(()=>ble.parseDeviceQr(`LS001122334455,${code}`),{code:'BLE_QR_INVALID'});
});

test('same six-digit tail never permits crossing prefixes or conflicting identity fields', () => {
  const sn='LS001122334455';
  const session=new ble.BleVerificationSession({qualification:{expectedDeviceType:'lusikangcheng'}});
  for (const name of ['LA-334455','ZZ-334455','ls-334455','LS-334456']) {
    session.connectedBleName=name;
    assert.throws(()=>session.validateInfo({sn},{q:1,c:'i',s:1,n:nonce}),{code:'BLE_NAME_MISMATCH'});
  }
  assert.equal(chooseName({name:'LS-334455',localName:'LA-334455'}),'');
  const full={device_id:sn,device_type:'lusikangcheng',ble_name:'LS-334455',status:1,nonce};
  for (const [patch,code] of [[{device_id:'LA001122334455'},'BLE_DEVICE_ID_MISMATCH'],[{device_type:'LASER-BLE'},'BLE_DEVICE_TYPE_MISMATCH'],[{ble_name:'LA-334455'},'BLE_NAME_MISMATCH'],[{status:0},'BLE_DEVICE_NOT_READY'],[{nonce:'bad'},'BLE_NONCE_INVALID']]) {
    assert.throws(()=>session.validateInfo({sn},{...full,...patch}),{code});
  }
});

const replaySource=fs.readFileSync(path.join(root,'tests/ble-three-project-profiles.test.js'),'utf8');
function replayFor(serial) {
  const replay=declaration(replaySource,'replayWireProtocol').replace("session.connectedBleName = 'LA-334455'",'session.connectedBleName = serial.slice(0,2) + "-" + serial.slice(-6)');
  return new Function('assert','fs','path','root','vm','nonce','signature','serial',`${replay}\nreturn replayWireProtocol;`)(assert,fs,path,root,vm,nonce,signature,serial);
}
test('LS and arbitrary prefixes retain the exact 20-byte wire commands and single finalization',async()=>{
  const original=await replayFor('LA001122334455')('lusikangcheng');
  for (const prefix of ['LS','HY','ZZ','AA']) {
    const sn=prefix+'001122334455';
    const trace=await replayFor(sn)('lusikangcheng');
    assert.equal(trace.replaceAll(sn,'LA001122334455').replaceAll(prefix+'-334455','LA-334455'),original);
  }
});

test('entire client and backend preserve the pre-change baseline outside approved identity lines',()=>{
  const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
  assert.equal(digest(restore(client)),'0c23fdb81208f93853148a76e8ba44741afc83de594d4b2fee0fadab1df16a48');
  assert.equal(digest(restore(server)),'01d4e424a6e032e43507c0a2a28b3182fb53458828d82c953cca724113a59257');
});

test('server retains qualification, unit, project, nonce, and exact identity guards', async()=>{
  const prefixSource=declaration(server,'issueVerificationBleAuthorization').split('  const otherLiveAuthorizationRows')[0];
  const fail=(message,code)=>{throw Object.assign(Error(message),{code});};
  function issue(qualPatch={}) {
    let sqlCalls=0;
    const method=new Function('fail','executeSql',`${declaration(server,'isSupportedVerificationDeviceSerial')}\n${declaration(server,'verificationBleName')}\n${declaration(server,'isHc08CompactDeviceType')}\n${declaration(server,'isAutomaticHc08DeviceType')}\nconst activeBusinessCaller=async()=>({storeId:1,staffId:1});const requireVerificationBleSchema=async()=>{};const sqlText=v=>"'"+v+"'";\n${prefixSource}\nreturn true; }\nreturn issueVerificationBleAuthorization;`)(fail,async()=>{sqlCalls++;return [{id:1,valid_seconds:60,expected_device_type:'lusikangcheng',unit_count:2,...qualPatch}];});
    return {method,calls:()=>sqlCalls};
  }
  const event={qualificationToken:'a'.repeat(48),qrSn:'LS001122334455',qrCode:'123456',deviceInfo:{device_id:'LS001122334455',device_type:'lusikangcheng',ble_name:'LS-334455',nonce,status:1}};
  assert.equal(await issue().method(event),true);
  for (const [patch,code] of [[{device_id:'LA001122334455'},'BLE_DEVICE_ID_MISMATCH'],[{ble_name:'LA-334455'},'BLE_NAME_MISMATCH'],[{nonce:'bad'},'BLE_NONCE_INVALID'],[{status:2},'BLE_DEVICE_NOT_READY']]) {
    const h=issue();await assert.rejects(h.method({...event,deviceInfo:{...event.deviceInfo,...patch}}),{code});assert.equal(h.calls(),0);
  }
  for (const units of [1,9]) assert.equal(await issue({unit_count:units}).method(event),true);
  for (const units of [0,10,999,1.5]) await assert.rejects(issue({unit_count:units}).method(event),{code:'INVALID_UNIT_COUNT'});
  await assert.rejects(issue({valid_seconds:0}).method(event),{code:'BLE_QUALIFICATION_EXPIRED'});
  await assert.rejects(issue({expected_device_type:'LASER-BLE'}).method(event),{code:'BLE_DEVICE_TYPE_MISMATCH'});
});

const discoveryFixture=fs.readFileSync(path.join(root,'tests/ble-discovery-runtime.test.js'),'utf8');
const harness=new Function('assert','vm','source',`${declaration(discoveryFixture,'harness')}\nreturn harness;`)(assert,vm,client);
test('actual scanning finds all 676 prefixes through early broadcasts and cached device lists',async()=>{
 for (let i=0;i<prefixes.length;i++) {
  const prefix=prefixes[i],sn=prefix+'001122334455',target={deviceId:'synthetic-target',localName:prefix+'-334455'};
  const h=harness(i%2 ? options=>options.success({devices:[target]}) : undefined);
  const pending=h.session.discover({sn});
  if(i%2===0)h.emit(target);
  h.start().success({});
  assert.equal(await pending,target);assert.equal(h.timers.size,0);
 }
});
test('actual scan ignores same-tail foreign prefix and conflicting names then accepts correct device',async()=>{
 const h=harness(), pending=h.session.discover({sn:'LS001122334455'});
 h.emit({deviceId:'foreign',name:'LA-334455'},{deviceId:'ambiguous',name:'LS-334455',localName:'LA-334455'});
 h.start().success({});
 await Promise.resolve();
 const target={deviceId:'correct',name:'LS-334455'};h.emit(target);
 assert.equal(await pending,target);assert.equal(h.timers.size,0);
});

test('all 13 current Lusikangcheng names still select the same compact project protocol',()=>{
 const classify=new Function('require',`${declaration(server,'verificationDeviceType')}\nlet pinyinFunction=null;return verificationDeviceType;`)(()=>({pinyin:()=>[]}));
 const projects=JSON.parse(fs.readFileSync(path.join(root,'docs/ble/2026-12-03-lusikangcheng-13-projects.json'))).projects;
 for(const project of projects) assert.equal(classify(project.name.replace('综合养护','一卡通')),'lusikangcheng');
 const command=declaration(client,'compactAuthorizationCommand');
 assert.match(command,/c: "a"/);
});
