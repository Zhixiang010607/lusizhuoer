'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.resolve(__dirname,'../miniprogram-app/miniprogram/services/session.js'),'utf8');
function device(i,{mismatch=false}={}){
 const uid='synthetic-device-'+i,role=['hq','teacher','store','distributor'][i%4],storage=new Map(),app={globalData:{}},calls=[],authEvents=[];
 const pause=()=>new Promise(r=>setImmediate(r));
 const auth={async signOut(){authEvents.push('out');},async signInWithPassword(){authEvents.push('password');await pause();return{data:{user:{uid}}};},async grantProviderToken(){await pause();return{provider_token:'grant-'+uid};},async signInWithProvider(args){assert.equal(args.force_disable_sign_up,true);assert.equal(args.provider_token,'grant-'+uid);authEvents.push('phone');await pause();return{user:{uid}};},async getSession(){return{data:{session:{user:{uid}}}};},async getCurrentUser(){await pause();return{uid};},async refreshSession(){await pause();},async getAccessToken(){await pause();return{accessToken:'synthetic'};}};
 const sandbox={module:{exports:{}},exports:{},Date,console,setTimeout,clearTimeout,getApp:()=>app,wx:{getAccountInfoSync:()=>({miniProgram:{appId:'fixture'}}),login:async()=>({code:'once-'+i}),getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),reLaunch(){},showToast(){}},require(id){
  if(id==='./cloudbase')return{getAuth:()=>auth};
  if(id==='./api')return{callStaff:async(...args)=>{calls.push(args);await pause();return{uid:mismatch?'unrelated-uid':uid,profile:{role,staffId:String(i+1),staffName:'示例'+i,teacherId:role==='teacher'?String(i+1):null,storeId:role==='store'?String(i+1):null}};}};
  throw Error(id);
 }};vm.runInNewContext(source,sandbox);
 return{api:sandbox.module.exports,uid,role,storage,app,calls,authEvents};
}
test('32 independent devices can sign in together without mixing UID, role or local session',async()=>{
 const devices=Array.from({length:32},(_,i)=>device(i));
 const results=await Promise.all(devices.map((d,i)=>i%2?d.api.wechatPhoneLogin('synthetic-once-'+i):d.api.passwordLogin('1390000'+String(i+1).padStart(4,'0'),'Aa1!synthetic')));
 devices.forEach((d,i)=>{assert.equal(results[i].uid,d.uid);assert.equal(results[i].role,d.role);assert.equal(d.app.globalData.session.uid,d.uid);assert.equal(d.api.readSession().uid,d.uid);assert.equal(d.calls.length,1);assert.deepEqual(d.calls[0],['session']);assert.equal(d.authEvents[0],'out');assert.equal(d.authEvents.filter(e=>e==='password'||e==='phone').length,1);});
});
test('a mismatched business UID fails closed without disturbing concurrent successful devices',async()=>{
 const bad=device(99,{mismatch:true}),good=device(100);
 const results=await Promise.allSettled([bad.api.wechatPhoneLogin('synthetic-code'),good.api.passwordLogin('13900000101','Aa1!synthetic')]);
 assert.equal(results[0].status,'rejected');assert.equal(bad.api.readSession(),null);assert.equal(bad.app.globalData.session,null);assert.equal(results[1].status,'fulfilled');assert.equal(good.api.readSession().uid,good.uid);
});
