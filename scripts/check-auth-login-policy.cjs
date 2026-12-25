"use strict";
// Read-only deployment preflight. Never modifies providers or authentication users.
const fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process");
const config=require("../miniprogram-app/miniprogram/config/env");
const appId="wxb053c1bd6c684d8b";
function validatePolicy(snapshot,id=appId){
 const matches=[];
 function walk(value){
  if(Array.isArray(value)){value.forEach(walk);return;}
  if(!value||typeof value!=="object")return;
  if(value.Id===id&&Object.prototype.hasOwnProperty.call(value,"AutoSignUpWithProviderUser"))matches.push(value);
  Object.values(value).forEach(walk);
 }
 walk(snapshot);
 if(matches.length!==1)throw Error("无法唯一确认小程序身份源，登录策略检查未通过");
 const p=matches[0],flag=value=>String(value).toUpperCase();
 if(p.ProviderType!=="WX_MICRO_APP"||flag(p.On)!=="TRUE")throw Error("微信手机号登录未按预期启用");
 if(flag(p.AutoSignUpWithProviderUser)!=="FALSE")throw Error("陌生手机号仍可能自动注册认证账号，禁止按仅登录策略发布");
 if(flag(p.AutoSignInWhenPhoneNumberMatch)!=="TRUE")throw Error("已有账号的手机号关联登录未启用");
 if(flag(p.ReuseUserId)!=="FALSE"||flag(p.TransparentMode)!=="FALSE")throw Error("身份源UID策略与既有账号保留规则不一致");
 return {providerEnabled:true,automaticRegistration:false,existingPhoneAssociation:true,originalUidPolicyPreserved:true,readOnly:true};
}
function main(args){
 let snapshot;
 if(args.length===2&&args[0]==="--snapshot")snapshot=JSON.parse(fs.readFileSync(path.resolve(args[1]),"utf8"));
 else if(args.length===1&&args[0]==="--live"){
  const result=spawnSync("npx",["--yes","--package","@cloudbase/cli","cloudbase","api","tcb","GetProviders","--body",JSON.stringify({EnvId:config.envId}),"--json"],{encoding:"utf8",maxBuffer:8*1024*1024,timeout:60000});
  if(result.error||result.status!==0)throw Error("登录策略只读查询失败；未执行任何修改");
  const start=result.stdout.indexOf("{");if(start<0)throw Error("登录策略响应无效");snapshot=JSON.parse(result.stdout.slice(start));
 }else throw Error("用法：node scripts/check-auth-login-policy.cjs --live 或 --snapshot <JSON文件>");
 const policy=validatePolicy(snapshot);
 // Provider settings alone passed on the old build that created unbound users.
 // Exercise the bundled SDK with an offline transport before accepting a release.
 if(args[0]==="--live"){
  const test=spawnSync(process.execPath,[path.resolve(__dirname,"../tests/verify-phone-login-sdk.cjs")],{encoding:"utf8",timeout:20000});
  if(test.error||test.status!==0)throw Error("小程序快捷登录请求检查未通过，请核对构建的 npm 依赖和禁止注册参数");
  const request=JSON.parse(test.stdout);
  if(request.forcedLoginOnly!==true)throw Error("未确认快捷登录强制禁止注册");
  policy.requestCheck=request;
 }
 console.log(JSON.stringify(policy));
}
if(require.main===module){try{main(process.argv.slice(2));}catch(error){console.error(error instanceof SyntaxError?"登录策略响应不是有效JSON":error.message);process.exitCode=1;}}
module.exports={validatePolicy};
