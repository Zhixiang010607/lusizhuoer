const { readSaveResult } = require("../../services/save-result");
const { callStaff } = require("../../services/api");
const { requireSession } = require("../../services/session");
const LIMITS = {teacherName:64,phone:11};
Page({
  data:{teacherId:"",loading:true,busy:false,pending:false,otherPending:false,revision:"",message:"",error:false,
    passwordEditing:false,newPassword:"",passwordConfirmation:"",passwordVisible:false,passwordMessage:"",passwordError:false,accountReady:false,
    originalPhone:"",form:{teacherName:"",phone:""}},
  async onLoad(options) {
    const session=requireSession(["hq"]); if(!session) return;
    this._uid=session.uid; this._unloaded=false; this._epoch=0;
    const teacherId=String(options.teacherId || "");
    if(!/^\d+$/.test(teacherId)) {this.setData({loading:false,message:"未找到老师，请返回后重新进入",error:true});return;}
    this._key=`teacher-profile-save:${this._uid}:${teacherId}`;
    this._requestId=String(wx.getStorageSync(this._key) || "");
    this.setData({teacherId,pending:!!this._requestId});
    await this.load();
  },
  onShow(){if(this.data.pending) return this.recover();},
  onHide(){this.setData({newPassword:"",passwordConfirmation:"",passwordVisible:false});},
  onUnload(){this._unloaded=true;this._epoch++;this.setData({newPassword:"",passwordConfirmation:"",passwordVisible:false});},
  valid(epoch){const s=requireSession(["hq"]);return !this._unloaded && epoch===this._epoch && s && s.uid===this._uid;},
  applyProfile(result) {
    const p=result.profile;
    if(!p || String(p.teacherId)!==this.data.teacherId || !result.revision) throw new Error("尚未确认老师资料，请重新读取");
    if (p.accountStatus === "ARCHIVED" || p.teacherStatus === "ARCHIVED") {
      this._authUid = "";
      this.setData({revision:"", accountReady:false, passwordEditing:false, newPassword:"", passwordConfirmation:"",
        error:true, message:"非活跃状态，无法修改"});
      return;
    }
    this._authUid=String(p.authUid || "");
    const pending=result.pending;
    if(pending?.owned && !this._requestId) {this._requestId=pending.requestId;wx.setStorageSync(this._key,this._requestId);}
    this.setData({revision:result.revision,originalPhone:p.phone,accountReady:!!this._authUid,
      pending:!!this._requestId,otherPending:!!pending && !pending.owned,pendingActorName:String(pending?.actorName || "").trim(),
      form:{teacherName:p.teacherName,phone:p.phone}});
  },
  async load(){
    if(this.data.busy) return;
    const epoch=++this._epoch;this.setData({loading:true,message:"",error:false});
    try {
      const result=await callStaff("getTeacherEditableProfile",{teacherId:this.data.teacherId});
      if(!this.valid(epoch)) return;
      this.applyProfile(result);
      if(!this.data.revision) return;
      if(this.data.otherPending) this.setData({message:(this.data.pendingActorName || "其他账号")+"正在操作，请稍后再试",error:true});
      else if(this._requestId) await this.readResult(epoch);
    } catch(error){if(this.valid(epoch)) this.setData({message:error.message || "老师资料读取失败，请重试",error:true});}
    finally {if(this.valid(epoch)) this.setData({loading:false});}
  },
  input(event){
    if(this.data.busy || this.data.pending || this.data.otherPending) return;
    const key=event.currentTarget.dataset.field;
    if(!LIMITS[key]) return;
    this.setData({[`form.${key}`]:String(event.detail.value || "").slice(0,LIMITS[key]),message:"",error:false});
  },
  clearRequest(){wx.removeStorageSync(this._key);this._requestId="";this.setData({pending:false});},
  async accept(result){
    const p=result.profile;
    if ((result.completed && (!p || !result.revision)) || (p && !(String(p.teacherId)===this.data.teacherId))) {
      this.setData({message:"暂时无法完成，请稍后再试",error:true});
      return;
    }
    this.clearRequest();
    if(p && result.revision) this.applyProfile(result);
    if(!this.data.revision) return;
    if(result.completed === true) {
      if(result.operationKind === "PASSWORD") this.setData({passwordEditing:false,passwordMessage:"",passwordError:false});
      const pages=getCurrentPages();const previous=pages[pages.length-2];if(previous) previous._needsProfileRefresh=true;
      this.setData({message:"老师资料已保存",error:false});
    } else this.setData({message:result.failed ? "保存失败，资料未更新" : "暂未查到本次保存记录，已刷新资料",error:true});
  },
  async save(){
    if(this.data.loading || this.data.busy || this.data.pending || this.data.otherPending || !this.data.revision) return;
    const f=this.data.form, input={teacherName:f.teacherName.trim(),phone:f.phone.trim()};
    if(!input.teacherName) {this.setData({message:"请填写老师姓名",error:true});return;}
    if(!/^1[3-9]\d{9}$/.test(input.phone)) {this.setData({message:"登录手机号须为11位中国大陆手机号",error:true});return;}
    const epoch=++this._epoch,changed=input.phone!==this.data.originalPhone;
    this.setData({busy:true,message:"",error:false});
    try {
      if(changed) {
        const confirmed=await new Promise(resolve=>wx.showModal({title:"更换登录手机号",content:`确认将 ${this.data.originalPhone} 更换为 ${input.phone}？下次手机号登录请使用新号码，原密码和业务记录继续保留。`,confirmText:"确认换号",success:r=>resolve(r.confirm),fail:()=>resolve(false)}));
        if(!confirmed || !this.valid(epoch)) return;
      }
      if(!this.valid(epoch)) return;
      this._requestId=`teacher_${Date.now()}_${Math.random().toString(36).slice(2,12)}`;
      wx.setStorageSync(this._key,this._requestId);this.setData({pending:true});
      const result=await callStaff("saveTeacherProfile",{teacherId:this.data.teacherId,clientRequestId:this._requestId,revision:this.data.revision,...input,confirmPhoneChange:changed});
      if(!this.valid(epoch)) return;
      if(result?.completed === true || result?.failed === true) await this.accept(result);
      else await this.readResult(epoch);
    } catch(error){
      if(!this.valid(epoch)) return;
      if(this.data.pending) await this.readResult(epoch, /PHONE_TAKEN|INVALID|ARCHIVED|INACTIVE|STALE/.test(error.code || "") && !error.submissionUncertain && !/核对/.test(error.message) ? error.message : "");
      else this.setData({message:"资料保存失败，请重试",error:true});
    }
    finally {if(this.valid(epoch)) this.setData({busy:false});}
  },
  async readResult(epoch, reason = ""){
    const requestId=this._requestId;
    const current=()=>this.valid(epoch) && this._requestId===requestId && !this.data.otherPending;
    if(!requestId || !current()) return;
    this.setData({message:"正在保存…",error:false});
    const result=await readSaveResult(
      ()=>callStaff("recoverTeacherProfileChange",{teacherId:this.data.teacherId,clientRequestId:requestId}), current);
    if(!current()) return;
    if(!result) {
      this.setData({message:reason || "暂时无法完成，请稍后再试",error:true});
      return;
    }
    await this.accept(result);
    if(reason && (result.failed || result.notFound)) this.setData({message:reason,error:true});
  },
  async recover(){
    if(this.data.loading || this.data.busy || !this._requestId || this.data.otherPending || !this.data.revision) return;
    const epoch=++this._epoch;
    this.setData({busy:true});
    try { await this.readResult(epoch); }
    finally { if(this.valid(epoch)) this.setData({busy:false}); }
  },
  editPassword(){if(!this.data.busy && !this.data.pending && !this.data.otherPending) this.setData({passwordEditing:!this.data.passwordEditing,newPassword:"",passwordConfirmation:"",passwordVisible:false,passwordMessage:"",passwordError:false});},
  inputPassword(event){if(this.data.busy) return;const key=event.currentTarget.dataset.field;if(["newPassword","passwordConfirmation"].includes(key)) this.setData({[key]:String(event.detail.value || ""),passwordMessage:"",passwordError:false});},
  togglePassword(){if(!this.data.busy) this.setData({passwordVisible:!this.data.passwordVisible});},
  async savePassword(){
    if(this.data.loading || this.data.busy || this.data.pending || this.data.otherPending || !this._authUid) return;
    const password=this.data.newPassword,groups=[/[A-Z]/,/[a-z]/,/\d/,/[^A-Za-z\d]/].filter(r=>r.test(password)).length;
    if(password.length<8 || password.length>32 || !/^[A-Za-z0-9]/.test(password) || groups<3){this.setData({passwordMessage:"新密码须为8–32位、字母或数字开头，并至少包含大写、小写、数字、特殊字符中的三类",passwordError:true});return;}
    if(password!==this.data.passwordConfirmation){this.setData({passwordMessage:"两次输入的新密码不一致",passwordError:true});return;}
    const epoch=++this._epoch;this.setData({busy:true,passwordMessage:"",passwordError:false});
    try{
      const yes=await new Promise(resolve=>wx.showModal({title:"修改登录密码",content:"确认修改该老师登录密码？老师下次登录后需自行设置密码。",confirmText:"确认修改",success:r=>resolve(r.confirm),fail:()=>resolve(false)}));
      if(!yes || !this.valid(epoch)) return;
      const current=await callStaff("getTeacherEditableProfile",{teacherId:this.data.teacherId});
      if(!this.valid(epoch)) return;
      if (current.profile?.accountStatus === "ARCHIVED" || current.profile?.teacherStatus === "ARCHIVED") throw new Error("非活跃状态，无法修改");
      if(current.profile?.authUid!==this._authUid || current.pending) throw new Error("老师账号或资料保存状态已变化，请重新读取后再修改密码");
      this.setData({newPassword:"",passwordConfirmation:"",passwordVisible:false});
      await callStaff("resetPassword",{uid:this._authUid,newPassword:password});
      if(this.valid(epoch)) this.setData({passwordEditing:false,passwordMessage:"登录密码已修改，老师下次登录后需自行设置密码。",passwordError:false});
    }catch(error){if(this.valid(epoch)) this.setData({newPassword:"",passwordConfirmation:"",passwordVisible:false,passwordMessage:"未能确认密码修改结果，请尝试登录",passwordError:true});}
    finally{if(this.valid(epoch)) this.setData({busy:false});}
  },
  back(){if(!this.data.busy) wx.navigateBack();}
});
