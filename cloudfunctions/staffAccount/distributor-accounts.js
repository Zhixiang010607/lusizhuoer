"use strict";
const crypto = require("node:crypto");
const ACTIONS = Object.freeze(["listDistributors", "listDistributorStoreCandidates", "getDistributorAccount", "createDistributorAccount", "saveDistributorProfile", "resetDistributorPassword", "setDistributorStatus", "saveDistributorStores", "recoverDistributorOperation"]);
const MESSAGES = Object.freeze({
  DISTRIBUTOR_CONFIRM_TREE: "请更新小程序后重新确认，封存品牌商会同时封存名下全部门店及子账号",
  DISTRIBUTOR_ARCHIVED: "非活跃状态，无法修改",
  DISTRIBUTOR_CHILD_PENDING: "名下门店或子账号有操作未完成，请先核对原操作",
  DISTRIBUTOR_HQ_ONLY: "仅在职总部可以管理经销商账号", DISTRIBUTOR_INVALID: "请检查经销商资料、手机号或门店选择",
  DISTRIBUTOR_NOT_FOUND: "未找到这个经销商或原操作", DISTRIBUTOR_STALE: "资料已变化，请重新读取后操作",
  DISTRIBUTOR_PENDING: "本次操作尚待确认，请核对原操作结果", DISTRIBUTOR_PHONE_TAKEN: "该手机号或登录名已被占用，请使用其他手机号",
  DISTRIBUTOR_STORE_TAKEN: "所选门店已归属其他经销商，请先解除原分配", DISTRIBUTOR_BINDING: "账号与认证身份不一致，请先核对",
  DISTRIBUTOR_REQUEST_CONFLICT: "本次操作编号与原提交不一致", DISTRIBUTOR_AUTH_UNCONFIRMED: "认证结果尚未确认，请稍后核对"
});
function createDistributorAccounts({ executeSql, sqlText, numericId, validatePassword, manager }) {
  const json = v => v && typeof v === "object" ? v : JSON.parse(v || "null");
  const phone = v => { const d = String(v || "").replace(/\D/g, ""); return d.length === 13 && d.startsWith("86") ? d.slice(2) : d; };
  const bool = v => [true, "t", "true", 1, "1"].includes(v);
  function fail(code) { throw Object.assign(new Error(MESSAGES[code] || "经销商服务暂不可用，请核对原操作结果"), { code }); }
  async function actor(caller) {
    if (caller.profile?.role !== "hq") fail("DISTRIBUTOR_HQ_ONLY");
    const rows = await executeSql(`SELECT id FROM public.staff_accounts WHERE auth_uid=${sqlText(caller.uid)} AND role_code='hq' AND account_status='ACTIVE'`);
    if (rows.length !== 1) fail("DISTRIBUTOR_HQ_ONLY");
    return String(rows[0].id);
  }
  async function account(id, actorId) {
    const r = await executeSql(`SELECT public.distributor_snapshot_v109(${id}) AS profile,md5(public.distributor_snapshot_v109(${id})::text) AS revision,
      (SELECT jsonb_build_object('requestId',request_id,'kind',kind,'actorName',(SELECT staff_name FROM public.staff_accounts op_actor WHERE op_actor.id=operation.actor_id),'owned',actor_id=${actorId}) FROM public.distributor_operations operation
       WHERE target_staff_id=${id} AND state IN ('PREPARED','APPLYING') LIMIT 1) AS pending`);
    if (!json(r[0]?.profile)) fail("DISTRIBUTOR_NOT_FOUND");
    return { profile: json(r[0].profile), revision: r[0].revision, pending: json(r[0].pending) };
  }
  async function phase(caller,id,step,kind="",staff=null,revision="",fields={},auth=null) {
    const r = await executeSql(`SELECT public.distributor_operation_v109(${sqlText(caller.uid)},${sqlText(id)},${sqlText(step)},${sqlText(kind)},
      ${staff || "NULL"},${sqlText(revision)},${sqlText(JSON.stringify(fields))}::jsonb,${auth ? sqlText(JSON.stringify(auth))+"::jsonb" : "NULL"}) AS entry`);
    return json(r[0]?.entry);
  }
  async function receipt(id,actorId) {
    const r=await executeSql(`SELECT to_jsonb(o) AS entry FROM public.distributor_operations o WHERE request_id=${sqlText(id)} AND actor_id=${actorId}`);
    return json(r[0]?.entry);
  }
  async function users(filter) {
    const r=await manager().user.describeUserList({...filter,pageNo:1,pageSize:100});
    if(!Array.isArray(r?.Data?.UserList)||Number(r.Data.Total||r.Data.TotalCount||0)>100)fail("DISTRIBUTOR_AUTH_UNCONFIRMED");
    return r.Data.UserList;
  }
  async function user(uid) {
    const found=(await users({uidList:[uid]})).filter(u=>String(u.Uid)===uid);
    if(found.length>1)fail("DISTRIBUTOR_BINDING");return found[0]||null;
  }
  const description = e => `LSG_DISTRIBUTOR:${e.request_id}:${e.actor_id}`;
  const owns = (u,e) => u && String(u.Uid)===e.target_uid && phone(u.Phone)===e.fields.phone && u.Name===`staff_${e.fields.phone}` && u.Description===description(e);
  async function available(number,uid,name,entry=null) {
    for(const filter of [{phone:number},{phone:`+86${number}`},{name}]) {
      const list=await users(filter);
      if(list.some(u=>(phone(u.Phone)===number||u.Name===name) && (String(u.Uid)!==uid || entry && !owns(u,entry))))fail("DISTRIBUTOR_PHONE_TAKEN");
    }
  }
  async function drive(caller,id,actorId,entry,password="") {
    if(!entry)return{ok:true,notFound:true};
    if(entry.state==="FAILED")return{ok:true,failed:true};
    if(entry.state==="COMPLETED")return{ok:true,completed:true,operationKind:entry.kind,staffId:String(entry.target_staff_id),...await account(entry.target_staff_id,actorId)};
    let passwordWritten=false;
    if(entry.state==="PREPARED") {
      let current,newName;
      try {
        if(["PROFILE","PASSWORD","ASSIGN"].includes(entry.kind) && entry.before_profile.status!=="ACTIVE")fail("DISTRIBUTOR_ARCHIVED");
        current=await user(entry.target_uid);
        if(entry.kind==="CREATE") {
          await available(entry.fields.phone,entry.target_uid,`staff_${entry.fields.phone}`,entry);
          if(current&&!owns(current,entry))fail("DISTRIBUTOR_PHONE_TAKEN");
          if(!current&&!password)return{ok:true,needsPassword:true,message:"请重新填写初始密码，继续核对同一笔创建"};
        } else {
          if(!current || phone(current.Phone)!==entry.before_profile.phone)fail("DISTRIBUTOR_BINDING");
          newName=current.Name===`staff_${entry.before_profile.phone}`?`staff_${entry.fields.phone}`:String(current.Name||"");
          if(entry.kind==="PROFILE"&&entry.fields.phone!==entry.before_profile.phone)await available(entry.fields.phone,entry.target_uid,newName);
          if(entry.kind==="PASSWORD"&&!password)return{ok:true,pendingResult:true,message:"密码尚未提交，请核对原操作"};
        }
      } catch(error) { await phase(caller,id,"FAIL").catch(()=>{});throw error; }
      entry=await phase(caller,id,"CLAIM","",null,"",{},current?{uid:entry.target_uid,phone:phone(current.Phone),name:String(current.Name||""),status:String(current.UserStatus||"")}:null);
      if(entry?.claimed===true) {
        try {
          if(entry.kind==="CREATE"&&!current)await manager().user.createUser({uid:entry.target_uid,name:`staff_${entry.fields.phone}`,password,type:"externalUser",userStatus:"ACTIVE",phone:entry.fields.phone,nickName:entry.fields.name,description:description(entry)});
          else if(entry.kind==="STATUS")await manager().user.modifyUser({uid:entry.target_uid,userStatus:entry.fields.status==="ACTIVE"?"ACTIVE":"BLOCKED"});
          else if(entry.kind==="PROFILE"&&entry.fields.phone!==entry.before_profile.phone)await manager().user.modifyUser({uid:entry.target_uid,phone:entry.fields.phone,...(newName?{name:newName}:{})});
          else if(entry.kind==="PASSWORD") { const r=await manager().user.modifyUser({uid:entry.target_uid,password});passwordWritten=r?.Data?.Success===true; }
        } catch(_) { /* A lost response never authorizes a second credential write. */ }
      }
    }
    let verified=false;
    if(entry.kind==="PASSWORD")verified=passwordWritten;
    else {
      const current=await user(entry.target_uid);
      if(entry.kind==="CREATE")verified=owns(current,entry)&&current.UserStatus==="ACTIVE";
      else if(entry.kind==="STATUS")verified=current&&phone(current.Phone)===entry.before_profile.phone&&current.UserStatus===(entry.fields.status==="ACTIVE"?"ACTIVE":"BLOCKED");
      else if(entry.kind==="PROFILE") {
        const oldName=entry.auth_before?.name,expectedName=oldName===`staff_${entry.before_profile.phone}`?`staff_${entry.fields.phone}`:oldName;
        verified=current&&phone(current.Phone)===entry.fields.phone&&String(current.Name||"")===expectedName&&String(current.UserStatus||"")===entry.auth_before?.status;
      }
    }
    if(!verified)return{ok:true,pendingResult:true,passwordPending:entry.kind==="PASSWORD",message:entry.kind==="PASSWORD"?"密码结果尚待确认，不会自动重发密码，请先核对实际登录":"认证结果尚待确认，请核对原操作结果"};
    if(entry.kind==='PROFILE'&&entry.fields.phone!==entry.before_profile.phone){
      try{await available(entry.before_profile.phone,entry.target_uid,`staff_${entry.before_profile.phone}`);}
      catch(_){return{ok:true,pendingResult:true,message:'新号已改绑，原手机号释放尚待确认，请核对原操作结果'};}
    }
    await phase(caller,id,"COMPLETE");entry=await receipt(id,actorId);
    if(entry?.state!=="COMPLETED")fail("DISTRIBUTOR_PENDING");
    return{ok:true,completed:true,operationKind:entry.kind,staffId:String(entry.target_staff_id),...await account(entry.target_staff_id,actorId)};
  }
  async function handle(action,caller,event={}) {
    try {
      const actorId=await actor(caller);
      if(action==="listDistributorStoreCandidates") {
        const rows=await executeSql(`SELECT s.id::text,s.store_name,s.store_status,s.province,s.city,s.district,s.address_detail,
          COALESCE(c.contact_name,a.staff_name,'') AS contact_name,COALESCE(c.contact_phone,a.phone,'') AS contact_phone,
          d.distributor_id::text,owner.staff_name AS distributor_name
          FROM public.stores s LEFT JOIN public.staff_accounts a ON a.id=s.store_account_id
          LEFT JOIN LATERAL(SELECT contact_name,contact_phone FROM public.store_contacts WHERE store_id=s.id AND contact_status='ACTIVE' ORDER BY is_primary DESC,id LIMIT 1)c ON TRUE
          LEFT JOIN public.distributor_store_assignments d ON d.store_id=s.id LEFT JOIN public.staff_accounts owner ON owner.id=d.distributor_id
          ORDER BY s.store_name,s.id`);
        return{ok:true,rows};
      }
      if(action==="listDistributors") {
        const rows=await executeSql(`SELECT a.id::text,a.staff_name AS name,p.contact_name AS "contactName",a.phone::text,a.account_status AS status,
          (SELECT count(*) FROM public.distributor_store_assignments s WHERE s.distributor_id=a.id) AS "storeCount"
          FROM public.staff_accounts a JOIN public.distributor_profiles p ON p.staff_account_id=a.id WHERE a.role_code='distributor' ORDER BY a.id`);
        return{ok:true,rows};
      }
      const staff=action==="createDistributorAccount"||action==="recoverDistributorOperation"?null:numericId(event.staffId,"经销商编号");
      if(action==="getDistributorAccount")return{ok:true,...await account(staff,actorId)};
      const id=String(event.clientRequestId||"");if(!/^[A-Za-z0-9_-]{8,96}$/.test(id))fail("DISTRIBUTOR_INVALID");
      if(action==="recoverDistributorOperation")return await drive(caller,id,actorId,await receipt(id,actorId),event.initialPassword?validatePassword(event.initialPassword):"");
      const editing = ["saveDistributorProfile","resetDistributorPassword","saveDistributorStores"].includes(action);
      const current = editing ? await account(staff,actorId) : null;
      if(editing && current.profile.status!=="ACTIVE")fail("DISTRIBUTOR_ARCHIVED");
      let kind,fields={},password="";
      if(action==="createDistributorAccount"||action==="saveDistributorProfile") {
        kind=action==="createDistributorAccount"?"CREATE":"PROFILE";
        fields={name:String(event.name||"").trim(),contactName:String(event.contactName||"").trim(),phone:String(event.phone||"").trim()};
        if(!fields.name||fields.name.length>64||!fields.contactName||fields.contactName.length>64||!/^1[3-9]\d{9}$/.test(fields.phone))fail("DISTRIBUTOR_INVALID");
        if(kind==="CREATE") { password=validatePassword(event.initialPassword);fields.uid="lsgdealer_"+crypto.createHash("sha256").update(`${caller.uid}:${id}`).digest("hex").slice(0,40); }
        else {if(fields.phone!==current.profile.phone&&event.confirmPhoneChange!==true)fail("DISTRIBUTOR_INVALID");}
      } else if(action==="setDistributorStatus") {kind="STATUS";fields={status:String(event.status||"")};if(fields.status==="ARCHIVED"&&!id.startsWith("archiveTree_"))fail("DISTRIBUTOR_CONFIRM_TREE");if(!["ACTIVE","ARCHIVED"].includes(fields.status))fail("DISTRIBUTOR_INVALID");}
      else if(action==="resetDistributorPassword") {kind="PASSWORD";password=validatePassword(event.newPassword);}
      else if(action==="saveDistributorStores") {
        kind="ASSIGN";if(!Array.isArray(event.storeIds)||event.storeIds.length>10000)fail("DISTRIBUTOR_INVALID");
        fields={storeIds:event.storeIds.map(v=>String(numericId(v,"门店编号"))).sort((a,b)=>BigInt(a)<BigInt(b)?-1:BigInt(a)>BigInt(b)?1:0)};
        if(new Set(fields.storeIds).size!==fields.storeIds.length)fail("DISTRIBUTOR_INVALID");
      } else fail("DISTRIBUTOR_INVALID");
      const entry=await phase(caller,id,"PREPARE",kind,staff,String(event.revision||""),fields);
      return await drive(caller,id,actorId,entry,password);
    } catch(error) {
      const code=Object.keys(MESSAGES).find(k=>String(error.message).includes(k));if(code)fail(code);
      if(String(error.code||"").startsWith("DISTRIBUTOR_"))throw error;fail("DISTRIBUTOR_UNAVAILABLE");
    }
  }
  return {handle};
}
module.exports={ACTIONS,createDistributorAccounts};
