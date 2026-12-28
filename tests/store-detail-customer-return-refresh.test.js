'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const dashboard=require('../miniprogram-app/miniprogram/services/home-dashboard');
const pageSource=fs.readFileSync(require.resolve('../miniprogram-app/miniprogram/pages/store-detail/index.js'),'utf8');
function harness(){
 let page,active=20,archived=0,reads=0,responder;
 const routes=[];
 const result=()=>({store:{id:'7',store_code:'QA7',store_name:'隔离测试门店',store_status:'ACTIVE',customers:Array.from({length:Math.min(active,10)},(_,i)=>({customerCode:'QA-A-'+i,customerName:'活跃示例'+i})),customer_total:active,customer_page:1,customer_page_size:10,archived_customers:Array.from({length:Math.min(archived,10)},(_,i)=>({customerCode:'QA-Z-'+i,customerName:'封存示例'+i})),archived_customer_total:archived,archived_customer_page:1,archived_customer_page_size:10}});
 vm.runInNewContext(pageSource,{Page:p=>page=p,require:id=>id.endsWith('/home-dashboard')?dashboard:id.endsWith('/api')?{callStaff:async()=>({stores:[]}),callFace:async(action,payload)=>{
  if(action==='getStoreDashboard'){reads++;return responder?responder(payload):result();}
  if(action==='getStoreBusinessAnalytics')return{totals:{},products:[]};
  if(action==='queryStoreBusinessRecords')return{records:[],total:0,page:1,pageSize:10};
  throw Error('No business writes are permitted in this fixture');
 }}:{requireSession:()=>({role:'hq'})},wx:{navigateTo:x=>routes.push(x.url)}});
 page.data=structuredClone(page.data);page.setData=p=>Object.assign(page.data,p);
 Object.assign(page.data,{storeId:'7',storeRef:'7',account:{id:'7'}});
 return{page,routes,result,reads:()=>reads,counts:(a,z)=>{active=a;archived=z;},respond:f=>{responder=f;}};
}
const open=page=>page.openCustomer({currentTarget:{dataset:{code:'QA-CUSTOMER'}}});
test('HQ return after archiving two customers refreshes both groups while retaining the selected list',async()=>{
 const h=harness(),p=h.page;await p.load();assert.equal(p.data.archivedCustomers.total,0);
 p.selectStoreSection({currentTarget:{dataset:{section:'customers'}}});open(p);h.counts(18,2);
 await p.onShow();p.selectCustomerStatus({currentTarget:{dataset:{status:'ARCHIVED'}}});
 assert.equal(p.data.storeSection,'customers');assert.equal(p.data.activeCustomers.total,18);
 assert.equal(p.data.archivedCustomers.total,2);assert.equal(p.data.archivedCustomers.rows.length,2);
 assert.equal(h.reads(),2);assert.match(h.routes[0],/customer-detail/);
 await p.onShow();assert.equal(h.reads(),2,'the completed return must not schedule another refresh');
});
test('return after activation moves the customer back without switching away from archived tab',async()=>{
 const h=harness(),p=h.page;h.counts(18,2);await p.load();p.selectCustomerStatus({currentTarget:{dataset:{status:'ARCHIVED'}}});open(p);h.counts(19,1);await p.onShow();
 assert.equal(p.data.customerStatus,'ARCHIVED');assert.equal(p.data.archivedCustomers.total,1);assert.equal(p.data.activeCustomers.total,19);
});
test('return after a transfer refreshes the origin list, and ordinary list switching remains local',async()=>{
 const h=harness(),p=h.page;await p.load();open(p);h.counts(19,0);await p.onShow();
 assert.equal(p.data.activeCustomers.total,19);const before=h.reads();p.selectCustomerStatus({currentTarget:{dataset:{status:'ARCHIVED'}}});assert.equal(h.reads(),before);
});
test('first onShow and invalid customer links do not duplicate initial loading',async()=>{
 const h=harness(),p=h.page;await p.onShow();assert.equal(h.reads(),0);await p.load();await p.onShow();assert.equal(h.reads(),1);
 p.openCustomer({currentTarget:{dataset:{}}});await p.onShow();assert.equal(h.reads(),1);assert.equal(h.routes.length,0);
});
test('a pre-navigation reply cannot overwrite the freshly returned customer counts',async()=>{
 const h=harness(),p=h.page;await p.load();let reply;h.respond(()=>new Promise(r=>reply=r));const old=p.loadCustomerPage('ARCHIVED',1);
 open(p);h.respond(null);h.counts(18,2);await p.onShow();reply({store:{archived_customers:[],archived_customer_total:0}});await old;
 assert.equal(p.data.archivedCustomers.total,2);
});
test('return refresh failure is shown and unloading rejects its late data',async()=>{
 const h=harness(),p=h.page;await p.load();open(p);h.respond(async()=>{throw Error('名单暂时读取失败')});await p.onShow();assert.equal(p.data.error,true);assert.match(p.data.message,/名单暂时读取失败/);
 let resolve;h.respond(()=>new Promise(r=>resolve=r));open(p);const reading=p.onShow();p.onUnload();resolve(h.result());await reading;assert.equal(p.data.store,null);
});
test('return from any store child refreshes without relying on a customer click, and only once',async()=>{
 const h=harness(),p=h.page;await p.load();p.onHide();h.counts(18,2);
 await p.onShow();await p.onShow();assert.equal(h.reads(),2);
 assert.equal(p.data.archivedCustomers.total,2);assert.equal(p.data.activeCustomers.total,18);
});
