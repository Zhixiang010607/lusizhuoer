// This module is loaded only while an authenticated HQ view is visible.
// Credentials are short-lived and stay in memory. The SDK owns its transport.
const { callStaff } = require("../../services/api");
let disposing = Promise.resolve();
function subscribe(onChanged, onUnavailable) {
  let closed=false, chat=null, connected=false;
  const handlers=[];
  function close() {
    if (closed) return;
    closed=true;
    if (!chat) return;
    for (const [type, handler] of handlers) chat.off(type,handler);
    disposing=Promise.resolve().then(()=>chat.destroy()).catch(()=>{});
  }
  function fail() {
    if (closed) return;
    close();
    onUnavailable();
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
    on(sdk.EVENT.KICKED_OUT,fail);
    await chat.login({userID,userSig});
    if (!closed && chat.isReady()) ready();
  }
  start().catch(fail);
  return close;
}
module.exports={subscribe};
