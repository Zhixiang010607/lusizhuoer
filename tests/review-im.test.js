"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const {createReviewIM}=require("../cloudfunctions/staffAccount/review-im");
const env={REVIEW_IM_APP_ID:"1600000001",REVIEW_IM_KEY:"fixture".repeat(10)};
const employee={staffId:17,role:"hq",accountStatus:"ACTIVE"};
const sign=(_,__,id)=>"fixture_"+id;
const flush=async()=>{for(let i=0;i<12;i++) await Promise.resolve();};
const respond=data=>({ok:true,json:async()=>({ActionStatus:"OK",ErrorCode:0,...data})});

test("both packages use the same protocol, ticket is limited to active HQ and platform-bound",()=>{
  const source=fs.readFileSync("cloudfunctions/staffAccount/review-im.js","utf8");
  assert.equal(source,fs.readFileSync("cloudfunctions/faceRecognition/review-im.js","utf8"));
  const im=createReviewIM({env,sign});
  for (const role of ["store","teacher","distributor","leader",""]) assert.equal(im.ticket({...employee,role},"mini"),null);
  assert.equal(im.ticket({...employee,accountStatus:"ARCHIVED"},"mini"),null);
  assert.equal(createReviewIM({env:{},sign}).ticket(employee,"mini"),null);
  assert.throws(()=>im.ticket(employee,"unknown"));
  const ids=new Set(["mini","web"].flatMap(platform=>[17,18].map(staffId=>im.ticket({...employee,staffId},platform).userID)));
  assert.equal(ids.size,4);
  assert.ok([...ids].every(id=>/^r_[0-9a-f]{28}$/.test(id)));
  const staff=fs.readFileSync("cloudfunctions/staffAccount/index.js","utf8");
  assert.match(staff,/action === "getReviewIMTicket"[\s\S]{0,60}requireReviewer\(caller\)[\s\S]{0,240}ticket\(caller.profile,event.platform\)/);
  for (const action of ["reviewOrder","reviewRetailProductPurchase"]) {
    assert.ok(staff.includes('const order = await '+action+'(caller, event);\n    await require("./review-im").createReviewIM({executeSql}).notify();'));
  }
});

test("only online HQ receive one signal per change without order or customer data, no database access when idle",async()=>{
  const sent=[],queries=[];
  const im=createReviewIM({env,sign,warn:()=>{},async executeSql(sql){
    queries.push(sql);
    return [{staff_id:"17"},{staff_id:"18"}];
  },async request(url,opts){
    const body=JSON.parse(opts.body);
    if (url.includes("/query_online_status?")) return respond({QueryResult:[
      {To_Account:body.To_Account[0],Status:"Online"},{To_Account:body.To_Account[1],Status:"PushOnline"},
      {To_Account:body.To_Account[2],Status:"Offline"},{To_Account:body.To_Account[3],Status:"Online"},
      {To_Account:"not-in-hq",Status:"Online"}]});
    if (!url.includes("/batchsendmsg?")) throw Error("bad path");
    sent.push(body);
    return respond({});
  }});
  await flush();
  assert.equal(queries.length,0);
  assert.ok(await im.notify());
  assert.equal(queries.length,1);
  assert.match(queries[0],/role_code='hq' AND account_status='ACTIVE'/);
  assert.equal(sent.length,1);
  assert.equal(sent[0].OnlineOnlyFlag,1);
  assert.deepEqual(sent[0].To_Account,[im.ticket(employee,"mini").userID,im.ticket({...employee,staffId:18},"web").userID]);
  assert.deepEqual(sent[0].MsgBody,[{MsgType:"TIMCustomElem",MsgContent:{Data:"pending-reviews-changed-v1",Desc:"",Ext:""}}]);
  assert.equal(sent[0].SyncOtherMachine,2);
  assert.equal(queries.length,1);
});

test("all four categories notify after insert while review SMS is paused, replay/nonpending/normal/experience stay silent",async()=>{
  const {reviewEvents}=require("../cloudfunctions/faceRecognition/review-event");
  let changes=0,sms=0;
  const sender=reviewEvents({env,warn(){},executeSql:async sql=>{
    if (sql.includes("delivery_state")) return [{enabled:false}];
    if (sql.includes("FROM public.staff_accounts")) changes++;
    return [];
  },clientFactory(){sms++;}});
  for (const category of ["purchase","recharge","refund","verification","experience","normal"]) {
    const saved={id:81,created_now:true,record_status:"PENDING"};
    await sender.afterCommit(category,saved);
    await sender.afterCommit(category,{...saved,created_now:false});
    await sender.afterCommit(category,{...saved,record_status:"REJECTED"});
  }
  assert.equal(changes,4);assert.equal(sms,0);
});

test("offline, timeout and send failure cannot change the order or expose request contents",async()=>{
  const messages=[];
  for(const mode of ["none","unreachable","db","send"]) {
    let requests=0;
    const im=createReviewIM({env,sign,warn:(...args)=>messages.push(args),async executeSql(){
      if(mode==="db")throw Error("private detail");
      return [{staff_id:17}];
    },async request(url,opts){
      requests++;
      if(mode==="none")return respond({QueryResult:[]});
      if(mode==="send" && requests===1)return respond({QueryResult:[{To_Account:JSON.parse(opts.body).To_Account[0],Status:"Online"}]});
      if(mode==="unreachable")return new Promise(()=>{});
      throw Error(url);
    }});
    assert.equal(await im.notify(),mode==="none");
    assert.equal(requests,mode==="none"||mode==="unreachable"?1:mode==="db"?0:2);
  }
  assert.deepEqual(messages,Array(3).fill(["review-im-unavailable"]));
});

