// This module is loaded only while an authenticated HQ view is visible.
// Credentials are short-lived and stay in memory. The SDK owns its transport.
const { callStaff } = require("../../services/api");
let disposing = Promise.resolve();
function connect(onChanged, onUnavailable) {
  let closed=false, chat=null, connected=false;
  const handlers=[];
  function close() {
    if (closed) return;
    closed=true;
    if (!chat) return;
    for (const [type, handler] of handlers) chat.off(type,handler);
    disposing=Promise.resolve().then(()=>chat.destroy()).catch(()=>{});
  }
  function fail(error) {
    if (closed) return;
    close();
    const blocked=/not in domain list|不在以下.*合法域名|不在合法域名/i.test(error?.errMsg || error?.message || '');
    onUnavailable({code:error?.code,retryable:!blocked && error?.retryable!==false});
  }
  function ready() {
    if (!closed && !connected) { connected=true; onChanged(); }
  }
  async function start() {
    const {ticket}=await callStaff("getReviewIMTicket",{platform:"mini"});
    await disposing;
    if (closed) return;
    const lib=require("./lite-chat-basic");
    const sdk=lib.default || lib;
    const {SDKAppID,userID,userSig}=ticket;
    chat=sdk.create({SDKAppID});
    chat.setLogLevel(4);
    function on(type,handler) { chat.on(type,handler); handlers.push([type,handler]); }
    on(sdk.EVENT.SDK_READY,ready);
    on(sdk.EVENT.SDK_NOT_READY,()=>{connected=false;});
    on(sdk.EVENT.NET_STATE_CHANGE,({data})=>{
      if (data?.state!==sdk.TYPES.NET_STATE_CONNECTED) connected=false;
      else if (chat.isReady()) ready();
    });
    on(sdk.EVENT.MESSAGE_RECEIVED,({data})=>{
      if (!closed && Array.isArray(data) && data.some(message=>message.from==="administrator" &&
          message.to===userID && message.type===sdk.TYPES.MSG_CUSTOM &&
          message.payload?.data==="pending-reviews-changed-v1")) onChanged();
    });
    on(sdk.EVENT.KICKED_OUT,event=>{
      const expired=sdk.TYPES.KICKED_OUT_USERSIG_EXPIRED;
      fail({retryable:!!expired && event?.data?.type===expired});
    });
    await chat.login({userID,userSig});
    if (!closed && chat.isReady()) ready();
  }
  start().catch(fail);
  return close;
}
// One bounded retry per startup or network transition. A successful login
// emits a catch-up signal for orders that arrived before the SDK was ready.
function subscribe(onChanged, onUnavailable, onNetwork, active=()=>true) {
  let closed=false, blocked=false, cancel, retry=null, previous='';
  function stop() {
    if (retry!==null) clearTimeout(retry);
    retry=null;
    cancel?.();
    cancel=null;
  }
  function start(again=false) {
    if (closed || blocked || !active()) return;
    cancel=connect(onChanged,error=>{
      if (closed || !active()) return;
      blocked=error.retryable===false;
      onUnavailable(error);
      if (!closed && active() && !blocked && !again) {
        retry=setTimeout(()=>{retry=null;start(true);},2500);
      }
    });
  }
  function network(event) {
    if (closed || !active()) return;
    const type=event.isConnected===false ? 'none' : event.networkType || 'connected';
    if (type===previous) return;
    previous=type;
    stop();
    onNetwork(type!=='none');
    if (type!=='none') start();
  }
  const watch=typeof onNetwork==='function' && typeof wx!=='undefined'
    && typeof wx.onNetworkStatusChange==='function' && typeof wx.offNetworkStatusChange==='function';
  if (watch) wx.onNetworkStatusChange(network);
  start();
  return ()=>{
    if (closed) return;
    closed=true;
    if (watch) wx.offNetworkStatusChange(network);
    stop();
  };
}
module.exports={subscribe};
