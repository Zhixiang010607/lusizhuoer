"use strict";

// Identity is updated in place. Never create/delete users, reset passwords,
// unblock accounts or trust a phone supplied by a client as authentication.
const FIELDS = Object.freeze({teacherName:64,phone:11});
const MESSAGES = {
  TEACHER_EDIT_INACTIVE:"非活跃状态，无法修改",
  TEACHER_EDIT_HQ_ONLY:"仅在职总部可以修改老师资料",
  TEACHER_EDIT_SELF_ONLY:"只能修改本人资料",
  TEACHER_EDIT_INVALID:"请完整填写老师姓名和有效手机号",
  TEACHER_EDIT_BINDING:"老师与登录账号资料不一致，请先由总部核对",
  TEACHER_EDIT_REQUEST_CONFLICT:"本次保存编号与原操作不一致，请重新读取资料",
  TEACHER_EDIT_STALE:"资料已被更新，请重新读取后修改",
  TEACHER_EDIT_PENDING:"该老师有一笔保存尚待核对，请先核对保存结果",
  TEACHER_EDIT_PHONE_TAKEN:"该手机号或登录名已被占用，请使用其他手机号",
  TEACHER_EDIT_PHONE_CONFIRMATION:"更换登录手机号前请确认换号",
  TEACHER_EDIT_NOT_FOUND:"未找到本次保存记录，请重新读取资料"
};
function createTeacherProfiles({executeSql,sqlText,numericId,manager}) {
  const json = value => value && typeof value === "object" ? value : JSON.parse(value || "null");
  const phone = value => { const digits=String(value || "").replace(/\D/g,""); return digits.length===13 && digits.startsWith("86")?digits.slice(2):digits; };
  function fail(code) {throw Object.assign(new Error(MESSAGES[code] || "老师资料暂时无法保存，请稍后核对"),{code});}
  async function actor(caller) {
    if(caller.profile?.role!=="hq") fail("TEACHER_EDIT_HQ_ONLY");
    const rows=await executeSql(`SELECT id FROM public.staff_accounts WHERE auth_uid=${sqlText(caller.uid)} AND role_code='hq' AND account_status='ACTIVE'`);
    if(rows.length!==1) fail("TEACHER_EDIT_HQ_ONLY");
    return String(rows[0].id);
  }
  function request(event) {
    const id=String(event.clientRequestId || "");
    if(!/^[A-Za-z0-9_-]{8,96}$/.test(id)) fail("TEACHER_EDIT_INVALID");
    return id;
  }
  function fields(event) {
    const out={};
    for(const [key,max] of Object.entries(FIELDS)) {
      const value=typeof event[key]==="string"?event[key].trim():"";
      if(!value || value.length>max) fail("TEACHER_EDIT_INVALID");
      out[key]=value;
    }
    if(!/^1[3-9]\d{9}$/.test(out.phone)) fail("TEACHER_EDIT_INVALID");
    return out;
  }
  async function profile(teacherId,actorId) {
    const rows=await executeSql(`SELECT public.teacher_profile_snapshot_v111(${teacherId}) AS profile,
      md5(public.teacher_profile_snapshot_v111(${teacherId})::text) AS revision,
      (SELECT md5(public.teacher_profile_snapshot_v111(${teacherId})::text||a.xmin::text)
       FROM public.staff_accounts a WHERE a.id=${actorId} AND a.role_code='teacher') AS password_revision,
      (SELECT jsonb_build_object('requestId',request_id,'actorName',(SELECT staff_name FROM public.staff_accounts op_actor WHERE op_actor.id=profile_change.actor_id),'owned',actor_id=${actorId})
       FROM public.teacher_profile_changes profile_change WHERE teacher_id=${teacherId} AND state IN ('PREPARED','APPLYING') LIMIT 1) AS pending`);
    const row=rows[0], value=json(row?.profile);
    if(!value) fail("TEACHER_EDIT_BINDING");
    return {profile:value,revision:row.revision,...(row.password_revision?{passwordRevision:row.password_revision}:{}),pending:json(row.pending)};
  }
  async function receipt(teacherId,id,actorId) {
    const rows=await executeSql(`SELECT to_jsonb(c) AS entry FROM public.teacher_profile_changes c
      WHERE teacher_id=${teacherId} AND request_id=${sqlText(id)} AND actor_id=${actorId}`);
    return json(rows[0]?.entry);
  }
  async function phase(caller,teacherId,id,name,revision="",input={},auth=null) {
    const rows=await executeSql(`SELECT public.change_teacher_profile_v111(${sqlText(caller.uid)},${teacherId},${sqlText(id)},
      ${sqlText(name)},${sqlText(revision)},${sqlText(JSON.stringify(input))}::jsonb,${auth?sqlText(JSON.stringify(auth))+"::jsonb":"NULL"}) AS entry`);
    return json(rows[0]?.entry);
  }
  async function authList(filter) {
    const result=await manager().user.describeUserList({...filter,pageNo:1,pageSize:100});
    const data=result?.Data;
    if(!Array.isArray(data?.UserList) || Number(data.Total || data.TotalCount || 0)>100) fail("TEACHER_EDIT_AUTH_UNCONFIRMED");
    return data.UserList;
  }
  async function authUser(uid) {
    const matches=(await authList({uidList:[uid]})).filter(u=>String(u.Uid)===uid);
    if(matches.length!==1) fail("TEACHER_EDIT_BINDING");
    return matches[0];
  }
  function ownIdentity(caller,event,password=false) {
    const p=caller.profile;
    if(!caller.uid || p?.role!=="teacher" || !p.staffId || !p.teacherId ||
       ["uid","authUid","role","teacherId","teacherCode","accountId","staffId","accountStatus","teacherStatus"].some(key=>key in event) || (!password && "newPassword" in event)) {
      fail("TEACHER_EDIT_SELF_ONLY");
    }
    if(p.accountStatus!=="ACTIVE" || p.teacherStatus!=="ACTIVE") fail("TEACHER_EDIT_INACTIVE");
    return {actorId:String(numericId(p.staffId,"账号编号")),teacherId:numericId(p.teacherId,"老师编号")};
  }
  function ownResult(result,caller) {
    const {profile:p,pending,revision,completed,failed,notFound,pendingResult}=result;
    if(p.authUid!==caller.uid || String(p.accountId)!==String(caller.profile.staffId) ||
       String(p.teacherId)!==String(caller.profile.teacherId)) fail("TEACHER_EDIT_SELF_ONLY");
    if(p.accountStatus!=="ACTIVE" || p.teacherStatus!=="ACTIVE") fail("TEACHER_EDIT_INACTIVE");
    return {ok:true,profile:{teacherName:p.teacherName,phone:p.phone},revision,passwordRevision:result.passwordRevision,
      pending:pending?.owned ? {owned:true,requestId:pending.requestId} :
        pending ? {owned:false,actorName:pending.actorName} : null,
      completed,failed,notFound,pendingResult};
  }
  async function available(target,uid,newName) {
    const lists=await Promise.all([authList({phone:target}),authList({phone:`+86${target}`}),...(newName?[authList({name:newName})]:[])]);
    const users=lists.flat();
    if(users.some(u=>String(u.Uid)!==uid && (phone(u.Phone)===target || newName && u.Name===newName))) fail("TEACHER_EDIT_PHONE_TAKEN");
  }
  async function drive(caller,teacherId,id,actorId,entry) {
    if(!entry) return {ok:true,notFound:true,...await profile(teacherId,actorId)};
    if(entry.state==="FAILED") return {ok:true,failed:true,...await profile(teacherId,actorId)};
    if(entry.state==="COMPLETED") return {ok:true,completed:true,...await profile(teacherId,actorId)};
    if(entry.state==="PREPARED") {
      const current=await profile(teacherId,actorId);
      if(current.profile.accountStatus!=="ACTIVE" || current.profile.teacherStatus!=="ACTIVE") {
        await phase(caller,teacherId,id,"FAIL");
        fail("TEACHER_EDIT_INACTIVE");
      }
    }
    const before=entry.before_profile, after=entry.after_profile;
    if(before.phone===after.phone) {
      await phase(caller,teacherId,id,"COMPLETE");
    } else {
      const uid=before.authUid;
      if(entry.state==="PREPARED") {
        let user,newName;
        try {
          user=await authUser(uid);
          if(phone(user.Phone)!==before.phone) fail("TEACHER_EDIT_BINDING");
          if(caller.profile.role==="teacher" && user.UserStatus!=="ACTIVE") fail("TEACHER_EDIT_INACTIVE");
          newName=user.Name===`staff_${before.phone}`?`staff_${after.phone}`:null;
          await available(after.phone,uid,`staff_${after.phone}`);
          if(caller.profile.role==="teacher") await available(before.phone,uid,`staff_${before.phone}`);
        } catch(error) {
          // No identity write has started. Cancel only if the database still
          // proves PREPARED; a racing CLAIM can never be cancelled here.
          const cancelled=await phase(caller,teacherId,id,"FAIL").catch(()=>null);
          // Another invocation can move Auth between our snapshot and lookup.
          // A competing CLAIM owns the only write. Follow its receipt instead
          // of reporting a mismatched phone for an already successful change.
          if(cancelled?.state!=="FAILED") {
            const latest=await receipt(teacherId,id,actorId);
            if(latest?.state==="APPLYING" || latest?.state==="COMPLETED") {
              return drive(caller,teacherId,id,actorId,latest);
            }
          }
          throw error;
        }
        entry=await phase(caller,teacherId,id,"CLAIM","",{}, {uid,phone:before.phone,name:String(user.Name || ""),status:String(user.UserStatus || "")});
        if(entry?.claimed===true) {
          try {await manager().user.modifyUser({uid,phone:after.phone,...(newName?{name:newName}:{})});}
          catch(_) { /* A lost response is not proof of a failed Auth write. */ }
        }
      }
      // Always read the exact original UID, never adopt a same-phone user.
      // Once CLAIMed, retries only inspect Auth and finalize PostgreSQL.
      const user=await authUser(uid);
      const oldName=entry.auth_before?.name;
      const expectedName=oldName===`staff_${before.phone}`?`staff_${after.phone}`:oldName;
      if(phone(user.Phone)!==after.phone || String(user.Name || "")!==expectedName) {
        return {ok:true,pendingResult:true,message:"手机号改绑结果尚待确认，请稍后核对保存结果",...await profile(teacherId,actorId)};
      }
      try { await available(before.phone,uid,`staff_${before.phone}`); }
      catch(_) { return {ok:true,pendingResult:true,message:"新号已改绑，原手机号释放尚待确认，请核对原操作结果",...await profile(teacherId,actorId)}; }
      await phase(caller,teacherId,id,"COMPLETE");
    }
    const confirmed=await receipt(teacherId,id,actorId);
    if(confirmed?.state!=="COMPLETED") fail("TEACHER_EDIT_PENDING");
    return {ok:true,completed:true,...await profile(teacherId,actorId)};
  }
  async function handle(action,caller,event) {
    try {
      if(action==="claimOwnTeacherPassword") {
        const {teacherId}=ownIdentity(caller,event,true);
        if(!/^[a-f0-9]{32}$/.test(String(event.passwordRevision || ""))) fail("TEACHER_EDIT_STALE");
        const claim=await phase(caller,teacherId,request(event),"CLAIM_PASSWORD",event.passwordRevision);
        if(claim?.claimed!==true) fail("TEACHER_EDIT_STALE");
        return;
      }
      const self=["getOwnTeacherProfile","saveOwnTeacherProfile","recoverOwnTeacherProfileChange"].includes(action);
      const {actorId,teacherId}=self ? ownIdentity(caller,event) :
        {actorId:await actor(caller),teacherId:numericId(event.teacherId,"老师编号")};
      const present=result=>self?ownResult(result,caller):result;
      if(action==="getTeacherEditableProfile" || action==="getOwnTeacherProfile") return present({ok:true,...await profile(teacherId,actorId)});
      const id=request(event);
      let entry;
      if(action==="saveTeacherProfile" || action==="saveOwnTeacherProfile") {
        const input=fields(event);
        if(!/^[a-f0-9]{32}$/.test(String(event.revision || ""))) fail("TEACHER_EDIT_STALE");
        const current=await profile(teacherId,actorId);
        if(current.profile.accountStatus!=="ACTIVE" || current.profile.teacherStatus!=="ACTIVE") fail("TEACHER_EDIT_INACTIVE");
        if(self) ownResult(current,caller);
        else if(current.profile.phone!==input.phone && event.confirmPhoneChange!==true) fail("TEACHER_EDIT_PHONE_CONFIRMATION");
        entry=await phase(caller,teacherId,id,"PREPARE",event.revision,input);
      } else if(action==="recoverTeacherProfileChange" || action==="recoverOwnTeacherProfileChange") entry=await receipt(teacherId,id,actorId);
      else fail("TEACHER_EDIT_INVALID");
      if(self && entry && (String(entry.actor_id)!==actorId || String(entry.account_id)!==actorId ||
         entry.before_profile?.authUid!==caller.uid || String(entry.teacher_id)!==String(teacherId))) fail("TEACHER_EDIT_SELF_ONLY");
      return present(await drive(caller,teacherId,id,actorId,entry));
    } catch(error) {
      if(/CHILD_EDIT_PENDING|DISTRIBUTOR_PENDING/.test(error.message)) fail("TEACHER_EDIT_PHONE_TAKEN");
      const marker=Object.keys(MESSAGES).find(key=>String(error.message).includes(key));
      if(marker) fail(marker);
      if(error.code && String(error.code).startsWith("TEACHER_EDIT_")) throw error;
      fail("TEACHER_EDIT_UNAVAILABLE");
    }
  }
  return {handle};
}
module.exports={createTeacherProfiles};
