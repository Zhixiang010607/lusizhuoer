"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {reviewEvents,TEMPLATES}=require("../cloudfunctions/faceRecognition/review-event");
const record={id:"81",created_now:true,record_status:"PENDING"};
function fixture(category,n=1,mode="OK"){
  const sends=[],results=[],queries=[];
  const sender=reviewEvents({
    env:{TENCENTCLOUD_SECRETID:"fixture",TENCENTCLOUD_SECRETKEY:"fixture",TENCENTCLOUD_SESSIONTOKEN:"fixture"},
    warn(){},sqlText:x=>"'"+x+"'",
    async executeSql(sql){
      queries.push(sql);
      if(sql.includes("delivery_state"))return [{enabled:mode!=="paused",installed:true,sdk_app_id:"1401179904"}];
      if(sql.includes("claim_review_event_v121")){
        assert(sql.includes("('"+category+"',81,"));
        return [{result:n>0?{category,phone:"+8613800000001",id:String(n--)}:null}];
      }
      if(sql.includes("start_hq_review_sms"))return [{result:mode!=="closed"}];
      if(sql.includes("finish_hq_review_sms"))results.push(sql);
      return [{result:true}];
    },
    clientFactory:()=>({async SendSms(p){
      sends.push(p.TemplateId);
      if(mode==="timeout")throw Error("network");
      return {RequestId:"mock",SendStatusSet:[{Code:"Ok",SerialNo:"123",PhoneNumber:p.PhoneNumberSet[0],SessionContext:p.SessionContext}]};
    }})
  });
  return {sender,sends,results,queries};
}
for(const category of Object.keys(TEMPLATES)){
  test("only new pending orders dispatch "+category+" to every eligible recipient",async()=>{
    const {sender,sends,queries,results}=fixture(category,8);
    for(const change of [{created_now:false},{record_status:"APPROVED"},{record_status:"REJECTED"}])await sender.afterCommit(category,{...record,...change});
    await sender.afterCommit("experience",record);await sender.afterCommit("normal",record);
    assert.equal(queries.length,0);
    await sender.afterCommit(category,record);
    assert.deepEqual(sends,Array(8).fill(TEMPLATES[category]));
    assert.equal(results.length,8);
    assert(results.every(sql=>sql.includes("'ACCEPTED'")));
  });
}
test("SMS timeout is recorded once, revoked recipient is skipped, no order exception",async()=>{
  for(const mode of ["timeout","closed"]){
    const {sender,sends,results}=fixture("recharge",1,mode);
    await sender.afterCommit("recharge",record);
    assert.equal(sends.length,mode==="timeout"?1:0);
    if(sends.length)assert.match(results[0],/'UNKNOWN'/);
  }
});

test("global pause keeps all four categories out of the sender, including new applications",async()=>{
  for (const category of Object.keys(TEMPLATES)) {
    const {sender,sends,queries,results}=fixture(category,1,"paused");
    assert.equal(await sender.ready(),false);
    await sender.afterCommit(category,record);
    assert.equal(sends.length,0);
    assert.equal(results.length,0);
    assert.equal(queries.length,2);
    assert(queries.every(x=>x.includes("delivery_state")));
  }
});
