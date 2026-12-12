'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
function declaration(source,name){const match=new RegExp('^(?:async )?function '+name+'\\(','m').exec(source);assert.ok(match,name);const end=source.indexOf('\n}',match.index);assert.ok(end>match.index);return source.slice(match.index,end+2);}
function context(){let reads=0;const row={id:'9',staff_id:'9',role_code:'distributor',account_status:'ACTIVE',teacher_id:'999',teacher_status:'ACTIVE',store_id:'999',store_status:'ACTIVE'};
 const sandbox={hasStoreSubaccountBindings:true,app:()=>({auth:()=>({getUserInfo:()=>({uid:'actual-distributor-uid'})})}),getStoreBindingLayout:async()=> 'stores',sqlText:v=>"'"+String(v).replace(/'/g,"''")+"'",fail:(message,code)=>{throw Object.assign(new Error(message),{code});},executeSql:async sql=>{assert.match(sql.trim(),/^SELECT\b/);assert.ok(sql.includes('actual-distributor-uid'));assert.ok(!sql.includes('forged-hq-uid'));reads++;return[row];}};
 vm.createContext(sandbox);return{sandbox,reads:()=>reads};}
const face=fs.readFileSync(path.join(root,'cloudfunctions/faceRecognition/index.js'),'utf8'),names=['activeStoreCaller','activeTeacherCaller','activeBusinessCaller','activeCustomerStatusCaller','activeScopedQueryCaller','activeCustomerProfileCaller','activeVerificationPhotoCaller'];
for(const name of names)test('legacy face/photo '+name+' rejects a distributor even with forged HQ/store/teacher fields',async()=>{
 const c=context();vm.runInContext(names.map(n=>declaration(face,n)).join('\n'),c.sandbox);
 await assert.rejects(c.sandbox[name]({uid:'forged-hq-uid',role:'hq',staffId:'1',storeId:'ALL',teacherId:'999'}),e=>e.code==='FORBIDDEN');assert.equal(c.reads(),1,'No second business/data read is reached');
});
test('legacy rating identity resolution does not adopt distributor as a global reviewer',async()=>{
 const c=context(),source=fs.readFileSync(path.join(root,'cloudfunctions/customerRating/index.js'),'utf8');vm.runInContext(declaration(source,'currentStaff'),c.sandbox);await assert.rejects(c.sandbox.currentStaff(),e=>e.code==='UNASSIGNED_IDENTITY');assert.equal(c.reads(),1);
});
test('legacy teacher account creation rejects distributor before any Auth mutation',async()=>{
 const c=context(),source=fs.readFileSync(path.join(root,'cloudfunctions/teacherCreate/index.js'),'utf8');vm.runInContext(declaration(source,'requireHq'),c.sandbox);await assert.rejects(c.sandbox.requireHq(),e=>e.code==='FORBIDDEN');assert.equal(c.reads(),1);
});
