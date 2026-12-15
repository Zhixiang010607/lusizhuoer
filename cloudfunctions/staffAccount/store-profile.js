"use strict";

// Identity is updated in place. Never create/delete users, reset passwords,
// unblock accounts or trust a phone supplied by a client as authentication.
const FIELDS = Object.freeze({storeName:100,province:32,city:32,district:32,addressDetail:255,contactName:64,contactPhone:11});
const MESSAGES = {
  STORE_EDIT_INACTIVE:"非活跃状态，无法修改",
  STORE_EDIT_HQ_ONLY:"仅在职总部可以修改门店资料",
  STORE_EDIT_INVALID:"请完整填写门店名称、地区、地址、联系人和有效手机号",
  STORE_EDIT_BINDING:"门店与登录联系人资料不一致，请先由总部核对",
  STORE_EDIT_REQUEST_CONFLICT:"本次保存编号与原操作不一致，请重新读取资料",
  STORE_EDIT_STALE:"资料已被更新，请重新读取后修改",
  STORE_EDIT_PENDING:"该门店有一笔保存尚待核对，请先核对保存结果",
  STORE_EDIT_PHONE_TAKEN:"该手机号或登录名已被占用，请使用其他手机号",
  STORE_EDIT_PHONE_CONFIRMATION:"更换登录手机号前请确认换号",
  STORE_EDIT_NOT_FOUND:"未找到本次保存记录，请重新读取资料"
};
function createStoreProfiles({executeSql,sqlText,numericId,manager}) {
  const json = value => value && typeof value === "object" ? value : JSON.parse(value || "null");
  const phone = value => { const digits=String(value || "").replace(/\D/g,""); return digits.length===13 && digits.startsWith("86")?digits.slice(2):digits; };
  function fail(code) {throw Object.assign(new Error(MESSAGES[code] || "门店资料暂时无法保存，请稍后核对"),{code});}
  async function actor(caller) {
    if(caller.profile?.role!=="hq") fail("STORE_EDIT_HQ_ONLY");
    const rows=await executeSql(`SELECT id FROM public.staff_accounts WHERE auth_uid=${sqlText(caller.uid)} AND role_code='hq' AND account_status='ACTIVE'`);
    if(rows.length!==1) fail("STORE_EDIT_HQ_ONLY");
    return String(rows[0].id);
  }
  function request(event) {
    const id=String(event.clientRequestId || "");
    if(!/^[A-Za-z0-9_-]{8,96}$/.test(id)) fail("STORE_EDIT_INVALID");
    return id;
  }
  function fields(event) {
    const out={};
    for(const [key,max] of Object.entries(FIELDS)) {
      const value=typeof event[key]==="string"?event[key].trim():"";
      if(!value || value.length>max) fail("STORE_EDIT_INVALID");
      out[key]=value;
    }
    if(!/^1[3-9]\d{9}$/.test(out.contactPhone)) fail("STORE_EDIT_INVALID");
    return out;
  }
  async function profile(storeId,actorId) {
    const rows=await executeSql(`SELECT public.store_profile_snapshot_v110(${storeId}) AS profile,
      EXISTS(SELECT 1 FROM public.stores shop JOIN public.staff_accounts a ON a.id=shop.store_account_id
        WHERE shop.id=${storeId} AND shop.store_status='ACTIVE' AND a.account_status='ACTIVE') AS active,
      md5(public.store_profile_snapshot_v110(${storeId})::text) AS revision,
      (SELECT jsonb_build_object('requestId',request_id,'actorName',(SELECT staff_name FROM public.staff_accounts op_actor WHERE op_actor.id=profile_change.actor_id),'owned',actor_id=${actorId})
       FROM public.store_profile_changes profile_change WHERE store_id=${storeId} AND state IN ('PREPARED','APPLYING') LIMIT 1) AS pending`);
    const row=rows[0], value=json(row?.profile);
    if(!value) fail("STORE_EDIT_BINDING");
    return {active:row.active===true || row.active==="t" || row.active==="true" || row.active===1,profile:value,revision:row.revision,pending:json(row.pending)};
  }
  async function receipt(storeId,id,actorId) {
    const rows=await executeSql(`SELECT to_jsonb(c) AS entry FROM public.store_profile_changes c
      WHERE store_id=${storeId} AND request_id=${sqlText(id)} AND actor_id=${actorId}`);
    return json(rows[0]?.entry);
  }
  async function phase(caller,storeId,id,name,revision="",input={},auth=null) {
    const rows=await executeSql(`SELECT public.change_store_profile_v110(${sqlText(caller.uid)},${storeId},${sqlText(id)},
      ${sqlText(name)},${sqlText(revision)},${sqlText(JSON.stringify(input))}::jsonb,${auth?sqlText(JSON.stringify(auth))+"::jsonb":"NULL"}) AS entry`);
    return json(rows[0]?.entry);
  }
  async function authList(filter) {
    const result=await manager().user.describeUserList({...filter,pageNo:1,pageSize:100});
    const data=result?.Data;
    if(!Array.isArray(data?.UserList) || Number(data.Total || data.TotalCount || 0)>100) fail("STORE_EDIT_AUTH_UNCONFIRMED");
    return data.UserList;
  }
  async function authUser(uid) {
    const matches=(await authList({uidList:[uid]})).filter(u=>String(u.Uid)===uid);
    if(matches.length!==1) fail("STORE_EDIT_BINDING");
    return matches[0];
  }
  async function available(target,uid,newName) {
    const lists=await Promise.all([authList({phone:target}),authList({phone:`+86${target}`}),...(newName?[authList({name:newName})]:[])]);
    const users=lists.flat();
    if(users.some(u=>String(u.Uid)!==uid && (phone(u.Phone)===target || newName && u.Name===newName))) fail("STORE_EDIT_PHONE_TAKEN");
  }
  async function drive(caller,storeId,id,actorId,entry) {
    if(!entry) return {ok:true,notFound:true,...await profile(storeId,actorId)};
    if(entry.state==="FAILED") return {ok:true,failed:true,...await profile(storeId,actorId)};
    if(entry.state==="COMPLETED") return {ok:true,completed:true,...await profile(storeId,actorId)};
    if(entry.state==="PREPARED") {
      const current=await profile(storeId,actorId);
      if(!current.active) {
        await phase(caller,storeId,id,"FAIL");
        fail("STORE_EDIT_INACTIVE");
      }
    }
    const before=entry.before_profile, after=entry.after_profile;
    if(before.contactPhone===after.contactPhone) {
      await phase(caller,storeId,id,"COMPLETE");
    } else {
      const uid=before.authUid;
      if(entry.state==="PREPARED") {
        let user,newName;
        try {
          user=await authUser(uid);
          if(phone(user.Phone)!==before.contactPhone) fail("STORE_EDIT_BINDING");
          newName=user.Name===`staff_${before.contactPhone}`?`staff_${after.contactPhone}`:null;
          await available(after.contactPhone,uid,newName);
        } catch(error) {
          // No identity write has started. Cancel only if the database still
          // proves PREPARED; a racing CLAIM can never be cancelled here.
          await phase(caller,storeId,id,"FAIL").catch(()=>{});
          throw error;
        }
        entry=await phase(caller,storeId,id,"CLAIM","",{}, {uid,phone:before.contactPhone,name:String(user.Name || ""),status:String(user.UserStatus || "")});
        if(entry?.claimed===true) {
          try {await manager().user.modifyUser({uid,phone:after.contactPhone,...(newName?{name:newName}:{})});}
          catch(_) { /* A lost response is not proof of a failed Auth write. */ }
        }
      }
      // Always read the exact original UID, never adopt a same-phone user.
      // Once CLAIMed, retries only inspect Auth and finalize PostgreSQL.
      const user=await authUser(uid);
      const oldName=entry.auth_before?.name;
      const expectedName=oldName===`staff_${before.contactPhone}`?`staff_${after.contactPhone}`:oldName;
      if(phone(user.Phone)!==after.contactPhone || String(user.Name || "")!==expectedName) {
        return {ok:true,pendingResult:true,message:"手机号改绑结果尚待确认，请稍后核对保存结果",...await profile(storeId,actorId)};
      }
      try { await available(before.contactPhone,uid,`staff_${before.contactPhone}`); }
      catch(_) { return {ok:true,pendingResult:true,message:"新号已改绑，原手机号释放尚待确认，请核对原操作结果",...await profile(storeId,actorId)}; }
      await phase(caller,storeId,id,"COMPLETE");
    }
    const confirmed=await receipt(storeId,id,actorId);
    if(confirmed?.state!=="COMPLETED") fail("STORE_EDIT_PENDING");
    return {ok:true,completed:true,...await profile(storeId,actorId)};
  }
  async function handle(action,caller,event) {
    try {
      const actorId=await actor(caller), storeId=numericId(event.storeId,"门店编号");
      if(action==="getStoreEditableProfile") return {ok:true,...await profile(storeId,actorId)};
      const id=request(event);
      let entry;
      if(action==="saveStoreProfile") {
        const input=fields(event);
        if(!/^[a-f0-9]{32}$/.test(String(event.revision || ""))) fail("STORE_EDIT_STALE");
        const current=await profile(storeId,actorId);
        if(!current.active) fail("STORE_EDIT_INACTIVE");
        if(current.profile.contactPhone!==input.contactPhone && event.confirmPhoneChange!==true) fail("STORE_EDIT_PHONE_CONFIRMATION");
        entry=await phase(caller,storeId,id,"PREPARE",event.revision,input);
      } else if(action==="recoverStoreProfileChange") entry=await receipt(storeId,id,actorId);
      else fail("STORE_EDIT_INVALID");
      return await drive(caller,storeId,id,actorId,entry);
    } catch(error) {
      const marker=Object.keys(MESSAGES).find(key=>String(error.message).includes(key));
      if(marker) fail(marker);
      if(error.code && String(error.code).startsWith("STORE_EDIT_")) throw error;
      fail("STORE_EDIT_UNAVAILABLE");
    }
  }
  return {handle};
}
module.exports={createStoreProfiles};
