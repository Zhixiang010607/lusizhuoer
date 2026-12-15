"use strict";
const test=require('node:test'),assert=require('node:assert/strict');
const cases=[
 ['teacher-profile','createTeacherProfiles','recoverTeacherProfileChange',{teacherId:'10'}],
 ['store-profile','createStoreProfiles','recoverStoreProfileChange',{storeId:'10'}],
 ['store-subaccount-profile','createStoreSubaccountProfiles','recoverStoreSubaccountProfileChange',{storeId:'10',staffId:'20'}],
 ['distributor-accounts','createDistributorAccounts','recoverDistributorOperation',{}]
];
function fixture(spec,mode){
 const old='13900001000',next='13900001001',uid='synthetic-fixed-uid';let orphan=mode!=='lookup',lookupFailed=mode==='lookup',writes=0,completes=0;
 const before={authUid:uid,phone:old,contactPhone:old},after={authUid:uid,phone:next,contactPhone:next};
 const entry={state:'APPLYING',kind:'PROFILE',target_uid:uid,target_staff_id:'20',before_profile:before,after_profile:after,fields:{phone:next},auth_before:{uid,phone:old,name:'staff_'+old,status:'ACTIVE'}};
 const own={Uid:uid,Phone:next,Name:'staff_'+next,UserStatus:'ACTIVE'};
 const executeSql=async sql=>{
  if(sql.includes("'COMPLETE'")){completes++;entry.state='COMPLETED';return[{entry:{...entry}}];}
  if(sql.startsWith('SELECT public.can_manage_store_subaccounts'))return[{allowed:true,actor_id:'1'}];
  if(sql.includes('snapshot_'))return[{profile:after,revision:'a'.repeat(32),pending:entry.state==='COMPLETED'?null:{requestId:'synthetic_recovery'}}];
  if(sql.includes('to_jsonb('))return[{entry:{...entry}}];
  if(sql.startsWith('SELECT id FROM public.staff_accounts'))return[{id:'1'}];
  throw Error('Unexpected fixture SQL '+sql);
 };
 const manager=()=>({user:{async describeUserList(filter){
  if(lookupFailed&&(filter.phone===old||filter.phone==='+86'+old||filter.name==='staff_'+old))throw Error('synthetic lookup offline');
  const foreign={Uid:'unrelated-blocked-uid',UserStatus:'BLOCKED',Phone:mode==='phone'?'+86'+old:'',Name:mode==='name'?'staff_'+old:'unrelated'};
  return{Data:{UserList:[own,...orphan?[foreign]:[]].filter(u=>filter.uidList?filter.uidList.includes(u.Uid):filter.phone?u.Phone.replace(/^\+86/,'')===filter.phone.replace(/^\+86/,''):u.Name===filter.name)}};
 },async modifyUser(){writes++;throw Error('Recovery must not repeat Auth writes');},async deleteUser(){throw Error('Never delete an unrelated identity');}}});
 const service=require('../cloudfunctions/staffAccount/'+spec[0])[spec[1]]({executeSql,sqlText:v=>"'"+String(v).replace(/'/g,"''")+"'",numericId:v=>v,validatePassword:v=>v,manager});
 return{recover:()=>service.handle(spec[2],spec[0]==='store-subaccount-profile'?{uid:'synthetic-owner',profile:{role:'store'}}:{uid:'synthetic-hq',profile:{role:'hq'}},{...spec[3],clientRequestId:'synthetic_recovery'}),clear(){orphan=false;lookupFailed=false;},counts:()=>({writes,completes}),own};
}
for(const spec of cases)for(const mode of ['phone','name','lookup'])test(spec[0]+': old '+mode+' cannot be reported released; recovery never writes credentials again',async()=>{
 const f=fixture(spec,mode),pending=await f.recover();assert.equal(pending.pendingResult,true);assert.match(pending.message,/原手机号释放尚待确认/);assert.deepEqual(f.counts(),{writes:0,completes:0});
 // Only the synthetic Auth stub changes here; production code never deletes or adopts another identity.
 f.clear();const done=await f.recover();assert.equal(done.completed,true);assert.deepEqual(f.counts(),{writes:0,completes:1});assert.equal(f.own.Uid,'synthetic-fixed-uid');assert.equal(f.own.UserStatus,'ACTIVE');
});
test('subaccount password responses without Data.Success true remain pending and are never replayed',async()=>{
 const before={authUid:'child-fixture',phone:'13900002000',status:'ACTIVE'},entry={state:'PREPARED',kind:'PASSWORD',before_profile:before,after_profile:before,auth_before:{name:'staff_13900002000',status:'ACTIVE'}};let writes=0,completes=0;
 const service=require('../cloudfunctions/staffAccount/store-subaccount-profile').createStoreSubaccountProfiles({sqlText:v=>"'"+v+"'",numericId:v=>v,validatePassword:v=>v,
 executeSql:async sql=>{if(sql.startsWith('SELECT public.can_manage_store_subaccounts'))return[{allowed:true,actor_id:'1'}];if(sql.includes('snapshot_'))return[{profile:before,revision:'a'.repeat(32)}];if(sql.includes("'CLAIM'")){entry.state='APPLYING';return[{entry:{...entry,claimed:true}}];}if(sql.includes("'PREPARE'"))return[{entry:{...entry}}];if(sql.includes("'COMPLETE'")){completes++;return[{entry}];}if(sql.includes('to_jsonb'))return[{entry:{...entry}}];throw Error(sql);},
 manager:()=>({user:{describeUserList:async()=>({Data:{UserList:[{Uid:'child-fixture',Phone:before.phone,Name:'staff_'+before.phone,UserStatus:'ACTIVE'}]}}),modifyUser:async()=>{writes++;return{RequestId:'synthetic-missing-success'};}}})});
 const caller={uid:'owner-fixture',profile:{role:'store'}},event={storeId:'1',staffId:'2',clientRequestId:'password_fixture',revision:'a'.repeat(32),newPassword:'Aa1!synthetic'};
 assert.equal((await service.handle('resetStoreSubaccountPassword',caller,event)).passwordPending,true);assert.equal((await service.handle('recoverStoreSubaccountProfileChange',caller,event)).passwordPending,true);assert.equal(writes,1);assert.equal(completes,0);
});
