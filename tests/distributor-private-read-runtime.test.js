'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),{EventEmitter}=require('node:events');
const source=fs.readFileSync(path.resolve(__dirname,'../cloudfunctions/distributorPortal/index.js'),'utf8');
function fixture(response={}){
 const output={},calls=[];
 const context={module:{exports:output},exports:output,URL,Buffer,process:{env:{}},require(id){
  if(id==='@cloudbase/node-sdk'||id==='@cloudbase/manager-node')return{};
  if(id==='./read-model')return{createReadModel:()=>({parseSqlRows:()=>[]})};
  if(id==='node:https')return{get(url,options,callback){calls.push({url,options});const request=new EventEmitter();request.destroy=e=>request.emit('error',e);queueMicrotask(()=>{
   if(response.timeout)return request.emit('timeout');
   const res=new EventEmitter();res.statusCode=response.status??200;res.headers=response.headers||{};res.resume=()=>{};res.destroy=e=>res.emit('error',e);callback(res);
   for(const chunk of response.chunks||[Buffer.from('fixture')])res.emit('data',chunk);res.emit('end');
  });return request;}};
  throw Error('Unexpected dependency '+id);
 }};
 vm.runInNewContext(source+'\nmodule.exports.testOnly={signedObjectUrl,downloadPrivate};',context);
 return{...output.testOnly,calls};
}
test('private signatures accept only the exact environment, bucket, object and token',()=>{
 const f=fixture(),ref={bucketId:'verification-photos',objectName:'safe/object.jpg'},base='https://synthetic.api.tcloudbasegateway.com/v1/storages/object/sign/verification-photos/safe/object.jpg';
 for(const value of [base+'?token=one',base.replace('https://synthetic.api.tcloudbasegateway.com','')+'?token=two'])assert.match(f.signedObjectUrl({nested:{value}},ref,'synthetic'),/^https:\/\/synthetic\.api\.tcloudbasegateway\.com\//);
 for(const url of [base,base+'?token=one#fragment',base.replace('https:','http:')+'?token=one',base.replace('synthetic.api','other.api')+'?token=one',base.replace('/safe/object.jpg','/wrong.jpg')+'?token=one',base.replace('https://','https://user:password@')+'?token=one','https://127.0.0.1/private?token=one'])assert.equal(f.signedObjectUrl(url,ref,'synthetic'),'');
});
test('private reader enforces byte caps and request timeouts without a retry',async()=>{
 const cap=fixture({chunks:[Buffer.alloc(9)]});await assert.rejects(cap.downloadPrivate('https://synthetic.invalid/object',8),e=>e.code==='PRIVATE_READ_TOO_LARGE');assert.equal(cap.calls.length,1);
 const timeout=fixture({timeout:true});await assert.rejects(timeout.downloadPrivate('https://synthetic.invalid/object',8),e=>e.code==='PRIVATE_READ_TIMEOUT');assert.equal(timeout.calls.length,1);assert.equal(timeout.calls[0].options.timeout,12000);
});
test('private reader refuses redirects and requires exact partial-content bounds',async()=>{
 const redirect=fixture({status:302,headers:{location:'https://other.invalid/private'}});await assert.rejects(redirect.downloadPrivate('https://synthetic.invalid/object',8),e=>e.code==='PRIVATE_READ_FAILED');assert.equal(redirect.calls.length,1);
 for(const headers of [{},{'content-range':'bytes 0-3/99'}]){const f=fixture({status:206,headers});await assert.rejects(f.downloadPrivate('https://synthetic.invalid/object',4,{start:0,end:3,total:8}),e=>e.code==='PRIVATE_READ_FAILED');}
 const correct=fixture({status:206,headers:{'content-range':'bytes 0-3/8'},chunks:[Buffer.from('test')]});assert.equal((await correct.downloadPrivate('https://synthetic.invalid/object',4,{start:0,end:3,total:8})).toString(),'test');assert.equal(correct.calls[0].options.headers.Range,'bytes=0-3');
});
