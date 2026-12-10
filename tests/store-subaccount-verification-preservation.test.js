"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const root=path.join(__dirname,".."),read=p=>fs.readFileSync(path.join(root,p),"utf8");
test("child account support only changes the shared identity lookup in faceRecognition",()=>{
 const file='cloudfunctions/faceRecognition/index.js';
 const mask=s=>{s=s.replace(/let hasStoreSubaccountBindings = false;\n/,'').replace('PHOTO_ONLY_FUNCTION ? "v14" : "v148"','PHOTO_ONLY_FUNCTION ? "v13" : "v147"');for(const name of ['getStoreBindingLayout','activeStoreCaller']){const start=s.indexOf('async function '+name+'('),end=s.indexOf('\n}',start)+2;assert.ok(start>=0&&end>start);s=s.slice(0,start)+'/* identity lookup */'+s.slice(end);}return s;};
 assert.equal(crypto.createHash('sha256').update(mask(read(file))).digest('hex'),'bd25bc5e48fd4855838df25ddbf376ba9f012a2e3997df8abc0582bf59f1ec36','face, device authorization, deduction and order-processing source must remain unchanged');
});
test("the approved Mini Program scanner and verification state machine remain byte-identical",()=>{
 for(const [file,expected] of [['services/ble-verification.js','53d399d9b00dbd1465ce5a4196d9a3ca1fff7d9acba33a7e1490ab17883f4ff8'],['pages/verification/index.js','be7401739842cc3f5695856e5f1edd9e48a5295a568df9f4eeee6308578ee72e']])assert.equal(crypto.createHash('sha256').update(read('miniprogram-app/miniprogram/'+file)).digest('hex'),expected);
});
