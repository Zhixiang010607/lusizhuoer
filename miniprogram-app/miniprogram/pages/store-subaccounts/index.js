const {callStaff}=require('../../services/api');
const {requireSession}=require('../../services/session');
const validPassword=p=>p.length>=8&&p.length<=32&&/^[A-Za-z0-9]/.test(p)&&[/[A-Z]/,/[a-z]/,/\d/,/[^A-Za-z\d]/].filter(r=>r.test(p)).length>=3;
Page({
 data:{storeId:'',allowed:false,loading:true,busy:false,status:'ACTIVE',rows:[],counts:{active:0,archived:0},page:1,totalPages:1,total:0,pageInput:'1',listReady:false,creating:false,name:'',phone:'',password:'',confirmation:'',passwordVisible:false,pending:false,needsPassword:false,message:'',error:false},
 async onLoad(options){const session=requireSession(["hq", "store"]);if(!session)return;this._uid=session.uid;this._unloaded=false;this._loadEpoch=0;this._opEpoch=0;
  const storeId=String(session.role==='hq'?options.storeId||'':session.storeId||'');if(!/^\d+$/.test(storeId)){this.setData({loading:false,message:'未找到门店，请返回后重新进入',error:true});return;}
  this._key=`store-sub-operation:${session.uid}:${storeId}`;this._requestId=String(wx.getStorageSync(this._key)||'');this.setData({storeId,pending:!!this._requestId});
  try{const result=await callStaff('getStoreSubaccountAccess',{storeId});if(!this.active())return;if(!result.canManage||String(result.storeId)!==storeId)throw Error('当前账号无权管理该店子账号');this.setData({allowed:true});await this.load();}
  catch(e){if(this.active())this.setData({loading:false,message:e.message||'子账号管理暂不可用',error:true});}
 },
 active(){const session=requireSession(["hq", "store"]);return !this._unloaded&&session?.uid===this._uid;},
 onHide(){this.setData({password:'',confirmation:'',passwordVisible:false});},
 onUnload(){this._unloaded=true;this._loadEpoch++;this._opEpoch++;this.setData({password:'',confirmation:'',passwordVisible:false});},
 async load(){if(!this.data.allowed||!this.active())return;const epoch=++this._loadEpoch,status=this.data.status,page=this.data.page;this.setData({loading:true});
  try{const r=await callStaff('listStoreSubaccounts',{storeId:this.data.storeId,status,page});if(!this.active()||epoch!==this._loadEpoch)return;this.setData({rows:r.rows||[],counts:r.counts,page:r.page,totalPages:r.totalPages,total:r.total,pageInput:String(r.page),listReady:true});}
  catch(e){if(this.active()&&epoch===this._loadEpoch)this.setData({rows:[],listReady:false,message:e.message||'子账号名单读取失败',error:true});}
  finally{if(this.active()&&epoch===this._loadEpoch)this.setData({loading:false});}
 },
 onShow(){if(this.data.allowed && !this.data.busy)this.load();},
 edit(e){if(this.data.busy||this.data.loading||this.data.pending)return;const row=this.data.rows.find(r=>String(r.id)===String(e.currentTarget.dataset.id));if(!row)return;wx.navigateTo({url:`/pages/store-subaccount-edit/index?storeId=${encodeURIComponent(this.data.storeId)}&staffId=${encodeURIComponent(row.id)}`});},
 chooseStatus(e){if(this.data.loading||this.data.busy)return;const status=e.currentTarget.dataset.status;if(!['ACTIVE','ARCHIVED'].includes(status))return;this.setData({status,page:1});this.load();},
 create(){if(this.data.busy||this.data.pending)return;this.setData({creating:!this.data.creating,name:'',phone:'',password:'',confirmation:'',passwordVisible:false,message:'',error:false});},
 input(e){if(this.data.busy)return;const field=e.currentTarget.dataset.field;if(!['name','phone','password','confirmation'].includes(field))return;if(this.data.pending&&!['password','confirmation'].includes(field))return;this.setData({[field]:String(e.detail.value||'')});},
 togglePassword(){if(!this.data.busy)this.setData({passwordVisible:!this.data.passwordVisible});},
 beginRequest(){this._requestId=`sub_${Date.now()}_${Math.random().toString(36).slice(2,12)}`;wx.setStorageSync(this._key,this._requestId);this.setData({pending:true});return this._requestId;},
 clearRequest(){wx.removeStorageSync(this._key);this._requestId='';this.setData({pending:false,needsPassword:false});},
 async accepted(r){
  this.setData({password:'',confirmation:'',passwordVisible:false});
  if(r.completed){this.clearRequest();this.setData({creating:false,message:'操作已完成，已重新读取子账号名单。',error:false});await this.load();}
  else if(r.failed||r.notFound){this.clearRequest();this.setData({message:'本次操作未完成，请检查后重新操作',error:true});}
  else this.setData({pending:true,needsPassword:!!r.needsPassword,message:r.message||'结果尚待确认，请核对原操作结果',error:true});
 },
 async submit(){if(this.data.busy||this.data.loading||this.data.pending||!this.data.allowed)return;const name=this.data.name.trim(),phone=this.data.phone.trim(),password=this.data.password;
  if(!name||name.length>64||!/^1[3-9]\d{9}$/.test(phone)){this.setData({message:'请填写姓名和11位中国大陆手机号',error:true});return;}
  if(!validPassword(password)){this.setData({message:'初始密码须为8–32位、字母或数字开头，并包含至少三类字符',error:true});return;}
  if(password!==this.data.confirmation){this.setData({message:'两次输入的密码不一致',error:true});return;}
  const epoch=++this._opEpoch;this.setData({busy:true,message:'正在建立子账号…',error:false});
  try{const id=this.beginRequest();this.setData({password:'',confirmation:'',passwordVisible:false});const r=await callStaff('createStoreSubaccount',{storeId:this.data.storeId,name,phone,initialPassword:password,clientRequestId:id});if(this.active()&&epoch===this._opEpoch)await this.accepted(r);}
  catch(e){if(this.active()&&epoch===this._opEpoch)this.setData({message:e.message||'建立结果尚待核对',error:true});}
  finally{if(this.active()&&epoch===this._opEpoch)this.setData({busy:false});}
 },
 async setStatus(e){if(this.data.busy||this.data.loading||this.data.pending)return;const row=this.data.rows.find(r=>String(r.id)===String(e.currentTarget.dataset.id));if(!row||row.pending)return;
  const status=row.status==='ACTIVE'?'ARCHIVED':'ACTIVE',label=status==='ACTIVE'?'激活':'封存';const epoch=++this._opEpoch;this.setData({busy:true});
  try{const yes=await new Promise(resolve=>wx.showModal({title:`${label}子账号`,content:`确认${label}“${row.name}”？${status==='ARCHIVED'?'将停止该账号登录和办理，历史记录保留。':'恢复该账号的本店访问。'}`,confirmText:`确认${label}`,success:r=>resolve(r.confirm),fail:()=>resolve(false)}));if(!yes||!this.active()||epoch!==this._opEpoch)return;
   const id=this.beginRequest();const r=await callStaff('setStoreSubaccountStatus',{storeId:this.data.storeId,staffId:row.id,status,clientRequestId:id});if(this.active()&&epoch===this._opEpoch)await this.accepted(r);
  }catch(e){if(this.active()&&epoch===this._opEpoch)this.setData({message:e.message||'状态变更尚待核对',error:true});}
  finally{if(this.active()&&epoch===this._opEpoch)this.setData({busy:false});}
 },
 async recover(){if(this.data.busy||!this._requestId||!this.data.allowed)return;let password='';if(this.data.needsPassword){password=this.data.password;if(!validPassword(password)||password!==this.data.confirmation){this.setData({message:'请重新填写符合规则且两次一致的初始密码',error:true});return;}}
  const epoch=++this._opEpoch;this.setData({busy:true,message:'正在核对原操作…',error:false});try{this.setData({password:'',confirmation:'',passwordVisible:false});const r=await callStaff('recoverStoreSubaccountOperation',{storeId:this.data.storeId,clientRequestId:this._requestId,...(password?{initialPassword:password}:{})});if(this.active()&&epoch===this._opEpoch)await this.accepted(r);}
  catch(e){if(this.active()&&epoch===this._opEpoch)this.setData({message:e.message||'暂时无法核对，请稍后重试',error:true});}finally{if(this.active()&&epoch===this._opEpoch)this.setData({busy:false});}
 },
 inputPage(e){this.setData({pageInput:String(e.detail.value||'')});},
 pageTo(e){if(this.data.busy||this.data.loading)return;const direction=Number(e.currentTarget.dataset.direction||0),raw=direction?String(this.data.page+direction):this.data.pageInput.trim(),page=Number(raw);if(!/^\d+$/.test(raw)||!Number.isSafeInteger(page)||page<1||page>this.data.totalPages){this.setData({message:`请输入1至${this.data.totalPages}之间的页码`,error:true});return;}this.setData({page});this.load();},
 retryAccess(){if(!this.data.busy)this.onLoad({storeId:this.data.storeId});},
 back(){wx.navigateBack();}
});
