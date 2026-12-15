"use strict";
const MESSAGES={CHILD_EDIT_INACTIVE:"非活跃状态，无法修改",CHILD_EDIT_MANAGER_ONLY:"仅本店主账号或所属品牌商可以修改子账号",CHILD_EDIT_NOT_FOUND:"未找到本店的这个子账号",CHILD_EDIT_INVALID:"请填写姓名和有效手机号",CHILD_EDIT_STALE:"资料已变化，请重新读取后修改",CHILD_EDIT_PENDING:"这笔修改尚待确认，请核对原操作结果",CHILD_EDIT_PHONE_TAKEN:"该手机号或登录名已被其他账号占用，本次没有保存",CHILD_EDIT_BINDING:"子账号与认证身份不一致，请先核对",CHILD_EDIT_REQUEST_CONFLICT:"保存编号与原操作不一致",CHILD_EDIT_PHONE_CONFIRMATION:"更换手机号前请确认换号",CHILD_EDIT_AUTH_UNCONFIRMED:"认证信息尚未确认，本次没有保存"};
function createStoreSubaccountProfiles({executeSql,sqlText,numericId,validatePassword,manager}){
 const json=v=>v&&typeof v==='object'?v:JSON.parse(v||'null'),bool=v=>[true,'true','t',1,'1'].includes(v);
 const phone=v=>{const d=String(v||'').replace(/\D/g,'');return d.length===13&&d.startsWith('86')?d.slice(2):d;};
 function fail(code){throw Object.assign(new Error(MESSAGES[code]||'子账号资料暂时无法保存，请核对原操作结果'),{code});}
 async function scope(caller,event){
  if(!['distributor','store'].includes(caller.profile?.role))fail('CHILD_EDIT_MANAGER_ONLY');
  const storeId=numericId(event.storeId,'门店编号'),staffId=numericId(event.staffId,'子账号编号');
  const rows=await executeSql(`SELECT public.can_manage_store_subaccounts_v102(${sqlText(caller.uid)},${storeId}) AS allowed,(SELECT id FROM public.staff_accounts WHERE auth_uid=${sqlText(caller.uid)} AND account_status='ACTIVE') AS actor_id`);
  if(!bool(rows[0]?.allowed)||!rows[0]?.actor_id)fail('CHILD_EDIT_MANAGER_ONLY');return{storeId,staffId,uid:caller.uid,actorId:String(rows[0].actor_id)};
 }
 async function read(s){const rows=await executeSql(`SELECT public.store_subaccount_profile_snapshot_v112(${s.storeId},${s.staffId}) AS profile,md5(public.store_subaccount_profile_snapshot_v112(${s.storeId},${s.staffId})::text) AS revision,
  (SELECT jsonb_build_object('requestId',request_id,'kind',kind,'actorName',(SELECT staff_name FROM public.staff_accounts op_actor WHERE op_actor.id=profile_change.actor_id),'owned',actor_id=${s.actorId}) FROM public.store_subaccount_profile_changes profile_change WHERE account_id=${s.staffId} AND state IN ('PREPARED','APPLYING') LIMIT 1) AS pending WHERE public.can_manage_store_subaccounts_v102(${sqlText(s.uid)},${s.storeId})`);
  const r=rows[0],profile=json(r?.profile);if(!profile)fail('CHILD_EDIT_NOT_FOUND');return{profile,revision:r.revision,pending:json(r.pending)};
 }
 async function phase(caller,s,id,step,kind='PROFILE',revision='',fields={},auth=null){const r=await executeSql(`SELECT public.change_store_subaccount_profile_v112(${sqlText(caller.uid)},${s.storeId},${s.staffId},${sqlText(id)},${sqlText(step)},${sqlText(kind)},${sqlText(revision)},${sqlText(JSON.stringify(fields))}::jsonb,${auth?sqlText(JSON.stringify(auth))+'::jsonb':'NULL'}) AS entry`);return json(r[0]?.entry);}
 async function receipt(s,id){const r=await executeSql(`SELECT to_jsonb(c) AS entry FROM public.store_subaccount_profile_changes c WHERE request_id=${sqlText(id)} AND store_id=${s.storeId} AND account_id=${s.staffId} AND actor_id=${s.actorId}`);return json(r[0]?.entry);}
 async function users(filter){const r=await manager().user.describeUserList({...filter,pageNo:1,pageSize:100});if(!Array.isArray(r?.Data?.UserList)||Number(r.Data.Total||r.Data.TotalCount||0)>100)fail('CHILD_EDIT_AUTH_UNCONFIRMED');return r.Data.UserList;}
 async function user(uid){const rows=(await users({uidList:[uid]})).filter(u=>String(u.Uid)===uid);if(rows.length!==1)fail('CHILD_EDIT_BINDING');return rows[0];}
 async function available(target,uid,name){
  // Serialize SDK calls; keep all statuses, including BLOCKED, in the check.
  for(const filter of [{phone:target},{phone:'+86'+target},...(name?[{name}]:[])]){
   if((await users(filter)).some(u=>String(u.Uid)!==uid&&(phone(u.Phone)===target||name&&u.Name===name)))fail('CHILD_EDIT_PHONE_TAKEN');
  }
 }
 async function drive(caller,s,id,entry,password){
  if(!entry)return{ok:true,notFound:true,...await read(s)};
  if(entry.state==='FAILED')return{ok:true,failed:true,...await read(s)};
  if(entry.state==='COMPLETED')return{ok:true,completed:true,operationKind:entry.kind,...await read(s)};
  const before=entry.before_profile,after=entry.after_profile,uid=before.authUid;
  let passwordWritten=false;
  if(entry.state==='PREPARED'){
   let current,newName;
   try{
    if(before.status!=='ACTIVE')fail('CHILD_EDIT_INACTIVE');
    current=await user(uid);if(phone(current.Phone)!==before.phone)fail('CHILD_EDIT_BINDING');
    newName=current.Name===`staff_${before.phone}`?`staff_${after.phone}`:null;
    if(entry.kind==='PROFILE'&&before.phone!==after.phone)await available(after.phone,uid,newName);
   }catch(error){await phase(caller,s,id,'FAIL').catch(()=>{});throw error;}
   if(entry.kind==='PASSWORD'&&!password)return{ok:true,pendingResult:true,passwordPending:true,message:'尚未开始修改密码，请核对原操作；不会自动重发密码',...await read(s)};
   entry=await phase(caller,s,id,'CLAIM','PROFILE','',{}, {uid,phone:before.phone,name:String(current.Name||''),status:String(current.UserStatus||'')});
   if(entry.claimed===true){
    if(entry.kind==='PASSWORD'){
     try{const r=await manager().user.modifyUser({uid,password});passwordWritten=r?.Data?.Success===true;}catch(_){/* Cannot verify or replay an uncertain password write. */}
    }else if(before.phone!==after.phone){
     try{await manager().user.modifyUser({uid,phone:after.phone,...(newName?{name:newName}:{})});}catch(_){/* Exact UID readback decides; never retry the Auth write. */}
    }
   }
  }
  if(entry.kind==='PASSWORD'){
   if(!passwordWritten)return{ok:true,pendingResult:true,passwordPending:true,message:'密码修改结果尚未确认，请先核对实际登录；本次密码不会自动重发',...await read(s)};
  }else{
   const current=await user(uid),oldName=entry.auth_before?.name,expectedName=oldName===`staff_${before.phone}`?`staff_${after.phone}`:oldName;
   if(phone(current.Phone)!==after.phone||String(current.Name||'')!==expectedName||String(current.UserStatus||'')!==entry.auth_before?.status)return{ok:true,pendingResult:true,message:'手机号改绑结果尚待确认，请核对原操作结果',...await read(s)};
  }
  if(entry.kind==='PROFILE'&&before.phone!==after.phone){
   try{await available(before.phone,uid,`staff_${before.phone}`);}
   catch(_){return{ok:true,pendingResult:true,message:'新号已改绑，原手机号释放尚待确认，请核对原操作结果',...await read(s)};}
  }
  await phase(caller,s,id,'COMPLETE');
  if((await receipt(s,id))?.state!=='COMPLETED')fail('CHILD_EDIT_PENDING');
  return{ok:true,completed:true,operationKind:entry.kind,...await read(s)};
 }
 async function handle(action,caller,event){try{
  const s=await scope(caller,event);
  if(action==='getStoreSubaccountEditableProfile')return{ok:true,...await read(s)};
  const id=String(event.clientRequestId||'');if(!/^[A-Za-z0-9_-]{8,96}$/.test(id))fail('CHILD_EDIT_INVALID');
  let entry,password='';
  if(action==='recoverStoreSubaccountProfileChange')entry=await receipt(s,id);
  else{
   const current=await read(s);
   if(current.profile.status!=='ACTIVE')fail('CHILD_EDIT_INACTIVE');
   if(!/^[a-f0-9]{32}$/.test(String(event.revision||'')))fail('CHILD_EDIT_STALE');
   if(action==='saveStoreSubaccountProfile'){
    const name=String(event.name||'').trim(),number=String(event.phone||'').trim();if(!name||name.length>64||!/^1[3-9]\d{9}$/.test(number))fail('CHILD_EDIT_INVALID');
    if(number!==current.profile.phone&&event.confirmPhoneChange!==true)fail('CHILD_EDIT_PHONE_CONFIRMATION');
    entry=await phase(caller,s,id,'PREPARE','PROFILE',event.revision,{name,phone:number});
   }else if(action==='resetStoreSubaccountPassword'){
    password=validatePassword(event.newPassword);entry=await phase(caller,s,id,'PREPARE','PASSWORD',event.revision,{});
   }else fail('CHILD_EDIT_INVALID');
  }
  return await drive(caller,s,id,entry,password);
 }catch(error){const code=Object.keys(MESSAGES).find(k=>String(error.message).includes(k));if(code)fail(code);if(String(error.code||'').startsWith('CHILD_EDIT_'))throw error;fail('CHILD_EDIT_UNAVAILABLE');}}
 return{handle};
}
module.exports={createStoreSubaccountProfiles};
