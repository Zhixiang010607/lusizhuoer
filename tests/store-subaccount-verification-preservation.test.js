"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const root=path.join(__dirname,".."),read=p=>fs.readFileSync(path.join(root,p),"utf8");
test("child account support only changes the shared identity lookup in faceRecognition",()=>{
 const file='cloudfunctions/faceRecognition/index.js';
 const mask=s=>{s=s.replace(/let hasStoreSubaccountBindings = false;\n/,'').replace('PHOTO_ONLY_FUNCTION ? "v14" : "v148"','PHOTO_ONLY_FUNCTION ? "v13" : "v147"');for(const name of ['getStoreBindingLayout','activeStoreCaller']){const start=s.indexOf('async function '+name+'('),end=s.indexOf('\n}',start)+2;assert.ok(start>=0&&end>start);s=s.slice(0,start)+'/* identity lookup */'+s.slice(end);}return s;};
 assert.equal(crypto.createHash('sha256').update(mask(read(file))).digest('hex'),'bd25bc5e48fd4855838df25ddbf376ba9f012a2e3997df8abc0582bf59f1ec36','face, device authorization, deduction and order-processing source must remain unchanged');
});
test("BLE outside approved discovery and the verification state machine remain byte-identical",()=>{
 const ble=read('miniprogram-app/miniprogram/services/ble-verification.js'),start=ble.indexOf('  async discover(qr) {'),end=ble.indexOf('\n  async connect(device)',start);
 assert.ok(start>0&&end>start);
 assert.equal(crypto.createHash('sha256').update(ble.slice(0,start)+'  /* discovery-only change */\n'+ble.slice(end)).digest('hex'),'07933b0c2d1e0f12d01d1d21e70dbd2295f43c6d80b3081a7f16a2f232fc11ae');
 assert.equal(crypto.createHash('sha256').update(read('miniprogram-app/miniprogram/pages/verification/index.js')).digest('hex'),'be7401739842cc3f5695856e5f1edd9e48a5295a568df9f4eeee6308578ee72e');
});
