"use strict";
// Same module ships in both function roots. Only the HQ action in staffAccount
// issues a short-lived, non-admin login. No caller controls the recipient list.
const crypto = require("node:crypto");
const ADMIN = "administrator";
const EVENT = "pending-reviews-changed-v1";
function createReviewIM({executeSql, env=process.env, request=globalThis.fetch,
                         sign=(app,key,id,seconds)=>new (require("tls-sig-api-v2").Api)(app,key).genUserSig(id,seconds),
                         warn=console.warn}) {
  const app = Number(env.REVIEW_IM_APP_ID);
  const key = env.REVIEW_IM_KEY;
  const configured = Number.isSafeInteger(app) && /^[1-9]\d{9}$/.test(String(app)) &&
    typeof key === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(key);
  function identity(staffId,platform) {
    if (!/^[1-9]\d*$/.test(String(staffId)) || !["mini","web"].includes(platform)) throw Error("Invalid review identity");
    // Distinct channels keep a Web sign-in from replacing the same person's Mini Program.
    return "r_"+crypto.createHmac("sha256",key).update("review/"+platform+"/"+staffId).digest("hex").slice(0,28);
  }
  function ticket(profile,platform) {
    if (!configured || profile?.role!=="hq" || profile.accountStatus!=="ACTIVE" || !profile.staffId) return null;
    const userID=identity(profile.staffId,platform);
    return {SDKAppID:app,userID,userSig:sign(app,key,userID,86400)};
  }
  async function api(path,body,signal) {
    const random=crypto.randomInt(1,0xffffffff);
    const query=new URLSearchParams({sdkappid:String(app),identifier:ADMIN,
      usersig:sign(app,key,ADMIN,120),random:String(random),contenttype:"json"});
    const response=await request("https://console.tim.qq.com/v4/openim/"+path+"?"+query,
      {method:"POST",headers:{"Content-Type":"application/json"},redirect:"error",signal,body:JSON.stringify(body)});
    if (!response.ok) throw Error("IM transport unavailable");
    const result=await response.json();
    // Tencent returns SomeError when one platform has never logged in (70107).
    // Only presence queries can use partial results, never a send or a probe.
    const partialPresence=path==="query_online_status" && !body.To_Account.includes(ADMIN) &&
      result.ActionStatus==="SomeError" && Array.isArray(result.QueryResult) &&
      Array.isArray(result.ErrorList) && result.ErrorList.length>0;
    if (result.ErrorCode!==0 || (result.ActionStatus!=="OK" && !partialPresence)) throw Error("IM request rejected");
    return result;
  }
  async function bounded(operation) {
    const abort=new AbortController();
    let timer;
    try {
      return await Promise.race([operation(abort.signal),new Promise((_,reject)=>{
        timer=setTimeout(()=>{abort.abort();reject(Error("IM unavailable"));},2200);
      })]);
    } catch (_) {
      // A provider error may include the privileged request URL. Never log it.
      warn("review-im-unavailable");
      return false;
    } finally {clearTimeout(timer);}
  }
  async function notify() {
    if (!configured) return false;
    return bounded(async signal=>{
      const rows=await executeSql("SELECT id::text AS staff_id FROM public.staff_accounts WHERE role_code='hq' AND account_status='ACTIVE' AND auth_uid IS NOT NULL ORDER BY id");
      if (!rows?.length || signal.aborted) return false;
      const recipients=[...new Set(rows.flatMap(row=>["mini","web"].map(platform=>identity(row.staff_id,platform))))];
      // Query IM presence only on a committed change. Do not create offline users.
      const status=await api("query_online_status",{To_Account:recipients},signal);
      const failed=new Set((status.ErrorList||[]).map(x=>x.To_Account));
      const online=[...new Set((status.QueryResult||[]).filter(x=>x.Status==="Online" &&
        recipients.includes(x.To_Account) && !failed.has(x.To_Account)).map(x=>x.To_Account))];
      if (!online.length) return true;
      const result=await api("batchsendmsg",{SyncOtherMachine:2,OnlineOnlyFlag:1,To_Account:online,
        MsgRandom:crypto.randomInt(1,0xffffffff),MsgBody:[{MsgType:"TIMCustomElem",
          MsgContent:{Data:EVENT,Desc:"",Ext:""}}]},signal);
      if (result.ErrorList?.length) throw Error("IM delivery incomplete");
      return true;
    });
  }
  async function probe() {
    if (!configured) return false;
    return bounded(async signal=>{await api("query_online_status",{To_Account:[ADMIN]},signal);return true;});
  }
  return {ticket,notify,probe};
}
module.exports={createReviewIM};
