"use strict";
const crypto = require("node:crypto");
const TEMPLATES = Object.freeze({purchase:"2769941",recharge:"2769944",refund:"2769946",verification:"2769949"});
const SIGN_NAME = "广州露思卓儿科技";
const field = rows => {
  const value=rows?.[0]?.result;
  return typeof value === "string" ? JSON.parse(value) : value;
};
const safeCode = value => /^[A-Za-z][A-Za-z0-9_.]{0,99}$/.test(String(value||"")) ? String(value) : "UNCONFIRMED";
const safeId = value => /^[A-Za-z0-9:_-]{1,200}$/.test(String(value||"")) ? String(value) : "";
function credentials(env) {
  // Refresh SCF's short-lived execution-role credentials on every invocation.
  const {TENCENTCLOUD_SECRETID:secretId,TENCENTCLOUD_SECRETKEY:secretKey,TENCENTCLOUD_SESSIONTOKEN:token}=env;
  return secretId && secretKey && token ? {secretId,secretKey,token} : null;
}
function officialClient(credential) {
  const {Client}=require("tencentcloud-sdk-nodejs/tencentcloud/services/sms/v20210111/sms_client");
  return new Client({credential,region:"ap-guangzhou",profile:{httpProfile:{endpoint:"sms.tencentcloudapi.com",protocol:"https://",reqTimeout:5}}});
}
function parseSendResult(response,phone,context) {
  const statuses=response?.SendStatusSet;
  const status=Array.isArray(statuses)&&statuses.length===1 ? statuses[0] : null;
  if (!status || status.PhoneNumber!==phone || status.SessionContext!==context || !safeId(response.RequestId)) {
    return {status:"UNKNOWN",code:"UNCONFIRMED_RESPONSE",request:"",serial:""};
  }
  if (status.Code === "Ok" && safeId(status.SerialNo)) {
    return {status:"ACCEPTED",code:"Ok",request:safeId(response.RequestId),serial:safeId(status.SerialNo)};
  }
  // A provider timeout/internal error does not prove non-acceptance.
  const code=safeCode(status.Code);
  const rejected=/^(InvalidParameter|InvalidParameterValue|UnauthorizedOperation|AuthFailure|LimitExceeded|FailedOperation\.(Sign|Template|PhoneNumber|InsufficientBalance|ContainsSensitiveWord|SmsSdkAppId))/.test(code);
  return {status:rejected?"REJECTED":"UNKNOWN",code,request:safeId(response.RequestId),serial:""};
}

// Internal post-commit hook only. No action accepts a recipient, template or
// source ID from a client. An SMS failure must never fail the committed order.
function reviewEvents({executeSql,sqlText,env=process.env,clientFactory=officialClient,warn=console.warn}) {
  async function configuration() {
    const [row]=await executeSql(`SELECT enabled,sdk_app_id,
      to_regprocedure('public.claim_review_event_v121(text,bigint,text)') IS NOT NULL AS installed
      FROM public.hq_review_sms_delivery_state WHERE singleton=TRUE`);
    const yes=x=>x===true || x==="true" || x==="t";
    if (!yes(row?.installed) || !yes(row?.enabled) || !/^140[0-9]{7}$/.test(row?.sdk_app_id)) return null;
    const role=credentials(env);
    if (!role) throw Error("SMS_ROLE_UNAVAILABLE");
    return {client:clientFactory(role),appId:row.sdk_app_id};
  }
  async function ready() {
    try { return typeof (await configuration())?.client?.SendSms==="function"; }
    catch (_) { return false; }
  }
  async function deliver(category,sourceId) {
    const config=await configuration();
    if (!config) return;
    const {client}=config;
    // The producer set is fixed at INSERT. Every successful lease consumes a
    // distinct job; one final empty claim ends this event, including >5 HQs.
    for (;;) {
      const token=crypto.randomBytes(16).toString("hex");
      const job=field(await executeSql(`SELECT public.claim_review_event_v121(${sqlText(category)},${sourceId},${sqlText(token)}) AS result`));
      if (!job) return;
      if(job.skipped) continue;
      if(!/^[1-9][0-9]*$/.test(String(job.id)) || job.category!==category || !/^\+861[3-9][0-9]{9}$/.test(job.phone)) throw Error("SMS_INVALID_JOB");
      // No provider call until a confirmed durable SENDING transition.
      if(field(await executeSql(`SELECT public.start_hq_review_sms_v96(${job.id},${sqlText(token)}) AS result`))!==true) continue;
      let outcome;
      const session=`review-${job.id}-${token}`;
      try {
        const response=await client.SendSms({PhoneNumberSet:[job.phone],SmsSdkAppId:config.appId,SignName:SIGN_NAME,
          TemplateId:TEMPLATES[job.category],TemplateParamSet:[],SessionContext:session});
        outcome=parseSendResult(response,job.phone,session);
      } catch (_) {
        // No request retry: a transport timeout can already have sent the SMS.
        // SDK errors may contain the phone or signature, so never log/store them.
        outcome={status:"UNKNOWN",code:"TRANSPORT_UNCONFIRMED",request:"",serial:""};
      }
      const saved=field(await executeSql(`SELECT public.finish_hq_review_sms_v96(${job.id},${sqlText(token)},${sqlText(outcome.status)},${sqlText(outcome.code)},${sqlText(outcome.request)},${sqlText(outcome.serial)}) AS result`));
      if(saved!==true) throw Error("SMS_RESULT_UNCONFIRMED");
      if(outcome.status!=="ACCEPTED") warn("review-sms-result",outcome.status);
    }

  }
  async function afterCommit(category,record) {
    if (!Object.hasOwn(TEMPLATES,category) || ![true,"true","t"].includes(record?.created_now)
        || record.record_status!=="PENDING" || !/^[1-9][0-9]*$/.test(String(record.id))) return;
    // Separate from the SMS switch. A failed IM notification cannot change the saved order.
    try { await require("./review-im").createReviewIM({executeSql,env,warn}).notify(); }
    catch (_) { warn("review-im-unavailable"); }
    try { await deliver(category,String(record.id)); }
    catch (_) { warn("review-sms-dispatch-unconfirmed",category); }
  }
  return {afterCommit,ready};
}
module.exports={reviewEvents,parseSendResult,TEMPLATES};
