'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('miniprogram-app/miniprogram/services/review-notifications.js','utf8');
const imSource=fs.readFileSync('miniprogram-app/miniprogram/pages/reviews/review-im.js','utf8');
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject};}
function value(n,revision='r'+n){return{counts:{purchase:n,recharge:0,refund:0,verification:0},total:n,revision};}
function harness(role='hq',api=async()=>value(1),loadFailures=0){
 let handler=null, failed=null, subscriptions=0, network=null;
 let next=1,calls=0,active=0,maxActive=0;const timers=new Map(),app={globalData:{startupReady:true,session:{role,uid:'qa-a'}}},updates=[];
 const ctx={module:{exports:{}},require(id){assert.equal(id,'./api');return{callStaff:async action=>{assert.equal(action,'getPendingReviewCounts');calls++;active++;maxActive=Math.max(maxActive,active);try{return await api(calls)}finally{active--;}}};},getApp:()=>app,wx:{onNetworkStatusChange(fn){assert.equal(network,null);network=fn;},offNetworkStatusChange(fn){assert.equal(network,fn);network=null;}},setTimeout(fn,ms){const id=next++;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id)};
 // Exercise the real subpackage lifecycle, replacing only its SDK transport.
 const im={...ctx,module:{exports:{}},require(id){assert.equal(id,'../../services/api');return {};}};
 vm.runInNewContext(imSource,im);
 im.connect=(fn,fail)=>{
   subscriptions++;
   handler=fn;
   failed=fail;
   return ()=>{if(handler===fn){handler=null;failed=null;}};
 };
 ctx.require.async=async id=>{
   assert.equal(id,"../pages/reviews/review-im.js");
   if (loadFailures-- > 0) throw Error('network error loading subpackage');
   return im.module.exports;
 };
 vm.runInNewContext(source,ctx);const service=ctx.module.exports;return{service,app,updates,timers,network:()=>network,failIM(error={retryable:true}){const fn=failed;handler=failed=null;fn?.(error);},signal(){handler?.();},connected:()=>!!handler,subscriptions:()=>subscriptions,subscribe(){return service.subscribe(s=>updates.push(s));},calls:()=>calls,maxActive:()=>maxActive,tick(ms=200){assert.equal(timers.size,1);const[id,t]=[...timers][0];timers.delete(id);assert.equal(t.ms,ms);t.fn();},last:()=>updates[updates.length-1]};
}
test('HQ reads immediately, reads once per burst, stops when hidden, and forces foreground refresh',async()=>{const h=harness();const off=h.subscribe();await flush();assert.equal(h.calls(),1);assert.equal(h.last().total,1);assert.equal(h.timers.size,0);for(let i=0;i<50;i++)h.signal();assert.equal(h.timers.size,1);h.tick();await flush();assert.equal(h.calls(),2);h.service.pause();h.signal();assert.equal(h.connected(),false);assert.equal(h.timers.size,0);await h.service.invalidate();assert.equal(h.calls(),2);h.service.resume();await flush();assert.equal(h.calls(),3);off();assert.equal(h.timers.size,0);});
test('teacher, store, leader, invalid or not-yet-validated identity never requests counts',async()=>{for(const role of ['teacher','store','leader','']){const h=harness(role);h.subscribe();await h.service.invalidate();h.service.resume();await flush();assert.equal(h.calls(),0);assert.equal(h.timers.size,0);}const h=harness();h.app.globalData.startupReady=false;h.subscribe();await flush();assert.equal(h.calls(),0);});
test('post-review refresh serializes behind an old read and discards its stale response',async()=>{const old=deferred();const h=harness('hq',async n=>n===1?old.promise:value(0,'after'));h.subscribe();const refresh=h.service.invalidate();assert.equal(h.calls(),1);old.resolve(value(9,'before'));await refresh;await flush();assert.equal(h.calls(),2);assert.equal(h.maxActive(),1);assert.equal(h.last().total,0);assert(!h.updates.some(s=>s.ready&&s.revision==='before'));});
test('background late responses are discarded; return starts one fresh read',async()=>{const old=deferred();const h=harness('hq',async n=>n===1?old.promise:value(2));h.subscribe();h.service.pause();old.resolve(value(9));await flush();assert(!h.updates.some(s=>s.ready));assert.equal(h.timers.size,0);h.service.resume();await flush();assert.equal(h.calls(),2);assert.equal(h.last().total,2);});
test('switching identity cannot publish previous HQ counts or overlap requests',async()=>{const old=deferred();const h=harness('hq',async n=>n===1?old.promise:value(2,'new-user'));h.subscribe();h.app.globalData.session={role:'hq',uid:'qa-b'};const p=h.service.invalidate();old.resolve(value(9,'old-user'));await p;await flush();assert.equal(h.calls(),2);assert.equal(h.maxActive(),1);assert.equal(h.last().revision,'new-user');assert(!h.updates.some(s=>s.ready&&s.revision==='old-user'));h.app.globalData.session.role='teacher';await h.service.invalidate();assert.equal(h.last().total,0);assert.equal(h.timers.size,0);});
test('transient failure never becomes zero and recovers on signal; forbidden stops',async()=>{const h=harness('hq',async n=>{if(n===1)throw Error('network');return value(2)});h.subscribe();await flush();assert.equal(h.last().ready,false);assert.match(h.last().error,/重试/);assert.equal(h.timers.size,0);h.signal();h.tick();await flush();assert.equal(h.last().ready,true);assert.equal(h.last().total,2);const denied=harness('hq',async()=>{throw Object.assign(Error('no'),{code:'FORBIDDEN'})});denied.subscribe();await flush();assert.equal(denied.last().forbidden,true);assert.equal(denied.timers.size,0);});
test('two visible subscribers share one IM connection and one in-flight query',async()=>{const wait=deferred();const h=harness('hq',async n=>n===1?wait.promise:value(1));const a=h.subscribe(),b=h.subscribe();wait.resolve(value(1));await flush();assert.equal(h.maxActive(),1);assert.equal(h.timers.size,0);assert.equal(h.subscriptions(),1);a();assert.equal(h.connected(),true);h.signal();b();assert.equal(h.connected(),false);assert.equal(h.timers.size,0);});

