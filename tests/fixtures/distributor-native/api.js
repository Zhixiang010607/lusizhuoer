function customer(){return{customerCode:'QA-CUSTOMER',customerName:'示例客户',storeName:'示例门店',storeId:'7',birthDate:'2000-01-01',createdAt:'2026-12-12T00:00:00Z',customerStatus:'ACTIVE',hasProfilePhoto:getApp().globalData.qaHasPhoto,totalRechargeCount:20,totalVerificationCount:2,totalRefundCount:0,totalExperienceCount:1};}
async function callFace(action,data={}){if(!getApp().globalData.customerPhotoQA)throw Error('QA only');getApp().globalData.qaCalls.push(action);
 if(action==='queryStoreCustomers')return{customers:Array.from({length:20},(_,i)=>({...customer(),customerCode:'QA-'+i,customerName:data.name?data.name+'女士':'示例客户'+i,customerStatus:i===2?'ARCHIVED':'ACTIVE'})),summary:{total:20,selectedTotal:20},hasMore:!data.cursorId,nextCursor:{createdAt:'2026-01-01T00:00:00Z',id:'1'}};
 if(action==='queryStoreBusinessRecords')return{records:[],products:[],summary:{total:0},total:0,totalPages:1};
 if(action==='getActiveStoreCustomerDetail')return{customer:{...customer(),customerCode:data.customerCode},photoUrl:''};
 if(action==='getTeacherBusinessContext')return{stores:[{storeId:'7',storeName:'示例门店'}],teacher:{teacherId:'8',teacherName:'示例老师'}};
 if(action==='getCustomerProfile')return{customer:customer(),permissions:{canUpdatePhoto:true,canEditNotes:true,canSendMessages:true},balances:[],retailProductSummary:[],history:Object.fromEntries(['recharges','refunds','verifications','experiences','productPurchases'].map(k=>[k,{pageSize:10,total:0,pageNumber:1,totalPages:1}]))};
 if((action==='getCustomerMessages'||action==='listCustomerMessages'))return{messages:[],total:0,hasMore:false};
 if(action==='getCustomerFaceProfile')return{customerCode:'QA-CUSTOMER',customerName:'示例客户',hasProfilePhoto:getApp().globalData.qaHasPhoto,faceVersion:'a'.repeat(64),requestCompleted:false};
 if(action==='getCustomerPhotoUrl')return{photoUrl:'https://example.invalid/qa.jpg'};
 if(action==='getTeacherExperienceEntitlements')return{teacher:{teacherId:'8',teacherName:'示例老师'},products:[{productId:'10',productName:'露思康辰-一卡通',availableCount:20}]};
 if(action==='listActiveTeachers')return{teachers:[{teacherId:'8',teacherName:'示例老师'}]};
 if(action==='listActiveProducts')return{products:[{productId:'10',productName:'露思康辰-一卡通'}]};
 if(action==='listActiveStoreCustomers')return{customers:Array.from({length:20},(_,i)=>({...customer(),customerCode:'QA-'+i,customerName:data.customerName?data.customerName+'女士':'示例客户'+i})),hasMore:!data.cursor,nextCursor:{customerName:'示例客户19',birthDate:'2000-01-01',customerCode:'QA-19'}};
 if(action==='getCustomerProductBalances')return{balances:[{productId:'10',productName:'露思康辰-一卡通',remainingCount:20}]};
 throw Error('QA blocked production action: '+action);}
module.exports={callFace,callPhoto:async()=>{throw Error('QA blocked')},callRating:async()=>{throw Error('QA blocked')},callStaff:async(action)=>{if(action==='listStores')return{stores:Array.from({length:60},(_,i)=>({id:String(i+7),store_name:i===0?'示例门店':'分店'+i}))};if(action==='listRetailProductPurchaseReviews'||action==='queryStoreRetailProductRecords')return{orders:[],products:[],total:0,totalPages:1};throw Error('QA blocked '+action)}};

module.exports.callTeacherCreate=async()=>{throw Error('QA blocked teacher creation')};

const stores=Array.from({length:27},(_,i)=>({id:String(i+1),store_name:i===0?'很长的门店名称用于确认手机表格完整横向滚动而不是剪裁':`示例门店${i+1}`,store_status:i<22?'ACTIVE':'ARCHIVED',contact_name:'门店负责人'+(i+1),contact_phone:'1390000'+String(i+1).padStart(4,'0'),province:'广东省',city:'广州市',district:'天河区',address_detail:'示例完整地址',distributor_id:i===26?'6':'5'}));
const profile={staffId:'5',authUid:'synthetic-dealer',name:'示例品牌经销商',contactName:'经销商负责人',phone:'13900009001',status:'ACTIVE',storeIds:stores.filter(s=>s.distributor_id==='5').map(s=>s.id)};
const oldStaff=module.exports.callStaff;
module.exports.callStaff=async(action,data={})=>{
 const app=getApp().globalData;app.qaCalls.push(action);if(app.qaFail)throw Error('测试读取失败，请重读');
 if(action==='getHqDashboard')return module.exports.callDistributor(action,data);
 if(action==='listDistributors')return{rows:app.qaEmpty?[]:Array.from({length:25},(_,i)=>({id:String(i+5),name:'示例经销商'+(i+1),contactName:'负责人'+(i+1),phone:'1390000'+String(i+1).padStart(4,'0'),status:i<22?'ACTIVE':'ARCHIVED',storeCount:26}))};
 if(action==='getDistributorAccount')return{profile,revision:'a'.repeat(32),pending:app.qaPending?{requestId:'synthetic-operation',owned:true}:null};
 if(action==='listDistributorStoreCandidates')return{rows:app.qaEmpty?[]:stores};
 if(action==='listStores')return{stores:app.qaEmpty?[]:stores.filter(s=>s.distributor_id==='5')};
 return oldStaff(action,data);
};
module.exports.callDistributor=async(action,data={})=>{
 if(getApp().globalData.qaFail)throw Error('测试读取失败，请重读');getApp().globalData.qaCalls.push(action+':'+data.distributorId);
 if(action==='getHqDashboard'){
  const range={startDate:'2026-12-01',endDate:'2026-12-12',days:12,timeZone:'Asia/Shanghai'},totals={recharge:20,verification:8,experience:4,refund:5,stores:26,teachers:2};
  if(data.mode==='products')return{products:[{id:'1',product_code:'QA-P-1',product_name:'魔法柔肤',product_status:'ACTIVE'}]};
  if(data.mode==='product-summary')return{range,productSummary:{pageNumber:1,pageSize:data.pageSize||100,totalPages:1,total:1,rows:[{entityId:'1',entityName:'魔法柔肤',recharge:20,verification:8,experience:4,refund:5}]}};
  if(data.mode==='ranking')return{range,ranking:{dimension:data.dimension||'store',rankingMetric:data.rankingMetric||'recharge',productId:data.productId||'',productIds:data.productIds||[],pageNumber:1,pageSize:10,totalPages:2,total:11,rows:stores.slice(0,10).map((s,i)=>({entityId:s.id,entityName:s.store_name,rank:i+1,recharge:20,verification:8,experience:4,refund:5}))}};
  return{range,totals,charts:{store:[],teacher:[],project:[]}};
 }
 if(action==='queryStoreBusinessRecords')return{records:[],total:0,totalPages:1,summary:{total:0}};
 throw Error('QA blocked: '+action);
};
