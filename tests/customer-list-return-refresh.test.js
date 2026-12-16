'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function page(name){let p;const routes=[];vm.runInNewContext(fs.readFileSync(path.resolve('miniprogram-app/miniprogram/pages',name,'index.js'),'utf8'),{
 Page:x=>p=x,require:id=>{
  if(id.endsWith('/query-tools'))return require('../miniprogram-app/miniprogram/services/query-tools');
  if(id.endsWith('/customer-age'))return require('../miniprogram-app/miniprogram/services/customer-age');
  if(id.endsWith('/home-dashboard'))return require('../miniprogram-app/miniprogram/services/home-dashboard');
  return {};
 },wx:{navigateTo:x=>routes.push(x.url)}});
 p.data=structuredClone(p.data);p.setData=x=>Object.assign(p.data,x);return{p,routes};}
for(const name of ['customers','records','inactive-customers','low-balance-customers'])test(name+' refreshes only after a customer visit, preserving filter choices',async()=>{
 const {p,routes}=page(name);Object.assign(p.data,{selectedStoreId:'7',statusIndex:2,processIndex:1,searched:true,session:{role:'hq'}});
 const calls=[];p.load=async n=>calls.push(n);p.loadBoth=async()=>calls.push('both');
 await p.onShow();assert.equal(calls.length,0);
 p.openCustomer({currentTarget:{dataset:{code:'QA-C'}}});assert.equal(routes.length,1);
 await p.onShow();assert.deepEqual(calls,[['customers','records'].includes(name)?1:'both']);
 await p.onShow();assert.equal(calls.length,1);
 assert.equal(p.data.selectedStoreId,'7');assert.equal(p.data.statusIndex,2);assert.equal(p.data.processIndex,1);
});
for(const name of ['inactive-customers','low-balance-customers'])test(name+' does not query unsearched warnings or bypass team profile restrictions',async()=>{
 const {p,routes}=page(name);p.loadBoth=async()=>{throw Error('unsearched warning must remain idle')};
 p.data.searched=false;p._needsCustomerRefresh=true;await p.onShow();assert.equal(p._needsCustomerRefresh,false);
 p.data.teamScope=true;p.openCustomer({currentTarget:{dataset:{code:'QA-C'}}});assert.equal(routes.length,0);assert.equal(p._needsCustomerRefresh,false);
});
test('brand store navigation schedules one authorized reload after returning',async()=>{
 const {p,routes}=page('distributors');p.sameOwner=()=>true;p.data.stores=[{id:'7'}];let reads=0;p.read=async()=>{reads++;};
 p.openStore({currentTarget:{dataset:{id:'other'}}});assert.equal(routes.length,0);
 p.openStore({currentTarget:{dataset:{id:'7'}}});assert.equal(routes.length,1);await p.onShow();await p.onShow();assert.equal(reads,1);
});

test('record details also refresh the original read-only query after returning',async()=>{
 const {p,routes}=page('records');p.data.recordType='VERIFICATION';let count=0;p.load=async()=>count++;
 p.openRecord({currentTarget:{dataset:{id:'8',code:'VX-QA'}}});assert.equal(routes.length,1);
 await p.onShow();assert.equal(count,1);await p.onShow();assert.equal(count,1);
});