test('confirmed badge survives revalidation and a transient count error, retries once and accepts a true zero', async()=>{
  const next=deferred();
  const h=harness('hq', async n=>n===1?value(3):n===2?next.promise:value(0));
  h.subscribe(); await flush();
  const i=h.updates.length;
  h.signal(); h.tick();
  assert.equal(h.last().ready,true);
  next.reject(Object.assign(Error('offline'),{submissionUncertain:true}));
  await flush();
  assert.ok(h.updates.slice(i).every(s=>s.total===3 && s.ready));
  h.tick(1500); await flush();
  assert.equal(h.last().total,0);
  assert.equal(h.last().ready,true);
  assert.equal(h.timers.size,0);
});

test('one transient retry only; a new signal replaces it and hiding cancels it', async()=>{
  const fail=async()=>{throw Object.assign(Error(),{code:'FUNCTION_INVOCATION_FAILED'});};
  const h=harness('hq',fail);
  const off=h.subscribe();await flush();
  h.signal(); h.tick(); await flush();
  h.tick(1500); await flush();
  assert.equal(h.calls(),3);
  assert.equal(h.timers.size,0);
  assert.equal(h.last().ready,false);
  await h.service.invalidate();
  assert.equal(h.timers.size,1);
  off();
  assert.equal(h.timers.size,0);
  assert.equal(h.network(),null);
});

test('IM bootstrap failure retries the connection only and a connected event catches up without navigation',async()=>{
  const h=harness('hq',async n=>value(n-1));
  h.subscribe(); await flush();
  h.failIM(); h.tick(2500); await flush();
  assert.equal(h.subscriptions(),2);
  assert.equal(h.calls(),1);
  h.signal(); h.tick(); await flush();
  assert.equal(h.last().total,1);
  h.failIM();
  assert.equal(h.timers.size,0);
  h.service.pause();
  h.service.resume();await flush();
  h.failIM({retryable:false});
  assert.equal(h.timers.size,0);
  assert.equal(h.last().total,2);
  h.network()({isConnected:true,networkType:'wifi'});
  await flush();
  assert.equal(h.connected(),false);
  assert.equal(h.last().total,3);
});

test('a subpackage load error keeps counts available and allows the next explicit refresh to reconnect',async()=>{
  const h=harness('hq',async n=>value(n),1);
  h.subscribe(); await flush();
  assert.equal(h.last().total,1);
  assert.equal(h.connected(),false);
  assert.equal(h.timers.size,0);
  await h.service.invalidate();await flush();
  assert.equal(h.subscriptions(),1);
  assert.equal(h.last().total,2);
});

test('network recovery reads pending orders and reconnects even when the original IM connection never started',async()=>{
  const h=harness('hq',async n=>value(n-1));
  const off=h.subscribe(); await flush();
  const network=h.network();
  h.failIM();
  network({isConnected:false,networkType:'none'});
  assert.equal(h.timers.size,0);
  await h.service.invalidate();
  assert.equal(h.calls(),1);
  for(let i=0;i<60;i++)network({isConnected:true,networkType:'wifi'});
  await flush();
  assert.equal(h.subscriptions(),2);
  assert.equal(h.last().total,1);
  network({isConnected:true,networkType:'4g'});await flush();
  assert.equal(h.last().total,2);
  h.service.pause();
  assert.equal(h.network(),null);
  network({isConnected:true,networkType:'wifi'});await flush();
  assert.equal(h.calls(),3);
  assert.equal(h.timers.size,0);
  off();
});

test('network loss invalidates a late zero; restored network serializes a fresh read for the active HQ',async()=>{
  const old=deferred();
  const h=harness('hq',async n=>n===2?old.promise:value(n));
  h.subscribe();await flush();
  h.signal();h.tick();
  h.network()({isConnected:false,networkType:'none'});
  h.network()({isConnected:true,networkType:'wifi'});
  old.resolve(value(0,'stale'));await flush();
  assert.equal(h.maxActive(),1);
  assert.equal(h.last().total,3);
  assert.ok(!h.updates.some(s=>s.revision==='stale'));
});

test('IM ticket denial and count denial both clear saved counts and stop listeners',async()=>{
  for(const denyTicket of [true,false]){
    const h=harness('hq',async n=>{
      if(n===1)return value(5);
      throw Object.assign(Error(),{code:'ACCOUNT_ARCHIVED'});
    });
    h.subscribe();await flush();
    assert.equal(h.last().total,5);
    if(denyTicket)h.failIM({code:'FORBIDDEN'});
    else await h.service.invalidate();
    assert.equal(h.last().forbidden,true);
    assert.equal(h.last().ready,false);
    assert.equal(h.last().total,0);
    assert.equal(h.network(),null);
    assert.equal(h.timers.size,0);
    assert.equal(h.connected(),false);
  }
});

test('switching identity during IM retry cancels the retry and ignores stale network events',async()=>{
  const h=harness();
  h.subscribe();await flush();
  const stale=h.network();
  h.failIM();
  h.app.globalData.session={role:'teacher',uid:'other'};
  await h.service.invalidate();
  stale({networkType:'wifi',isConnected:true});
  assert.equal(h.last().total,0);
  assert.equal(h.network(),null);
  assert.equal(h.timers.size,0);
  assert.equal(h.calls(),1);
});
