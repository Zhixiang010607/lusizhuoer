const { callStaff } = require('./api');
const EMPTY = Object.freeze({ purchase:0, recharge:0, refund:0, verification:0 });

const listeners = new Set();
let uid='', generation=0, running=null, background=false, timer=null;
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
function stopTimer() { if(timer!==null){clearTimeout(timer);timer=null;} }
function reset(next) {
  generation++; uid=next; disconnect(); state=emptyState(); emit();
}
function valid(account) { return Boolean(account&&account===uid&&owner()===account&&!background&&listeners.size); }
let stream;
function disconnect() {
  stopTimer();
  stream?.close?.();
  stream=null;
}
function listen() {
  if (stream || state.forbidden) return;
  const link=stream={}, account=uid;
  const active=()=>link===stream && valid(account);
  function failed() {
    if (active()) {
      disconnect();
      state.error='实时提醒暂不可用';
      emit();
    }
  }
  function change() {
    if (!active() || timer!==null) return;
    timer=setTimeout(()=>{
      timer=null;
      if(active()) void refresh({force:true});
    },200);
  }
  if (!require.async) return failed();
  require.async("../pages/reviews/review-im.js").then(im=>{
    if(active()) link.close=im.subscribe(change,failed);
  }).catch(failed);
}
function decode(value) {
  const counts={};
  for(const key of Object.keys(EMPTY)) {
    const n=Number(value?.counts?.[key]);
    if(!Number.isSafeInteger(n)||n<0)throw Error('审核数量读取不完整');
    counts[key]=n;
  }
  const total=Object.values(counts).reduce((a,b)=>a+b,0);
  if(!Number.isSafeInteger(total)||Number(value.total)!==total||!value.revision)throw Error('审核数量读取不完整');
  return {counts,total,revision:String(value.revision)};
}
function refresh({force=false}={}) {
  const account=owner();
  if(account!==uid)reset(account);
  if(!valid(account))return Promise.resolve();
  if(force)stopTimer();
  listen();
  if(force||!running)generation++;
  if(force){state={...state,ready:false,syncing:true,error:''};emit();}
  if(running)return running;
  const task=(async()=>{
    while(valid(uid)) {
      const requested=generation, requestedOwner=uid;
      state={...state,syncing:true}; emit();
      try {
        const value=decode(await callStaff('getPendingReviewCounts'));
        if(requested!==generation||requestedOwner!==uid)continue;
        if(!valid(requestedOwner))return;
        state={...state,...value,ready:true,syncing:false,error:'',forbidden:false}; emit(); return;
      } catch(error) {
        if(requested!==generation||requestedOwner!==uid)continue;
        if(!valid(requestedOwner))return;
        const forbidden=['ARCHIVED_ACCOUNT','FORBIDDEN','UNAUTHENTICATED','UNASSIGNED_IDENTITY','ACCOUNT_ARCHIVED'].includes(String(error?.code||''));
        if(forbidden) disconnect();
        state={...state,ready:false,syncing:false,error:'数量更新失败，点击重试',forbidden}; emit(); return;
      }
    }
  })();
  running=task;
  task.finally(()=>{if(running===task)running=null;});
  return task;
}
function subscribe(listener) {
  const account=owner();
  if(account!==uid)reset(account);
  listeners.add(listener); listener(snapshot());
  if(account&&!background && listeners.size===1)void refresh({force:true});
  return ()=>{listeners.delete(listener);if(!listeners.size){generation++;disconnect();}};
}
function pause() { background=true;generation++;disconnect();state={...state,ready:false,syncing:false};emit(); }
function resume() {
  background=false;
  if(owner()!==uid)reset(owner());
  if(listeners.size)void refresh({force:true});
}
function invalidate() { return refresh({force:true}); }
function retryNow() { state={...state,forbidden:false};return refresh({force:true}); }
module.exports={subscribe,invalidate,pause,resume,retryNow};
