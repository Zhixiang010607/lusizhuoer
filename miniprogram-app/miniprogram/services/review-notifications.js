const { callStaff } = require('./api');
const EMPTY = Object.freeze({ purchase:0, recharge:0, refund:0, verification:0 });

const listeners = new Set();
let uid='', generation=0, running=null, background=false, timer=null;
let stream=null, offline=false, retryPending=false;
const accessErrors=new Set(['ARCHIVED_ACCOUNT','FORBIDDEN','UNAUTHENTICATED','UNASSIGNED_IDENTITY','ACCOUNT_ARCHIVED','AUTH_SESSION_CHANGED']);
let state=emptyState();
function emptyState() { return { ready:false, syncing:false, counts:{...EMPTY}, total:0, revision:'', error:'', forbidden:false }; }
function owner() {
  try {
    const data=getApp().globalData;
    const session=data&&data.startupReady===true&&data.session;
    return session&&session.role==='hq'&&session.uid?String(session.uid):'';
  } catch(_) { return ''; }
}
function snapshot() { return {...state,counts:{...state.counts}}; }
function emit() { for(const listener of listeners)listener(snapshot()); }
function stopTimer() { retryPending=false; if(timer!==null){clearTimeout(timer);timer=null;} }
function reset(next, forbidden=false) {
  generation++; uid=next; disconnect(); state={...emptyState(),forbidden}; emit();
}
function visible() { return uid && owner()===uid && !background && listeners.size; }
function valid() { return visible() && !offline && !state.forbidden; }
function disconnect() {
  stopTimer();
  const previous=stream;
  stream=null;
  offline=false;
  previous?.close?.();
}
function listen() {
  if (stream) return;
  const link=stream={};
  const active=()=>link===stream && visible();
  function failed(error) {
    if (!active()) return;
    if (accessErrors.has(error?.code)) return reset(uid,true);
    state.error='实时提醒暂不可用';
    emit();
  }
  function network(online) {
    if (!active()) return;
    offline=!online;
    generation++;
    stopTimer();
    if (online) void refresh();
  }
  function change() {
    if (!active() || offline) return;
    if (timer!==null && !retryPending) return;
    stopTimer();
    timer=setTimeout(()=>{
      timer=null;
      if(active()) void refresh();
    },200);
  }
  if (!require.async) return failed();
  require.async("../pages/reviews/review-im.js").then(im=>{
    if(active()) link.close=im.subscribe(change,failed,network,active);
  }).catch(error=>{
    if(active()){failed(error);stream=null;}
  });
}
function decode(value) {
  const counts={};
  let total=0;
  for(const key of Object.keys(EMPTY)) {
    const n=Number(value?.counts?.[key]);
    if(!Number.isSafeInteger(n)||n<0)throw Error();
    counts[key]=n; total+=n;
  }
  if(!Number.isSafeInteger(total)||Number(value.total)!==total||!value.revision)throw Error();
  return {counts,total,revision:String(value.revision)};
}
function refresh(retry=false) {
  const account=owner();
  if(account!==uid)reset(account);
  if(!valid())return Promise.resolve();
  stopTimer();
  listen();
  generation++;
  if(running)return running;
  const task=(async()=>{
    while(valid()) {
      const requested=generation;
      // Only reset clears a confirmed badge.
      state={...state,syncing:true,error:''}; emit();
      try {
        const value=decode(await callStaff('getPendingReviewCounts'));
        if(requested!==generation){retry=false;continue;}
        if(!valid())return;
        state={...state,...value,ready:true,syncing:false,error:''}; emit(); return;
      } catch(error) {
        if(requested!==generation){retry=false;continue;}
        if(!valid())return;
        if(accessErrors.has(error?.code)) return reset(uid,true);
        if(!retry && timer===null && (error?.submissionUncertain || ['FUNCTION_INVOCATION_FAILED','DATABASE_ERROR'].includes(error?.code))) {
          retryPending=true;
          timer=setTimeout(()=>{
            timer=null;
            if(requested===generation && valid()) void refresh(true);
          },1500);
        }
        state={...state,syncing:false,error:'数量更新失败，点击重试'}; emit(); return;
      }
    }
  })();
  running=task;
  task.finally(()=>{if(running===task)running=null;});
  return task;
}
function subscribe(listener) {
  const account=owner();
  if(account!==uid || (!listeners.size && state.forbidden))reset(account);
  listeners.add(listener); listener(snapshot());
  if(account&&!background && listeners.size===1)void refresh();
  return ()=>{listeners.delete(listener);if(!listeners.size){generation++;disconnect();}};
}
function pause() { background=true;generation++;disconnect();state={...state,syncing:false}; }
function resume() {
  background=false;
  if(owner()!==uid)reset(owner());
  if(listeners.size)void refresh();
}
function invalidate() { return refresh(); }
module.exports={subscribe,invalidate,pause,resume,retryNow:invalidate};