function fakeSdk(){
  const handlers=new Map();
  let destroyed=0;
  const chat={on(type,handle){handlers.set(type,handle);},off(type){handlers.delete(type);},isReady:()=>true,
    setLogLevel(){},login:async()=>{},destroy(){destroyed++;}};
  const sdk={create:()=>chat,EVENT:{SDK_READY:"ready",SDK_NOT_READY:"notReady",NET_STATE_CHANGE:"network",
    KICKED_OUT:"kick",MESSAGE_RECEIVED:"message"},TYPES:{NET_STATE_CONNECTED:"connected",MSG_CUSTOM:"TIMCustomElem"}};
  return {sdk,emit:(type,data)=>handlers.get(type)?.({data}),destroyed:()=>destroyed};
}
for(const platform of ["mini","web"])test(platform+" IM filters unrelated messages, resyncs on reconnect and disposes on hide",async()=>{
  const f=fakeSdk(),ticket={SDKAppID:1600000001,userID:"qa",userSig:"fixture"};
  let subscribe;
  if(platform==="mini"){
    const ctx={module:{exports:{}},setTimeout,clearTimeout,require:id=>id==="../../services/api"?{callStaff:async()=>({ticket})}:f.sdk};
    vm.runInNewContext(fs.readFileSync("miniprogram-app/miniprogram/pages/reviews/review-im.js","utf8"),ctx);
    subscribe=ctx.module.exports.subscribe;
  }else{
    const ctx={window:{TencentCloudChat:f.sdk,CloudBasePhoneAuth:{getReviewIMTicket:async()=>ticket}},
      document:{createElement:()=>({}),head:{appendChild:script=>script.onload()}}};
    vm.runInNewContext(fs.readFileSync("web-review-notifications.js","utf8")+"\n",ctx);
    subscribe=ctx.window.WebReviewNotifications.connectWeb;
  }
  let changes=0,errors=0;
  const stop=subscribe(()=>changes++,()=>errors++);
  await flush();assert.equal(changes,1);
  const msg={from:"administrator",to:"qa",type:"TIMCustomElem",payload:{data:"pending-reviews-changed-v1"}};
  f.emit("message",[{...msg,from:"other"},{...msg,to:"other"},{...msg,type:"text"},{...msg,payload:{data:"invalid"}}]);
  for(let i=0;i<120;i++)f.emit("network",{state:"connected"});
  assert.equal(changes,1);
  f.emit("message",[msg,msg]);assert.equal(changes,2);
  f.emit("network",{state:"disconnected"});f.emit("network",{state:"connected"});f.emit("ready");
  assert.equal(changes,3);
  stop();await flush();f.emit("message",[msg]);assert.equal(changes,3);
  assert.equal(f.destroyed(),1);assert.equal(errors,0);
});

test("real IM partial presence: a never-used platform (70107) must not silence the signed-in platform",async()=>{
  for(const platform of ["mini","web"]){
    const targets=[];
    const im=createReviewIM({env,sign,executeSql:async()=>[{staff_id:17}],request:async(url,opts)=>{
      const body=JSON.parse(opts.body);
      if(url.includes("/query_online_status?")){
        const yes=body.To_Account[platform==="mini"?0:1], no=body.To_Account[platform==="mini"?1:0];
        return respond({ActionStatus:"SomeError",QueryResult:[yes,yes,no,"unknown"].map(To_Account=>({To_Account,Status:"Online"})),
          ErrorList:[{To_Account:no,ErrorCode:70107}]});
      }
      targets.push(...body.To_Account);
      return respond({});
    }});
    assert.equal(await im.notify(),true);
    assert.deepEqual(targets,[im.ticket(employee,platform).userID]);
  }
});

test("IM partial response is never accepted as a successful health probe, send, or failed query",async()=>{
  for(const mode of ["probe","query","send"]){
    const im=createReviewIM({env,sign,warn:()=>{},executeSql:async()=>[{staff_id:17}],request:async(url,opts)=>{
      const [To_Account,other]=JSON.parse(opts.body).To_Account;
      const QueryResult=[{To_Account,Status:"Online"}];
      if(mode==="send" && url.includes("/query_online_status?"))return respond({QueryResult});
      return respond({ActionStatus:"SomeError",ErrorCode:mode==="query"?6100:0,QueryResult,ErrorList:[{To_Account:other,ErrorCode:70107}]});
    }});
    assert.equal(await (mode==="probe"?im.probe():im.notify()),false);
  }
});

test("mini IM may renew an expired ticket but does not compete with another device or expose transport details",async()=>{
  for(const reason of ['expired','otherDevice','blocked']){
    const f=fakeSdk();
    f.sdk.TYPES.KICKED_OUT_USERSIG_EXPIRED="expired";
    const ticket={SDKAppID:1600000001,userID:"qa",userSig:"fixture"};
    if(reason==="blocked"){
      const chat=f.sdk.create();
      chat.login=async()=>{throw Error("connectSocket:fail url not in domain list (private)");};
    }
    const ctx={module:{exports:{}},setTimeout,clearTimeout,require:id=>id==="../../services/api"?{callStaff:async()=>({ticket})}:f.sdk};
    vm.runInNewContext(fs.readFileSync("miniprogram-app/miniprogram/pages/reviews/review-im.js","utf8"),ctx);
    const errors=[];
    const stop=ctx.module.exports.subscribe(()=>{},e=>errors.push(e));
    await flush();
    f.emit("kick",{type:reason});
    await flush();stop();
    assert.equal(errors.length,1);
    assert.equal(errors[0].retryable,reason==='expired');
    assert.ok(!JSON.stringify(errors).includes('private'));
    assert.equal(f.destroyed(),1);
  }
});
