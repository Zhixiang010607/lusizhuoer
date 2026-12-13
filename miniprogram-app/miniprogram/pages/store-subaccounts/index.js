const {callStaff}=require('../../services/api');
const {requireSession}=require('../../services/session');
const validPassword=p=>p.length>=8&&p.length<=32&&/^[A-Za-z0-9]/.test(p)&&[/[A-Z]/,/[a-z]/,/\d/,/[^A-Za-z\d]/].filter(r=>r.test(p)).length>=3;
function accountGroup(status, label) {
 return {status, label, rows: [], total: null, page: 1, totalPages: 1, pageInput: '1', failed: false};
}

Page({
 data:{readOnly:false,storeId:'',allowed:false,loading:true,busy:false,
  groups: [accountGroup('ACTIVE', '活跃'), accountGroup('ARCHIVED', '封存')],
  creating:false,name:'',phone:'',password:'',confirmation:'',passwordVisible:false,pending:false,statusPending:false,needsPassword:false,message:'',error:false},
 async onLoad(options){const session=requireSession(["hq", "store", "distributor"]);if(!session)return;this._uid=session.uid;this._role=session.role;this._unloaded=false;this._loadEpoch=0;this._opEpoch=0;
  const storeId=String(session.role!=='store'?options.storeId||'':session.storeId||'');if(!/^\d+$/.test(storeId)){this.setData({loading:false,message:'未找到门店，请返回后重新进入',error:true});return;}
  if(session.role==='distributor'){
   this.setData({storeId,readOnly:true,allowed:true});
   return this.load();
  }
  this._key=`store-sub-operation:${session.uid}:${storeId}`;this._requestId=String(wx.getStorageSync(this._key)||'');this.setData({storeId, pending: !!this._requestId, statusPending: this._requestId.startsWith('sub_status_')});
  try{const result=await callStaff('getStoreSubaccountAccess',{storeId});if(!this.active())return;if(!result.canManage||String(result.storeId)!==storeId)throw Error('当前账号无权管理该店子账号');this.setData({allowed:true});await this.refreshLists();}
  catch(e){if(this.active())this.setData({loading:false,message:e.message||'子账号管理暂不可用',error:true});}
 },
 active(){const session=requireSession(["hq", "store", "distributor"]);return !this._unloaded&&session?.uid===this._uid&&session?.role===this._role;},
 onHide(){
  if(this.data.readOnly){
   this._loadEpoch++;
   this.setData({loading:false,groups:this.data.groups.map(g=>({...g,rows:[],total:null}))});
  }
  this.setData({password:'',confirmation:'',passwordVisible:false});},
 onUnload(){this._unloaded=true;this._loadEpoch++;this._opEpoch++;this.setData({password:'',confirmation:'',passwordVisible:false});},
 async loadRoster(targetStatus,targetPage) {
  const epoch=++this._loadEpoch;
  const {storeId,groups}=this.data;
  const requested=group=>group.status===targetStatus&&targetPage?targetPage:group.page;
  this.setData({loading:true,message:'',error:false,groups:groups.map(g=>({...g,rows:[],total:null,failed:false}))});
  try {
   const result=await callStaff('getStoreSubaccountRoster',{storeId,activePage:requested(groups[0]),archivedPage:requested(groups[1])});
   if(!this.active()||epoch!==this._loadEpoch)return;
   if(!result.readOnly||result.storeId!==storeId||!Array.isArray(result.groups))throw Error('门店范围未确认');
   const next=groups.map(g=>{
    const group=result.groups.find(item=>item.status===g.status);
    if(!Array.isArray(group?.rows)||group.rows.some(row=>row.status!==g.status))throw Error('子账号名单读取不完整');
    return {...g,...group,pageInput:String(group.page),failed:false};
   });
   this.setData({groups:next,loading:false});
  } catch(e) {
   if(this.active()&&epoch===this._loadEpoch)this.setData({loading:false,message:e.message||'子账号名单读取失败',error:true,allowed:false});
  }
 },
 async load(targetStatus, targetPage, retry = true) {
  if (!this.data.allowed || !this.active()) return;
  if (this.data.readOnly) return this.loadRoster(targetStatus,targetPage);
  const epoch = ++this._loadEpoch;
  const {storeId, groups} = this.data;
  this.setData({loading: true});
  const updated = await Promise.all(groups.map(async group => {
   if (targetStatus && group.status !== targetStatus) return group;
   const page = targetPage || group.page;
   try {
    const result = await callStaff('listStoreSubaccounts', {storeId, status: group.status, page});
    const {rows, total, totalPages} = result;
    if (!Array.isArray(rows) || rows.some(row => row.status !== group.status)) {
     throw Error('子账号状态已变化');
    }
    return {...group, rows, total, totalPages, page: result.page, pageInput: String(result.page), failed: false};
   } catch (_) {
    return {...group, rows: [], total: null, failed: true};
   }
  }));
  if (!this.active() || epoch !== this._loadEpoch) return;
  // A concurrent archive can move a row between the two reads.
  const ids = updated.flatMap(group => group.rows.map(row => String(row.id)));
  if (new Set(ids).size !== ids.length) {
   if (retry) return this.load(undefined, undefined, false);
   this.setData({groups: updated.map(group => ({...group, rows: [], total: null, failed: true})), loading: false});
   return;
  }
  this.setData({groups: updated, loading: false});
 },
 retryList(e) {
  if (!this.data.loading && !this.data.busy) return this.load(e.currentTarget.dataset.status);
 },
 findRow(e) {
  const {status, id} = e.currentTarget.dataset;
  const group = this.data.groups.find(item => item.status === status);
  return group?.rows.find(row => String(row.id) === String(id));
 },
 refreshLists() {
  if (this.data.statusPending) return this.recover();
  return this.load();
 },
 onShow() {
  if (this.data.allowed && !this.data.busy && (!this.data.readOnly || !this.data.loading)) return this.refreshLists();
 },
 edit(e){if(this.data.readOnly||this.data.busy||this.data.loading||this.data.pending)return;const row=this.findRow(e);if(!row)return;wx.navigateTo({url:`/pages/store-subaccount-edit/index?storeId=${encodeURIComponent(this.data.storeId)}&staffId=${encodeURIComponent(row.id)}`});},
 create(){if(this.data.readOnly||this.data.busy||this.data.pending)return;this.setData({creating:!this.data.creating,name:'',phone:'',password:'',confirmation:'',passwordVisible:false,message:'',error:false});},
 input(e){if(this.data.busy)return;const field=e.currentTarget.dataset.field;if(!['name','phone','password','confirmation'].includes(field))return;if(this.data.pending&&!['password','confirmation'].includes(field))return;this.setData({[field]:String(e.detail.value||'')});},
 togglePassword(){if(!this.data.busy)this.setData({passwordVisible:!this.data.passwordVisible});},
 beginRequest(statusPending = false) {
  const prefix = statusPending ? 'sub_status_' : 'sub_';
  const id = prefix + Date.now() + '_' + Math.random().toString(36).slice(2,12);
  wx.setStorageSync(this._key, id);
  this._requestId = id;
  this.setData({pending: true, statusPending});
  return id;
 },
 clearRequest(){wx.removeStorageSync(this._key);this._requestId='';this.setData({pending:false,statusPending:false,needsPassword:false});},
 async accepted(r, successMessage = '操作已完成'){
  this.setData({password:'',confirmation:'',passwordVisible:false});
  if(r.completed){this.clearRequest();this.setData({creating:false,message:successMessage,error:false});await this.load();}
  else if(r.failed||r.notFound){this.clearRequest();this.setData({message:'本次操作未完成，请检查后重新操作',error:true});}
  else this.setData({pending:true,needsPassword:!!r.needsPassword,message:r.message||'结果尚待确认，请核对原操作结果',error:true});
 },
 async submit(){if(this.data.readOnly||this.data.busy||this.data.loading||this.data.pending||!this.data.allowed)return;const name=this.data.name.trim(),phone=this.data.phone.trim(),password=this.data.password;
  if(!name||name.length>64||!/^1[3-9]\d{9}$/.test(phone)){this.setData({message:'请填写姓名和11位中国大陆手机号',error:true});return;}
  if(!validPassword(password)){this.setData({message:'初始密码须为8–32位、字母或数字开头，并包含至少三类字符',error:true});return;}
  if(password!==this.data.confirmation){this.setData({message:'两次输入的密码不一致',error:true});return;}
  const epoch=++this._opEpoch;this.setData({busy:true,message:'正在建立子账号…',error:false});
  try{const id=this.beginRequest();this.setData({password:'',confirmation:'',passwordVisible:false});const r=await callStaff('createStoreSubaccount',{storeId:this.data.storeId,name,phone,initialPassword:password,clientRequestId:id});if(this.active()&&epoch===this._opEpoch)await this.accepted(r);}
  catch(e){if(this.active()&&epoch===this._opEpoch)this.setData({message:e.message||'建立结果尚待核对',error:true});}
  finally{if(this.active()&&epoch===this._opEpoch)this.setData({busy:false});}
 },
 async setStatus(e) {
  if (this.data.readOnly || !this.data.allowed || !this.active() || this.data.busy || this.data.loading || this.data.pending) return;
  const row = this.findRow(e);
  if (!row || row.pending) return;
  const status = row.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE';
  const label = status === 'ACTIVE' ? '激活' : '封存';
  const epoch = ++this._opEpoch;
  this.setData({busy: true});
  try {
   const yes = await new Promise(resolve => wx.showModal({
    title: label + '子账号',
    content: `确认${label}“${row.name}”？` + (status === 'ARCHIVED' ? '将停止该账号登录和办理，历史记录保留。' : '恢复该账号的本店访问。'),
    confirmText: '确认' + label, success: r => resolve(r.confirm), fail: () => resolve(false)
   }));
   if (!yes || !this.active() || epoch !== this._opEpoch) return;
   const clientRequestId = this.beginRequest(true);
   this.setData({message: '正在' + label + '…', error: false});
   let result;
   try {
    result = await callStaff('setStoreSubaccountStatus', {storeId: this.data.storeId, staffId: row.id, status, clientRequestId});
   } catch (error) {
    if (!this.active() || epoch !== this._opEpoch) return;
    if (['SUBACCOUNT_INVALID', 'SUBACCOUNT_MANAGER_ONLY', 'SUBACCOUNT_NOT_FOUND', 'SUBACCOUNT_STALE', 'SUBACCOUNT_STORE_ARCHIVED'].includes(error.code)) {
     this.clearRequest();
     this.setData({message: error.message, error: true});
     await this.load();
     return;
    }
    result = {pendingResult: true};
   }
   if (!this.active() || epoch !== this._opEpoch) return;
   if (result.pendingResult) {
    await this.readStatusResult(epoch, '子账号已' + label, true);
   } else {
    await this.accepted(result, '子账号已' + label);
   }
  } catch (_) {
   if (this.active() && epoch === this._opEpoch) this.setData({message: '暂时无法更新子账号，请稍后重试', error: true});
  } finally {
   if (this.active() && epoch === this._opEpoch) this.setData({busy: false});
  }
 },
 async readStatusResult(epoch, successMessage, immediate = false) {
  // Only reconcile the original operation. Never submit a second status change.
  const request = {storeId: this.data.storeId, clientRequestId: this._requestId};
  const result = await callStaff('recoverStoreSubaccountOperation', request).catch(() => null);
  if (!this.active() || epoch !== this._opEpoch) return;
  // After a transport interruption the first lookup may precede request creation.
  if (result?.completed || result?.failed || (result?.notFound && !immediate)) {
   await this.accepted(result, successMessage);
  } else {
   this.setData({message: '暂未取得处理结果，请稍后刷新名单', error: true});
  }
  if (!result?.completed) await this.load();
 },
 async recover(){if(this.data.readOnly||this.data.busy||!this._requestId||!this.data.allowed||!this.active())return;
  if (this.data.statusPending) {
   const epoch = ++this._opEpoch;
   this.setData({busy: true, message: '', error: false});
   try { await this.readStatusResult(epoch, '子账号状态已更新'); }
   finally { if (this.active() && epoch === this._opEpoch) this.setData({busy: false}); }
   return;
  }
  let password='';if(this.data.needsPassword){password=this.data.password;if(!validPassword(password)||password!==this.data.confirmation){this.setData({message:'请重新填写符合规则且两次一致的初始密码',error:true});return;}}
  const epoch=++this._opEpoch;this.setData({busy:true,message:'正在核对原操作…',error:false});try{this.setData({password:'',confirmation:'',passwordVisible:false});const r=await callStaff('recoverStoreSubaccountOperation',{storeId:this.data.storeId,clientRequestId:this._requestId,...(password?{initialPassword:password}:{})});if(this.active()&&epoch===this._opEpoch)await this.accepted(r);}
  catch(e){if(this.active()&&epoch===this._opEpoch)this.setData({message:e.message||'暂时无法核对，请稍后重试',error:true});}finally{if(this.active()&&epoch===this._opEpoch)this.setData({busy:false});}
 },
 inputPage(e) {
  if (this.data.busy || this.data.loading) return;
  const groups = this.data.groups.map(group => group.status === e.currentTarget.dataset.status
   ? {...group, pageInput: String(e.detail.value || '')} : group);
  this.setData({groups});
 },
 pageTo(e) {
  if (this.data.busy || this.data.loading) return;
  const {status, direction} = e.currentTarget.dataset;
  const group = this.data.groups.find(item => item.status === status);
  if (!group || group.failed) return;
  const raw = direction ? String(group.page + Number(direction)) : group.pageInput.trim();
  const page = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(page) || page < 1 || page > group.totalPages) {
   wx.showToast({title: `请输入1至${group.totalPages}之间的页码`, icon: 'none'});
   return;
  }
  return this.load(status, page);
 },
 retryAccess(){if(!this.data.busy)this.onLoad({storeId:this.data.storeId});},
 back(){wx.navigateBack();}
});
