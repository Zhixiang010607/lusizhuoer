"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {validatePolicy}=require("../scripts/check-auth-login-policy.cjs");
const id="wxb053c1bd6c684d8b";
const provider=()=>({Id:id,ProviderType:"WX_MICRO_APP",On:"TRUE",AutoSignUpWithProviderUser:"FALSE",AutoSignInWhenPhoneNumberMatch:"TRUE",ReuseUserId:"FALSE",TransparentMode:"FALSE",Config:{ClientSecret:"private-sentinel"}});
test("the manually provisioned account policy allows existing-phone login without auto-registration",()=>{
 const snapshot={data:{Data:[provider()]}};const before=JSON.stringify(snapshot);const result=validatePolicy(snapshot);
 assert.equal(result.automaticRegistration,false);assert.equal(result.existingPhoneAssociation,true);assert.equal(result.readOnly,true);
 assert.equal(JSON.stringify(snapshot),before);assert.doesNotMatch(JSON.stringify(result),/private-sentinel|ClientSecret/);
});
for(const value of ["TRUE","UNSPECIFIED",undefined,null])test("an unconfirmed or enabled registration flag fails closed: "+value,()=>{
 const p=provider();p.AutoSignUpWithProviderUser=value;assert.throws(()=>validatePolicy({Data:[p]}),/自动注册/);
});
for(const [key,value] of [["On","FALSE"],["ProviderType","EMAIL"],["AutoSignInWhenPhoneNumberMatch","FALSE"],["ReuseUserId","TRUE"],["TransparentMode","TRUE"]])test("unexpected provider policy rejects "+key,()=>{
 assert.throws(()=>validatePolicy({Data:[{...provider(),[key]:value}]}));
});
test("missing and duplicate identity sources cannot produce a false pass",()=>{
 for(const snapshot of [{},{Data:[]},{Data:[{...provider(),Id:"another-app"}]},{Data:[provider(),provider()]}])assert.throws(()=>validatePolicy(snapshot),/唯一确认/);
});
