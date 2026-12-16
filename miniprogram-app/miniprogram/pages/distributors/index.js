const { readSaveResult } = require("../../services/save-result");
const {callStaff}=require("../../services/api");
const {requireSession}=require("../../services/session");
const PAGE_SIZE=10;
const VIEWS=new Set(["directory","create","detail","edit","password","assign","stores"]);
const clean=v=>String(v??"").trim();
function passwordError(value){
 if(value.length<8||value.length>32)return"密码须为8–32位";
 if(!/^[A-Za-z0-9]/.test(value))return"密码须以字母或数字开头";
 if([/[A-Z]/,/[a-z]/,/\d/,/[^A-Za-z\d]/].filter(r=>r.test(value)).length<3)return"密码至少包含大写、小写、数字、特殊字符中的三类";
 return"";
}
function rowsView(rows,page=1){
 const pages=Math.max(1,Math.ceil(rows.length/PAGE_SIZE)),current=Math.min(Math.max(page,1),pages);
 return{rows:rows.slice((current-1)*PAGE_SIZE,current*PAGE_SIZE).map((row,i)=>({...row,number:(current-1)*PAGE_SIZE+i+1})),page:current,pages,total:rows.length,input:String(current)};
}
function storeRow(row){return{id:clean(row.id),name:clean(row.store_name),status:clean(row.store_status),contact:clean(row.contact_name),phone:clean(row.contact_phone),owner:clean(row.distributor_id),address:[row.province,row.city,row.district,row.address_detail].filter(Boolean).join(" ")};}
Page({
 data:{session:{},view:"directory",title:"品牌商管理",staffId:"",loading:true,saving:false,message:"",error:false,
  directoryTab:"all",nameQuery:"",phoneQuery:"",searched:false,accounts:[],stores:[],groups:[],profile:null,revision:"",
  name:"",contactName:"",phone:"",password:"",passwordAgain:"",showPassword:false,
  candidateId:"",candidate:null,storeOptions:[],chooserVisible:true,pending:null,needsPassword:false},
 onLoad(options={}){
  const view=VIEWS.has(options.view)?options.view:"directory";
  const session=requireSession(view==="stores"?["distributor"]:["hq"]);if(!session)return;
  const staffId=clean(options.staffId),titles={directory:"品牌商管理",create:"新建品牌商账号",detail:"品牌商账号",edit:"修改品牌商资料",password:"修改品牌商密码",assign:"分配门店",stores:"名下门店"};
  if(["detail","edit","password","assign"].includes(view)&&!/^\d+$/.test(staffId)){this.setData({loading:false,message:"请从品牌商管理进入",error:true});return;}
  this.setData({session,view,staffId,title:titles[view]});this._alive=true;this._pages={};this.read();
  wx.setNavigationBarTitle({title:"露思卓儿"});
 },
 onShow(){
  if(!this.sameOwner())return;
  if(this.data.pending?.owned && !this.data.saving && !this.data.loading && !this.data.needsPassword && !this._refreshAfterEdit)return this.recover();
  if(this._refreshAfterEdit){this._refreshAfterEdit=false;this.setData({profile:null,groups:[]});return this.read();}
 },
 sameOwner(){
  if(!this._alive || this._identityInvalid)return false;
  const session=requireSession(this.data.view==="stores"?["distributor"]:["hq"]);
  if(session?.uid===this.data.session.uid && session?.role===this.data.session.role)return true;
  this._identityInvalid=true;this._epoch=Number(this._epoch||0)+1;
  this.setData({profile:null,accounts:[],stores:[],groups:[],storeOptions:[],candidate:null,candidateId:"",revision:"",
   name:"",contactName:"",phone:"",nameQuery:"",phoneQuery:"",password:"",passwordAgain:"",showPassword:false,pending:null,needsPassword:false,
   loading:false,saving:false,message:"登录身份已变化，请重新进入",error:true});
  return false;
 },
 onHide(){this.setData({password:"",passwordAgain:"",showPassword:false});},
 onUnload(){this._alive=false;this._epoch=Number(this._epoch||0)+1;this.setData({password:"",passwordAgain:""});},
 onPullDownRefresh(){this.read().finally(()=>wx.stopPullDownRefresh());},
 pendingKey(){return`distributor-operation:${this.data.session.uid}:${this.data.staffId||"new"}`;},
 setPending(value){if(value)wx.setStorageSync(this.pendingKey(),value);else wx.removeStorageSync(this.pendingKey());this.setData({pending:value,needsPassword:false});},
 async read(){
  if(!this.sameOwner()||this.data.saving)return;
  if(this.data.view==="assign")this.setData({profile:null,candidate:null,candidateId:"",groups:[],storeOptions:[]});
  const epoch=this._epoch=Number(this._epoch||0)+1;const current=()=>this.sameOwner()&&epoch===this._epoch;this.setData({loading:true,message:"",error:false});
  try{
   const {view,staffId}=this.data;
   if(view==="directory"){
    const result=await callStaff("listDistributors");if(!current())return;
    this.setData({accounts:(result.rows||[]).map(a=>({...a,id:clean(a.id),name:clean(a.name),contact:clean(a.contactName),phone:clean(a.phone),status:clean(a.status),storeCount:Number(a.storeCount||0)}))});
   }else if(view==="stores"){
    const result=await callStaff("listStores");if(!current())return;
    this.setData({stores:(result.stores||[]).map(storeRow)});
   }else if(view!=="create"){
    const results=await Promise.allSettled([callStaff("getDistributorAccount",{staffId}),callStaff("listDistributorStoreCandidates")]);
    if(!current())return;
    for(const r of results)if(r.status==="rejected")throw r.reason;
    const account=results[0].value,profile=account.profile,stores=(results[1].value.rows||[]).map(storeRow);
    if (["edit","password","assign"].includes(view) && profile.status !== "ACTIVE") {
      this.setData({profile:null, revision:"", message:"非活跃状态，无法修改",error:true});
      return;
    }
    this.setData({profile,revision:account.revision,name:profile.name,contactName:profile.contactName,phone:profile.phone,stores,candidateId:"",candidate:null});
    if(account.pending){this.setData({pending:{...account.pending,owned:account.pending.owned===true}});}
    else this.setData({pending:null});
   }
   if(!["directory","stores"].includes(view)){
    const pending=wx.getStorageSync(this.pendingKey());
    if(pending&&!this.data.pending)this.setData({pending});
   }
   this.rebuild();
   if(this.data.pending?.owned)await this.recover();
   else if(this.data.pending)this.setData({message:(this.data.pending?.actorName || "其他总部")+"正在操作，请稍后再试",error:true});
  }catch(error){if(current())this.setData({message:error.message||"资料读取失败，请重试",error:true,groups:[],storeOptions:[]});}
  finally{if(current())this.setData({loading:false});}
 },
 rebuild(){
  if(!this.sameOwner())return;
  const {view}=this.data;let rows;
  if(view==="directory"){
   rows=this.data.directoryTab==="query"&&!this.data.searched?[]:this.data.accounts;
   if(this.data.directoryTab==="query")rows=rows.filter(a=>(!this.data.nameQuery||a.name.includes(this.data.nameQuery.trim()))&&(!this.data.phoneQuery||a.phone.includes(this.data.phoneQuery.trim())));
  }else if(view==="stores")rows=this.data.stores;
  else{const ids=new Set(this.data.profile?.storeIds||[]);rows=this.data.stores.filter(s=>ids.has(s.id));}
  const groups=["ACTIVE","ARCHIVED"].map(status=>({key:status,label:view==="directory"?(status==="ACTIVE"?"活跃品牌商":"封存品牌商"):(view==="assign"?"已分配":"")+(status==="ACTIVE"?"活跃门店":"封存门店"),...rowsView(rows.filter(r=>r.status===status),this._pages?.[status]||1)}));
  const ids=new Set(this.data.profile?.storeIds||[]),storeOptions=this.data.stores.filter(s=>(!s.owner||s.owner===this.data.staffId)&&!ids.has(s.id)).map(s=>({id:s.id,name:s.name}));
  this.setData({groups,storeOptions});
 },
 input(event){if(!this.sameOwner())return;const key=event.currentTarget.dataset.key;if(["name","contactName","phone","password","passwordAgain","nameQuery","phoneQuery"].includes(key))this.setData({[key]:event.detail.value});},
 directoryTab(event){this._pages={};this.setData({directoryTab:event.currentTarget.dataset.value,searched:false});this.rebuild();},
 search(){this._pages={};this.setData({searched:true});this.rebuild();},
 changePage(event){const key=event.currentTarget.dataset.key,group=this.data.groups.find(g=>g.key===key),next=Number(event.currentTarget.dataset.page);if(group&&Number.isInteger(next)&&next>=1&&next<=group.pages){this._pages[key]=next;this.rebuild();}},
 inputPage(event){const key=event.currentTarget.dataset.key;this.setData({groups:this.data.groups.map(g=>g.key===key?{...g,input:event.detail.value}:g)});},
 jump(event){const key=event.currentTarget.dataset.key,g=this.data.groups.find(g=>g.key===key);if(!g||!/^\d+$/.test(g.input)||Number(g.input)<1||Number(g.input)>g.pages){this.setData({message:"请输入有效页码",error:true});return;}this.changePage({currentTarget:{dataset:{key,page:Number(g.input)}}});},
 chooseStore(event){
  if(!this.canAssign())return;
  const option=this.data.storeOptions[Number(event.detail.value)-1];
  const candidate=this.data.stores.find(s=>s.id===option?.id)||null;
  this.setData({candidateId:candidate?.id||"",candidate,message:"",error:false});
 },
 canAssign(){
  const {session,view,profile,loading,saving,pending,revision}=this.data;
  return this.sameOwner()&&session.role==="hq"&&view==="assign"&&profile&&revision&&!loading&&!saving&&!pending;
 },
 confirmStore(){
  if(!this.canAssign())return;
  const {candidateId,staffId,storeOptions,revision,profile}=this.data;
  if(!candidateId||!storeOptions.some(s=>s.id===candidateId)||profile.storeIds.includes(candidateId))return;
  return this.submit("saveDistributorStores",{staffId,revision,storeIds:[...profile.storeIds,candidateId]});
 },
 async removeStore(event){
  if(!this.canAssign()||this._confirmingRemoval)return;
  if(this.data.candidateId){wx.showToast({title:"请先确认或清空待分配门店",icon:"none"});return;}
  const {staffId,profile,revision,stores}=this.data,id=event.currentTarget.dataset.id;
  const store=stores.find(s=>s.id===id);
  if(!store||!profile.storeIds.includes(id))return;
  this._confirmingRemoval=true;
  try{
   if(!await this.confirm(`确认从${profile.name}名下移除${store.name}？`))return;
   if(!this.canAssign()||this.data.revision!==revision||this.data.candidateId)return;
   return this.submit("saveDistributorStores",{staffId,revision,storeIds:profile.storeIds.filter(v=>v!==id)});
  }finally{this._confirmingRemoval=false;}
 },
 openAccount(event){if(!this.sameOwner())return;const id=event.currentTarget.dataset.id;if(this.data.session.role==="hq"&&id){this._refreshAfterEdit=true;wx.navigateTo({url:`/pages/distributors/index?view=detail&staffId=${encodeURIComponent(id)}`});}},
 openStore(event){if(!this.sameOwner())return;const id=event.currentTarget.dataset.id;if(this.data.stores.some(s=>s.id===id)){this._refreshAfterEdit=true;wx.navigateTo({url:`/pages/store-detail/index?storeRef=${encodeURIComponent(id)}`});}},
 navigate(event){
  if(!this.sameOwner())return;
  const view=event.currentTarget.dataset.view;
  if(!VIEWS.has(view)||this.data.session.role!=="hq")return;
  if (["edit","password","assign"].includes(view) && this.data.profile?.status !== "ACTIVE") return wx.showToast({title:"非活跃状态，无法修改",icon:"none"});
  if(view==="password"){
   const {profile,loading,saving,pending}=this.data;
   if(this.data.view!=="edit"||!profile||loading||saving||pending)return;
   if(["name","contactName","phone"].some(key=>this.data[key]!==profile[key])){
    this.setData({message:"请先保存已修改的资料，再修改密码",error:true});return;
   }
   this._refreshAfterEdit=true;
  }
  if((this.data.view==="detail"&&["edit","assign"].includes(view))||view==="create")this._refreshAfterEdit=true;
  wx.navigateTo({url:`/pages/distributors/index?view=${view}&staffId=${encodeURIComponent(this.data.staffId)}`});
 },
 overview(){if(!this.sameOwner())return;if(this.data.session.role==="hq"&&this.data.staffId)wx.navigateTo({url:`/pages/distributors/overview?distributorId=${encodeURIComponent(this.data.staffId)}`});},
 back(){wx.navigateBack();},togglePassword(){this.setData({showPassword:!this.data.showPassword});},
 confirm(content){return new Promise(resolve=>wx.showModal({title:"请确认",content,success:r=>resolve(r.confirm),fail:()=>resolve(false)}));},
 async save(){
  if(!this.sameOwner())return;
  if(this.data.loading||this.data.saving)return;
  if(this.data.pending){
   if(this.data.view==="create" && this.data.needsPassword && this.data.pending.owned){
    const error=passwordError(this.data.password);
    if(error)return this.setData({message:error,error:true});
    return this.recover(this.data.password);
   }
   return;
  }
  if(["edit","password"].includes(this.data.view) && this.data.profile?.status!=="ACTIVE"){
   this.setData({message:"非活跃状态，无法修改",error:true});return;
  }
  let action,fields={staffId:this.data.staffId,revision:this.data.revision};
  const {view}=this.data;
  if(view==="create"||view==="edit"){
   const name=this.data.name.trim(),contactName=this.data.contactName.trim(),phone=this.data.phone.trim();
   if(!name||name.length>64||!contactName||contactName.length>64||!/^1[3-9]\d{9}$/.test(phone)){this.setData({message:"请填写品牌商名称、负责人姓名和有效的11位手机号",error:true});return;}
   fields={...fields,name,contactName,phone};action=view==="create"?"createDistributorAccount":"saveDistributorProfile";
   if(view==="create"){const error=passwordError(this.data.password);if(error){this.setData({message:error,error:true});return;}fields.initialPassword=this.data.password;}
   else if(phone!==this.data.profile.phone){if(!await this.confirm("确认更换登录手机号？原账号身份和业务记录保留，换号成功后原手机号可再次使用。"))return;fields.confirmPhoneChange=true;}
  }else if(view==="password"){
   const error=passwordError(this.data.password);if(error||this.data.password!==this.data.passwordAgain){this.setData({message:error||"两次密码不一致",error:true});return;}
   if(!await this.confirm("确认修改品牌商登录密码？"))return;
   action="resetDistributorPassword";fields.newPassword=this.data.password;
  }else return;
  return this.submit(action,fields);
 },
 async status(){
  if(!this.sameOwner())return;
  if(this.data.saving||this.data.pending||!this.data.profile)return;
  const status=this.data.profile.status==="ACTIVE"?"ARCHIVED":"ACTIVE";
  if(!await this.confirm(status==="ARCHIVED"?"将同时封存该品牌商、名下全部门店及所有子账号，均无法登录。所属客户也将封存，手机号、余次和历史工单保留。确认封存？":"只激活品牌商，门店、子账号及客户仍保持封存。确认激活？"))return;
  return this.submit("setDistributorStatus",{staffId:this.data.staffId,revision:this.data.revision,status});
 },
 currentOperation(id){
  return this.sameOwner() && this.data.pending?.owned && this.data.pending.requestId===id &&
   this.data.session.role==="hq" && requireSession(["hq"])?.uid===this.data.session.uid;
 },
 async submit(action,fields){
  if(!this.sameOwner()||this.data.saving||this.data.pending||this.data.loading||this.data.session.role!=="hq"||
     requireSession(["hq"])?.uid!==this.data.session.uid)return;
  const clientRequestId=(action==="setDistributorStatus"&&fields.status==="ARCHIVED"?"archiveTree_":"dealer_")+Date.now().toString(36)+"_"+Math.random().toString(36).slice(2,12);
  this.setPending({requestId:clientRequestId,owned:true});this.setData({saving:true,message:"",error:false});
  try{
   const result=await callStaff(action,{...fields,clientRequestId});
   if(!this.currentOperation(clientRequestId))return;
   if(result?.completed===true||result?.failed===true||result?.needsPassword===true)await this.result(result);
   else await this.readResult(clientRequestId);
  }catch(error){
   if(this.currentOperation(clientRequestId))await this.readResult(clientRequestId,"",error);
  }finally{if(this.sameOwner())this.setData({saving:false,password:"",passwordAgain:""});}
 },
 async readResult(clientRequestId,initialPassword="",error){
  const current=()=>this.currentOperation(clientRequestId);
  if(!current())return;
  this.setData({message:"正在保存…",error:false});
  // Only a deliberate password entry can continue a prepared creation.
  let first=true,passwordPending=false;
  const result=await readSaveResult(async ()=>{
   const payload={clientRequestId};
   if(first&&initialPassword)payload.initialPassword=initialPassword;
   first=false;
   const reply=await callStaff("recoverDistributorOperation",payload);
   if(reply?.passwordPending)passwordPending=true;
   return reply;
  },current);
  if(!current())return;
  if(!result || (this.data.staffId && result.staffId && String(result.staffId)!==this.data.staffId)){
   this.setData({message:passwordPending?"暂时无法确认密码是否修改，请尝试登录":"暂时无法完成，请稍后再试",error:true});return;
  }
  await this.result(result);
  if((result.failed||result.notFound)&&error?.code&&!error.submissionUncertain&&!/核对/.test(error.message)){
   this.setData({message:error.message,error:true});
  }
 },
 async recover(initialPassword=""){
  if(this.data.saving||!this.data.pending?.owned||!this.data.pending.requestId)return;
  this.setData({saving:true,message:"",error:false});
  try{await this.readResult(this.data.pending.requestId,initialPassword);}
  finally{if(this.sameOwner())this.setData({saving:false,password:"",passwordAgain:""});}
 },
 async result(result){
  if(!this.sameOwner())return;
  if(result.completed){
   if((this.data.view==="create"&&!result.staffId) ||
      (this.data.view!=="create" && (!result.profile || !result.revision ||
       (result.profile.staffId && String(result.profile.staffId)!==this.data.staffId)))) {
    this.setData({message:"资料暂时无法读取，再次进入时会自动更新",error:true});return;
   }
   if(this.data.view==="assign"){
    if(!Array.isArray(result.profile?.storeIds)||!result.revision){
     this.setData({message:"门店名单暂时无法读取，再次进入时会自动更新",error:true});return;
    }
    this._pages={};this.setData({chooserVisible:false});
    wx.nextTick(()=>{if(this.sameOwner())this.setData({chooserVisible:true});});
   }
   this.setPending(null);if(result.profile)this.setData({profile:result.profile,revision:result.revision,staffId:result.staffId||this.data.staffId,candidateId:"",candidate:null});
   if(this.data.view==="create"){wx.redirectTo({url:`/pages/distributors/index?view=detail&staffId=${encodeURIComponent(result.staffId)}`});return;}
   if(this.data.view==="edit")this.setData({name:result.profile.name,contactName:result.profile.contactName,phone:result.profile.phone});
   this.rebuild();this.setData({message:"已保存",error:false});
  }else if(result.failed||result.notFound){this.setPending(null);this.setData({message:result.failed?"保存失败，资料未更新":"暂未查到本次保存记录，请返回查看",error:true});}
  else this.setData({needsPassword:!!result.needsPassword,message:result.needsPassword?"请重新填写初始密码，继续创建账号":"暂时无法完成，请稍后再试",error:true});
 }
});
