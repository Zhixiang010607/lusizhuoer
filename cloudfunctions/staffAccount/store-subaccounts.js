"use strict";
const crypto=require("node:crypto");
const MESSAGES={SUBACCOUNT_MANAGER_ONLY:"仅本店主账号或所属品牌商可以管理子账号",SUBACCOUNT_INVALID:"请检查子账号姓名、手机号或状态",SUBACCOUNT_REQUEST_CONFLICT:"本次操作编号与原提交不一致",SUBACCOUNT_STORE_ARCHIVED:"门店已封存，不能新建或激活子账号",SUBACCOUNT_PHONE_TAKEN:"该手机号已被占用，请使用其他手机号",SUBACCOUNT_NOT_FOUND:"未找到本店的这个子账号或操作",SUBACCOUNT_PENDING:"本次操作尚待核对，请核对原操作结果",SUBACCOUNT_STALE:"账号状态已变化，请重新读取后操作"};
function createStoreSubaccounts({executeSql,sqlText,numericId,validatePassword,manager}){
 const json=v=>v&&typeof v==="object"?v:JSON.parse(v||"null"),bool=v=>[true,'true','t',1,'1'].includes(v);
 const phone=v=>{const d=String(v||"").replace(/\D/g,"");return d.length===13&&d.startsWith('86')?d.slice(2):d;};
 function fail(code){throw Object.assign(new Error(MESSAGES[code]||"子账号服务暂不可用，请稍后核对原操作"),{code});}
 async function scope(caller,event){
  if(!['hq','store','distributor'].includes(caller.profile?.role))fail('SUBACCOUNT_MANAGER_ONLY');
  let storeId;
  if(caller.profile.role!=='store')storeId=numericId(event.storeId,'门店编号');
  else{
   const rows=await executeSql(`SELECT id FROM public.stores WHERE store_account_id=(SELECT id FROM public.staff_accounts WHERE auth_uid=${sqlText(caller.uid)} AND account_status='ACTIVE' AND role_code='store') AND store_status='ACTIVE'`);
   if(rows.length!==1)fail('SUBACCOUNT_MANAGER_ONLY');storeId=numericId(rows[0].id,'门店编号');
   if(event.storeId && String(event.storeId)!==String(storeId))fail('SUBACCOUNT_MANAGER_ONLY');
  }
  if(caller.profile.role!=='store'){
   const role=caller.profile.role;
   const rows=await executeSql(`SELECT a.id AS actor_id, s.store_status FROM public.staff_accounts a
     JOIN public.stores s ON s.id=${storeId}
     WHERE a.auth_uid=${sqlText(caller.uid)} AND a.role_code=${sqlText(role)} AND a.account_status='ACTIVE'
       AND (a.role_code='hq' OR public.distributor_can_read_store_v109(a.auth_uid,s.id))`);
   if(rows.length!==1)fail('SUBACCOUNT_MANAGER_ONLY');
   return{storeId,actorId:String(rows[0].actor_id),readOnly:role==='hq'||rows[0].store_status!=='ACTIVE'};
  }
  const rows=await executeSql(`SELECT public.can_manage_store_subaccounts_v102(${sqlText(caller.uid)},${storeId}) AS allowed,(SELECT id FROM public.staff_accounts WHERE auth_uid=${sqlText(caller.uid)} AND account_status='ACTIVE') AS actor_id`);
  if(!bool(rows[0]?.allowed))fail('SUBACCOUNT_MANAGER_ONLY');return{storeId,actorId:String(rows[0].actor_id)};
 }
 async function list(storeId,event){
  const status=String(event.status||'ACTIVE');if(!['ACTIVE','ARCHIVED'].includes(status))fail('SUBACCOUNT_INVALID');
  const page=Number(event.page||1);if(!Number.isSafeInteger(page)||page<1)fail('SUBACCOUNT_INVALID');
  const counts=await executeSql(`SELECT count(*) FILTER(WHERE a.account_status='ACTIVE') AS active,count(*) FILTER(WHERE a.account_status='ARCHIVED') AS archived FROM public.store_subaccounts b JOIN public.staff_accounts a ON a.id=b.staff_account_id WHERE b.store_id=${storeId}`);
  if(counts.length!==1)fail('SUBACCOUNT_UNAVAILABLE');
  const total=Number(counts[0]?.[status==='ACTIVE'?'active':'archived']||0),pages=Math.max(1,Math.ceil(total/10)),actual=Math.min(page,pages);
  const rows=await executeSql(`SELECT a.id::text AS id,a.staff_name AS name,a.phone::text AS phone,a.account_status AS status,b.created_at,
    (EXISTS(SELECT 1 FROM public.store_subaccount_operations o WHERE o.target_staff_id=a.id AND o.state IN ('PREPARED','APPLYING')) OR EXISTS(SELECT 1 FROM public.store_subaccount_profile_changes c WHERE c.account_id=a.id AND c.state IN ('PREPARED','APPLYING'))) AS pending
    FROM public.store_subaccounts b JOIN public.staff_accounts a ON a.id=b.staff_account_id WHERE b.store_id=${storeId} AND a.account_status=${sqlText(status)} ORDER BY a.id LIMIT 10 OFFSET ${(actual-1)*10}`);
  return{ok:true,storeId:String(storeId),rows:rows.map(r=>({...r,pending:bool(r.pending)})),counts:{active:Number(counts[0]?.active||0),archived:Number(counts[0]?.archived||0)},page:actual,totalPages:pages,total};
 }
 async function phase(caller,storeId,id,name,kind='',fields={}){const r=await executeSql(`SELECT public.store_subaccount_operation_v102(${sqlText(caller.uid)},${storeId},${sqlText(id)},${sqlText(name)},${sqlText(kind)},${sqlText(JSON.stringify(fields))}::jsonb) AS entry`);return json(r[0]?.entry);}
 async function auths(filter){const r=await manager().user.describeUserList({...filter,pageNo:1,pageSize:100});if(!Array.isArray(r?.Data?.UserList)||Number(r.Data.Total||r.Data.TotalCount||0)>100)fail('SUBACCOUNT_AUTH_UNCONFIRMED');return r.Data.UserList;}
 async function authUser(uid){const r=(await auths({uidList:[uid]})).filter(u=>String(u.Uid)===uid);if(r.length>1)fail('SUBACCOUNT_AUTH_UNCONFIRMED');return r[0]||null;}
 const description=entry=>`LSG_STORE_SUB:${entry.request_id}:${entry.store_id}:${entry.actor_id}`;
 function owned(user,entry){return user && String(user.Uid)===entry.target_uid && phone(user.Phone)===entry.fields.phone && user.Name===`staff_${entry.fields.phone}` && user.Description===description(entry);}
 async function drive(caller,storeId,id,entry,password){
  if(!entry)return{ok:true,notFound:true};if(entry.state==='FAILED')return{ok:true,failed:true};if(entry.state==='COMPLETED')return{ok:true,completed:true,staffId:String(entry.target_staff_id||'')};
  if(entry.state==='PREPARED'){
   let user;
   try{
    user=await authUser(entry.target_uid);
    if(entry.kind==='CREATE'){
     const users=(await Promise.all([auths({phone:entry.fields.phone}),auths({phone:`+86${entry.fields.phone}`}),auths({name:`staff_${entry.fields.phone}`})])).flat();
     if(users.some(u=>(phone(u.Phone)===entry.fields.phone || u.Name===`staff_${entry.fields.phone}`)&&!owned(u,entry)))fail('SUBACCOUNT_PHONE_TAKEN');
     if(user&&!owned(user,entry))fail('SUBACCOUNT_PHONE_TAKEN');
     if(!user&&!password)return{ok:true,needsPassword:true,message:'本次尚未建立认证账号，请重新填写初始密码继续原操作'};
    }else if(!user)fail('SUBACCOUNT_NOT_FOUND');
   }catch(error){await phase(caller,storeId,id,'FAIL').catch(()=>{});throw error;}
   entry=await phase(caller,storeId,id,'CLAIM');
   if(entry?.claimed===true){try{
    if(entry.kind==='CREATE'&&!user)await manager().user.createUser({uid:entry.target_uid,name:`staff_${entry.fields.phone}`,password,type:'externalUser',userStatus:'ACTIVE',phone:entry.fields.phone,nickName:entry.fields.name,description:description(entry)});
    else if(entry.kind==='STATUS')await manager().user.modifyUser({uid:entry.target_uid,userStatus:entry.fields.status==='ACTIVE'?'ACTIVE':'BLOCKED'});
   }catch(_){/* An uncertain provider response never causes a second write. */}}
  }
  const user=await authUser(entry.target_uid);
  const verified=entry.kind==='CREATE'?owned(user,entry)&&user.UserStatus==='ACTIVE':user&&user.UserStatus===(entry.fields.status==='ACTIVE'?'ACTIVE':'BLOCKED');
  if(!verified)return{ok:true,pendingResult:true,message:'认证结果尚待确认，请稍后核对原操作结果'};
  await phase(caller,storeId,id,'COMPLETE');
  const rows=await executeSql(`SELECT to_jsonb(o) AS entry FROM public.store_subaccount_operations o WHERE request_id=${sqlText(id)} AND store_id=${storeId}`);
  if(json(rows[0]?.entry)?.state!=='COMPLETED')fail('SUBACCOUNT_PENDING');
  return{ok:true,completed:true};
 }
 async function handle(action,caller,event){try{
  const {storeId,actorId,readOnly}=await scope(caller,event);
  if(action==='getStoreSubaccountAccess')return{ok:true,canView:true,canManage:!readOnly,storeId:String(storeId)};
  if(action==='listStoreSubaccounts'){
   const result=await list(storeId,event);
   if(caller.profile.role==='distributor')await scope(caller,event);
   return result;
  }
  if(readOnly)fail('SUBACCOUNT_MANAGER_ONLY');
  const id=String(event.clientRequestId||'');if(!/^[A-Za-z0-9_-]{8,96}$/.test(id))fail('SUBACCOUNT_INVALID');
  let entry,password='';
  if(action==='createStoreSubaccount'){
   const name=String(event.name||'').trim(),number=String(event.phone||'').trim();if(!name||name.length>64||!/^1[3-9]\d{9}$/.test(number))fail('SUBACCOUNT_INVALID');password=validatePassword(event.initialPassword);
   const uid='lsgsub_'+crypto.createHash('sha256').update(`${caller.uid}:${storeId}:${id}`).digest('hex').slice(0,40);
   entry=await phase(caller,storeId,id,'PREPARE','CREATE',{name,phone:number,uid});
  }else if(action==='setStoreSubaccountStatus'){
   const staffId=String(numericId(event.staffId,'子账号编号')),status=String(event.status||'');if(!['ACTIVE','ARCHIVED'].includes(status))fail('SUBACCOUNT_INVALID');
   entry=await phase(caller,storeId,id,'PREPARE','STATUS',{staffId,status});
  }else if(action==='recoverStoreSubaccountOperation'){
   const rows=await executeSql(`SELECT to_jsonb(o) AS entry FROM public.store_subaccount_operations o WHERE request_id=${sqlText(id)} AND store_id=${storeId} AND actor_id=${actorId}`);entry=json(rows[0]?.entry);
   if(event.initialPassword)password=validatePassword(event.initialPassword);
  }else fail('SUBACCOUNT_INVALID');
  return await drive(caller,storeId,id,entry,password);
 }catch(error){if(String(error.message).includes('CHILD_EDIT_PENDING'))fail('SUBACCOUNT_PENDING');const code=Object.keys(MESSAGES).find(k=>String(error.message).includes(k));if(code)fail(code);if(String(error.code||'').startsWith('SUBACCOUNT_'))throw error;fail('SUBACCOUNT_UNAVAILABLE');}}
 return{handle};
}
module.exports={createStoreSubaccounts};
