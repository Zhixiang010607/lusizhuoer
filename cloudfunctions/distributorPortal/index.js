"use strict";
const cloudbase=require("@cloudbase/node-sdk");
const CloudBaseManager=require("@cloudbase/manager-node");
const {createReadModel}=require("./read-model");
const parseSqlRows=createReadModel({}).parseSqlRows;
const FUNCTION_VERSION="v4";
const ACTIONS=new Set(["listStores","getStoreSubaccountRoster","listProducts","listRetailProducts","getHqDashboard","queryStoreCustomers","queryStoreBusinessRecords","getStoreDashboard","getStoreBusinessAnalytics","queryInactiveVerificationCustomers","queryLowBalanceCustomers","getCustomerProfile","listCustomerMessages","getCustomerPhotoUrl","listReviewOrders","listRetailProductPurchaseReviews","queryStoreRetailProductRecords","getVerificationMachineInfo","getVerificationPhotos","getVerificationPhotoOriginalUrl","getVerificationPhotoThumbnailData","getVerificationPhotoExportData","getRatingAnalysisOptions","queryRatingAnalysis","getForStaff","getProductReceiptTemplate","getProductReceiptLogoData"]);
function fail(message,code="BAD_REQUEST"){throw Object.assign(new Error(message),{code,publicBusinessError:true});}
const sqlText=v=>`'${String(v??"").replace(/'/g,"''")}'`;
const bool=v=>[true,"true","t",1,"1"].includes(v);
const json=v=>v&&typeof v==="object"?v:JSON.parse(v||"null");
let cloudApp,managerClient;
function app(){return cloudApp||(cloudApp=cloudbase.init({}));}
function envId(){const id=String(process.env.CLOUDBASE_ENV_ID||process.env.TCB_ENV||"").trim();if(!id)fail("经销商服务环境未配置","CONFIGURATION_ERROR");return id;}
function manager(){return managerClient||(managerClient=CloudBaseManager.init({envId:envId()}));}
function sqlTokens(sql){return String(sql).replace(/'(?:''|[^'])*'/g,"''").replace(/--[^\n]*/g,"").replace(/\/\*[\s\S]*?\*\//g,"");}
async function executeSql(sql){
 const tokens=sqlTokens(sql);
 if(!/^\s*(?:SELECT|WITH)\b/i.test(tokens)||/\b(?:INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE|TRUNCATE|COPY|CALL|DO|SET|RESET|LOCK)\b/i.test(tokens))fail("经销商服务只允许读取","READ_ONLY_VIOLATION");
 for(const match of tokens.matchAll(/\bpublic\.([a-z_][a-z0-9_]*)\s*\(/gi))if(!["distributor_can_read_store_v109","distributor_log_photo_read_v109"].includes(match[1]))fail("不允许调用业务写入函数","READ_ONLY_VIOLATION");
 const result=await manager().database.executePGSql({Sql:sql}),cols=result?.Columns||[];
 return parseSqlRows(result);
}
async function currentCaller(event={}){
 const {uid}=app().auth().getUserInfo();if(!uid)fail("请先登录","UNAUTHENTICATED");
 const rows=await executeSql(`SELECT a.id,a.staff_name,a.role_code,a.account_status FROM public.staff_accounts a
  WHERE a.auth_uid=${sqlText(uid)} AND a.role_code IN ('hq','distributor') AND a.account_status='ACTIVE'
  AND NOT EXISTS(SELECT 1 FROM public.distributor_operations o WHERE o.target_staff_id=a.id AND o.kind='STATUS' AND o.fields->>'status'='ARCHIVED' AND o.state IN ('PREPARED','APPLYING'))`);
 if(rows.length!==1)fail("当前没有有效的经销商查看权限","FORBIDDEN");
 const actor=rows[0],target=String(event.distributorId||"").trim();
 if(actor.role_code==='hq'&&!/^[1-9]\d{0,17}$/.test(target))fail("请选择要查看的经销商","BAD_REQUEST");
 if(actor.role_code==='distributor'&&target&&target!==String(actor.id))fail("只能查看本人名下门店","FORBIDDEN");
 const distributorId=actor.role_code==='hq'?target:String(actor.id);
 const profiles=await executeSql(`SELECT a.id FROM public.staff_accounts a JOIN public.distributor_profiles p ON p.staff_account_id=a.id WHERE a.id=${distributorId} AND a.role_code='distributor'`);
 if(profiles.length!==1)fail("经销商账号尚未确认","FORBIDDEN");
 return{uid:String(uid),staffId:String(actor.id),staffName:actor.staff_name,actorRole:actor.role_code,distributorId,role:"distributor",storeId:null,teacherId:""};
}
function storePredicate(uid,column){if(!/^[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?$/i.test(column))throw new Error("Invalid internal store column");return`public.distributor_can_read_store_v109(${sqlText(uid)},${column}::bigint)`;}
function callerScope(caller,column){
 storePredicate(caller.uid,column); // Validate the internal column before composing SQL.
 if(caller.actorRole==='hq')return`EXISTS(SELECT 1 FROM public.distributor_store_assignments assigned WHERE assigned.distributor_id=${caller.distributorId} AND assigned.store_id=${column}::bigint)`;
 // Resolve live membership per assigned store, rather than once per business row.
 return `${column}::bigint IN (SELECT assigned.store_id FROM public.distributor_store_assignments assigned WHERE assigned.distributor_id=${caller.distributorId} AND ${storePredicate(caller.uid,'assigned.store_id')})`;
}
async function membershipRevision(caller){const r=await executeSql(`SELECT md5(COALESCE(string_agg(store_id::text,',' ORDER BY store_id),'')||':'||(SELECT count(*)::text FROM public.distributor_operations WHERE target_staff_id=${caller.distributorId} AND kind='ASSIGN' AND state='COMPLETED')) AS revision FROM public.distributor_store_assignments WHERE distributor_id=${caller.distributorId}`);if(!r[0]?.revision)fail("门店范围未确认","FORBIDDEN");return r[0].revision;}
async function stores(scope){return executeSql(`SELECT s.id,s.store_code,s.store_name,s.store_status,s.province,s.city,s.district,s.address_detail,
 COALESCE(contact.contact_name,a.staff_name) AS contact_name,COALESCE(contact.contact_phone,a.phone) AS contact_phone
 FROM public.stores s LEFT JOIN public.staff_accounts a ON a.id=s.store_account_id
 LEFT JOIN LATERAL(SELECT contact_name,contact_phone FROM public.store_contacts WHERE store_id=s.id AND contact_status='ACTIVE' ORDER BY is_primary DESC,id LIMIT 1) contact ON TRUE
 WHERE ${scope('s.id')} ORDER BY s.store_name,s.id`);}
// One snapshot for both lists. Resolve the current store assignment inside the read.
async function storeSubaccountRoster(event,scope){
 const storeId=String(event.storeId||"").trim();
 const activePage=Number(event.activePage??1),archivedPage=Number(event.archivedPage??1);
 if(!/^[1-9]\d{0,17}$/.test(storeId)||![activePage,archivedPage].every(p=>Number.isSafeInteger(p)&&p>=1))fail("请选择门店和有效页码");
 const rows=await executeSql(`WITH owned AS (
    SELECT s.id FROM public.stores s WHERE s.id=${storeId} AND ${scope('s.id')}
   ), members AS (
    SELECT a.account_status AS status, a.staff_name AS name, right(a.phone::text,4) AS suffix,
           row_number() OVER (PARTITION BY a.account_status ORDER BY a.id) AS pos
    FROM owned JOIN public.store_subaccounts b ON b.store_id=owned.id
    JOIN public.staff_accounts a ON a.id=b.staff_account_id AND a.role_code='store'
   ), pages AS (
    SELECT g.status, count(m.pos) AS total, least(g.requested,greatest(1,(count(m.pos)+9)/10)) AS page
    FROM owned CROSS JOIN (VALUES ('ACTIVE',${activePage}::bigint),('ARCHIVED',${archivedPage}::bigint)) g(status,requested)
    LEFT JOIN members m ON m.status=g.status GROUP BY g.status,g.requested
   )
   SELECT p.status,p.total,p.page,m.name,m.suffix,m.pos FROM pages p LEFT JOIN members m
     ON m.status=p.status AND m.pos BETWEEN (p.page-1)*10+1 AND p.page*10 ORDER BY p.status,m.pos`);
 if(!rows.length)fail("当前无权查看该门店子账号","FORBIDDEN");
 const groups=["ACTIVE","ARCHIVED"].map(status=>{
  const group=rows.filter(row=>row.status===status);
  if(!group.length)fail("子账号名单读取不完整","READ_FAILED");
  const total=Number(group[0].total),page=Number(group[0].page);
  return{status,total,page,totalPages:Math.max(1,Math.ceil(total/10)),
   rows:group.filter(row=>Number(row.pos)>0).map(row=>({
    id:status+"-"+row.pos,name:row.name,phone:/^\d{4}$/.test(row.suffix)?"尾号 "+row.suffix:"—",status
   }))};
 });
 return{storeId,groups,readOnly:true};
}
async function dashboard(model,event,scope){
 if(event.mode==="products")return{products:await executeSql("SELECT id,product_code,product_name,product_status FROM public.products ORDER BY product_name,id")};
 const requested=model.dashboardDateRange(event),mode=model.dashboardReadMode(event),dates=model.hqDashboardDateSql(requested),cte=model.hqBusinessEventsCte(dates.startDateSql,dates.endDateSql);
 const rangeRows=await executeSql(`${cte} SELECT start_date::text,end_date::text,(end_date-start_date+1)::integer AS days FROM bounds`);
 const range={startDate:rangeRows[0]?.start_date,endDate:rangeRows[0]?.end_date,days:Number(rangeRows[0]?.days||1),timeZone:"Asia/Shanghai"};
 if(!range.startDate||!range.endDate)fail("汇总日期范围未确认","READ_INCOMPLETE");
 if(mode==="overview"){
  const r=await executeSql(`${cte} SELECT COALESCE(SUM(recharge_count),0)::bigint AS recharge,COALESCE(SUM(verification_count),0)::bigint AS verification,
   COALESCE(SUM(experience_count),0)::bigint AS experience,COALESCE(SUM(refund_count),0)::bigint AS refund,
   (SELECT count(*) FROM public.stores s WHERE ${scope('s.id')} AND s.store_status='ACTIVE') AS stores,count(DISTINCT teacher_id) AS teachers FROM business_events`);
  if(r.length!==1)fail("业务汇总未完整返回","READ_INCOMPLETE");return{mode,range,totals:Object.fromEntries(["recharge","verification","experience","refund","stores","teachers"].map(k=>[k,Number(r[0][k]||0)])),charts:{store:[],teacher:[],project:[]}};
 }
 const summary=mode==="product-summary",request=summary?model.dashboardProductSummaryRequest(event):model.hqDashboardRankingRequest(event);
 const source=model.hqBusinessEventsCte(dates.startDateSql,dates.endDateSql,summary?null:request.productId,summary?[]:request.productIds||[]);
 const projection=summary?`SELECT p.id AS entity_id,p.product_code AS entity_code,p.product_name AS entity_name,
  COALESCE(SUM(e.recharge_count),0)::bigint AS recharge_count,COALESCE(SUM(e.verification_count),0)::bigint AS verification_count,
  COALESCE(SUM(e.experience_count),0)::bigint AS experience_count,COALESCE(SUM(e.refund_count),0)::bigint AS refund_count
  FROM public.products p LEFT JOIN business_events e ON e.product_id=p.id WHERE EXISTS(SELECT 1 FROM public.stores scoped_store WHERE ${scope('scoped_store.id')}) GROUP BY p.id,p.product_code,p.product_name`:model.hqDashboardRankingProjection(request.dimension);
 const column=summary?"entity_name":model.hqDashboardRankingMetricColumn(request.rankingMetric),order=summary?"entity_name,entity_id":`${column} DESC,entity_name,entity_id`;
 const r=await executeSql(`${source},ranked AS(${projection}),totals AS(SELECT COUNT(*)::bigint AS total,COALESCE(SUM(recharge_count+verification_count+experience_count+refund_count),0)::bigint AS business_total,
 ${summary?"0::bigint":`COALESCE(SUM(${column}),0)::bigint`} AS ranking_total FROM ranked),page_bounds AS(SELECT *,GREATEST(1,CEIL(total::numeric/${request.pageSize}))::bigint AS pages,
 LEAST(${request.pageNumber},GREATEST(1,CEIL(total::numeric/${request.pageSize})))::bigint AS page FROM totals),page_rows AS(SELECT *,ROW_NUMBER() OVER(ORDER BY ${order}) AS row_order FROM ranked ORDER BY ${order}
 LIMIT ${request.pageSize} OFFSET(SELECT(page-1)*${request.pageSize} FROM page_bounds))
 SELECT jsonb_build_object('total',total,'pageNumber',page,'totalPages',pages,'businessTotal',business_total,'rankingTotal',ranking_total,
 'rows',COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.row_order) FROM page_rows r),'[]'::jsonb)) AS payload FROM page_bounds`);
 const payload=json(r[0]?.payload);if(!Array.isArray(payload?.rows))fail("排名结果未完整返回","READ_INCOMPLETE");
 return{mode,range,[summary?"productSummary":"ranking"]:{...payload,pageSize:request.pageSize,...(summary?{}:{dimension:request.dimension,rankingMetric:request.rankingMetric,productId:String(request.productId||""),productIds:request.productIds||[]}),rows:payload.rows.map(model.hqDashboardRow)}};
}
async function exactVerification(model,event,scope){
 const id=model.positiveDatabaseId(event.recordId||event.verificationId,"核销工单");
 const rows=await executeSql(`SELECT v.*,c.customer_code,c.customer_name,s.store_name,p.product_name,face_teacher.teacher_code AS face_subject_teacher_code,face_teacher.teacher_name AS face_subject_teacher_name FROM public.verification_records v JOIN public.customers c ON c.id=v.customer_id JOIN public.stores s ON s.id=v.store_id JOIN public.products p ON p.id=v.product_id LEFT JOIN public.teachers face_teacher ON face_teacher.id=v.face_subject_teacher_id WHERE v.id=${id} AND ${scope('v.store_id')}`);
 const row=rows[0];if(!row||event.recordCode&&row.verification_code!==event.recordCode)fail("未找到名下门店的这笔工单","FORBIDDEN");return{...row,id:String(id)};
}
function photoReference(value){const s=String(value||"");if(!s.startsWith("pg://"))fail("照片引用无效","PHOTO_REFERENCE_INVALID");const i=s.indexOf("/",5);if(i<6||i===s.length-1)fail("照片引用无效","PHOTO_REFERENCE_INVALID");return{bucketId:s.slice(5,i),objectName:s.slice(i+1)};}
function signedObjectUrl(value,reference,environment,depth=0){
 if(!value||depth>5)return"";
 if(typeof value==="string"){
  const origin=`https://${environment}.api.tcloudbasegateway.com`,candidate=value.startsWith("/v1/storages/object/sign/")?origin+value:value;
  try{const url=new URL(candidate);if(url.origin!==origin||url.username||url.password||url.hash||decodeURIComponent(url.pathname)!==`/v1/storages/object/sign/${reference.bucketId}/${reference.objectName}`||!url.searchParams.get("token"))return"";return candidate;}catch{return"";}
 }
 if(typeof value==="object")for(const child of Object.values(value)){const result=signedObjectUrl(child,reference,environment,depth+1);if(result)return result;}
 return"";
}
async function signPhoto(referenceValue,customer=false,product=false){
 const reference=photoReference(referenceValue),customerBucket=String(process.env.CUSTOMER_PHOTO_BUCKET_ID||"customer-photos"),verificationBucket=String(process.env.VERIFICATION_PHOTO_BUCKET_ID||"verification-photos");
 if(product?reference.bucketId!==String(process.env.PRODUCT_TEMPLATE_BUCKET_ID||"product-templates"):customer?reference.bucketId!==customerBucket:![customerBucket,verificationBucket].includes(reference.bucketId))fail("照片不属于授权私有桶","PHOTO_BUCKET_MISMATCH");
 const key=String(process.env.CLOUDBASE_APIKEY||process.env.CLOUDBASE_SERVICE_ROLE_KEY||"");if(!key)fail("私有照片读取尚未配置","PHOTO_UNAVAILABLE");
 const args={...reference,envId:envId(),accessToken:key,expiresIn:120};let url="";
 try{url=signedObjectUrl(await manager().storage.signObject(args),reference,args.envId);}catch{}
 if(!url&&typeof manager().storage.signObjects==="function")url=signedObjectUrl(await manager().storage.signObjects({...args,paths:[reference.objectName]}),reference,args.envId);
 if(!url)fail("照片暂时读取失败，请重新读取","PHOTO_UNAVAILABLE");return{url,expiresIn:120};
}
async function downloadPrivate(url,maximumBytes,range=null){
 return new Promise((resolve,reject)=>{
  const request=require("node:https").get(url,{headers:range?{Range:`bytes=${range.start}-${range.end}`}:{},timeout:12000},response=>{
   const expectedRange=range?`bytes ${range.start}-${range.end}/${range.total}`:"";
   if(response.statusCode!==(range?206:200)||range&&response.headers['content-range']!==expectedRange){response.resume();return reject(Object.assign(new Error("私有文件读取失败，请重试"),{code:"PRIVATE_READ_FAILED"}));}
   const chunks=[];let bytes=0;response.on('data',chunk=>{bytes+=chunk.length;if(bytes>maximumBytes)response.destroy(Object.assign(new Error("文件超过安全读取大小"),{code:"PRIVATE_READ_TOO_LARGE"}));else chunks.push(chunk);});
   response.on('error',reject);response.on('end',()=>resolve(Buffer.concat(chunks)));
  });request.on('timeout',()=>request.destroy(Object.assign(new Error("文件读取超时，请重试"),{code:"PRIVATE_READ_TIMEOUT"})));request.on('error',reject);
 });
}
async function photoRead(action,event,model,scope,caller){
 if(action==="getCustomerPhotoUrl"){
  const code=String(event.customerCode||"");if(!code||code.length>96)fail("请选择客户");
  const r=await executeSql(`SELECT customer_code,customer_name,profile_photo_file_id FROM public.customers c WHERE c.customer_code=${sqlText(code)} AND ${scope('c.created_store_id')}`);
  if(r.length!==1)fail("无权读取客户照片","FORBIDDEN");if(!r[0].profile_photo_file_id)fail("该客户尚未补录照片","CUSTOMER_PHOTO_MISSING");
  const signed=await signPhoto(r[0].profile_photo_file_id,true);return{customerCode:code,customerName:r[0].customer_name,photoUrl:signed.url,expiresIn:signed.expiresIn};
 }
 const record=await exactVerification(model,event,scope);
 if(action==="getVerificationMachineInfo"){
  if(!event.recordCode||String(event.recordCode).trim().toUpperCase()!==record.verification_code)fail("工单编号与机器查询不一致","VERIFICATION_RECORD_MISMATCH");
  if(record.verification_type==="EXPERIENCE" && String(record.idempotency_key||"").startsWith("dx:")){
   return {recordId:String(record.id),recordCode:record.verification_code,machineNumber:"",experienceMode:"DIRECT"};
  }
  const r=["NORMAL","EXPERIENCE"].includes(record.verification_type)?await executeSql(`SELECT device_id FROM public.verification_ble_authorizations WHERE verification_id=${record.id}::bigint AND authorization_status='FINALIZED' LIMIT 1`):[];
  return{recordId:String(record.id),recordCode:record.verification_code,machineNumber:String(r[0]?.device_id||"").trim()};
 }
 const photos=await executeSql(`SELECT photo_slot,photo_kind,face_subject_type,face_subject_teacher_id,thumbnail_object_ref,original_object_ref,original_bytes,thumbnail_bytes,image_width,image_height,created_at,updated_at FROM public.verification_photos WHERE verification_id=${record.id}::bigint ORDER BY photo_slot`);
 if(["getVerificationPhotoOriginalUrl","getVerificationPhotoThumbnailData","getVerificationPhotoExportData"].includes(action)){
  const slot=Number(event.slot),photo=photos.find(p=>Number(p.photo_slot)===slot);if(!Number.isInteger(slot)||slot<0||slot>4||!photo)fail("未找到该照片位","PHOTO_NOT_FOUND");
  await executeSql(`SELECT public.distributor_log_photo_read_v109(${sqlText(caller.uid)},${record.id}::bigint,${slot}::smallint)`);
  const thumbnail=action==="getVerificationPhotoThumbnailData",reference=thumbnail?photo.thumbnail_object_ref:photo.original_object_ref;
  const signed=await signPhoto(reference,photo.photo_kind==="PROFILE");
  if(action!=="getVerificationPhotoOriginalUrl"){
   const expected=Number(thumbnail?photo.thumbnail_bytes:photo.original_bytes),buffer=await downloadPrivate(signed.url,3*1024*1024);
   const jpeg=buffer[0]===255&&buffer[1]===216,png=buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
   if(expected>0&&buffer.length!==expected||!jpeg&&!png)fail("照片数据未完整返回，请重试","PHOTO_EXPORT_INVALID");
   return{slot,imageBase64:`data:image/${png?'png':'jpeg'};base64,${buffer.toString('base64')}`,bytes:buffer.length,width:Number(photo.image_width||0),height:Number(photo.image_height||0)};
  }
  return{recordId:String(record.id),recordCode:record.verification_code,slot,url:signed.url,originalUrl:signed.url,expiresIn:signed.expiresIn,originalBytes:Number(photo.original_bytes||0),width:Number(photo.image_width||0),height:Number(photo.image_height||0)};
 }
 const result=[];
 for(const photo of photos){let signed=null;try{signed=await signPhoto(photo.thumbnail_object_ref,photo.photo_kind==="PROFILE");}catch{}
  result.push({slot:Number(photo.photo_slot),kind:photo.photo_kind,faceSubjectType:String(photo.face_subject_type||record.face_subject_type||"CUSTOMER"),faceSubjectTeacherId:photo.face_subject_teacher_id?String(photo.face_subject_teacher_id):"",thumbnailUrl:signed?.url||"",thumbnailUrlExpiresIn:signed?.expiresIn||0,thumbnailError:signed?"":"PHOTO_UNAVAILABLE",originalUrl:"",originalUrlExpiresIn:0,originalBytes:Number(photo.original_bytes||0),thumbnailBytes:Number(photo.thumbnail_bytes||0),width:Number(photo.image_width||0),height:Number(photo.image_height||0),uploadedAt:photo.updated_at||photo.created_at});}
 return{recordId:String(record.id),recordCode:record.verification_code,submittedAt:record.submitted_at,isSubmitter:false,canEdit:false,faceSubjectType:String(record.face_subject_type||"CUSTOMER"),faceSubjectTeacherId:record.face_subject_teacher_id?String(record.face_subject_teacher_id):"",faceSubject:record.face_subject_type==='TEACHER'?{type:'TEACHER',teacherId:String(record.face_subject_teacher_id||''),teacherCode:String(record.face_subject_teacher_code||''),teacherName:String(record.face_subject_teacher_name||'')}:{type:'CUSTOMER',customerId:String(record.customer_id),customerCode:record.customer_code,customerName:record.customer_name},maxPhotos:5,expiresIn:120,photos:result};
}
async function productTemplateRead(action,event,model){
 const ref=String(event.productRef||event.productId||'').trim();if(!ref||ref.length>96)fail('请选择项目');
 const condition=/^[1-9]\d{0,17}$/.test(ref)?`p.id=${ref}`:`p.product_code=${sqlText(ref)}`;
 const rows=await executeSql(`SELECT p.*,a.staff_name AS receipt_template_updated_by_name FROM public.products p LEFT JOIN public.staff_accounts a ON a.id=p.receipt_template_updated_by WHERE ${condition} LIMIT 1`);
 const row=rows[0];if(!row)fail('未找到该项目','NOT_FOUND');
 const reference=String(row.receipt_logo_file_id||''),bytes=Number(row.receipt_logo_bytes||0),mimeType=String(row.receipt_logo_mime_type||'');
 if(action==='getProductReceiptTemplate'){
  let signed=null;if(reference)try{signed=await signPhoto(reference,false,true);}catch{}
  return{template:{id:String(row.id),productCode:row.product_code,productName:row.product_name,productType:row.product_type,description:row.description,productStatus:row.product_status,
   logo:reference?{reference,url:signed?.url||'',expiresIn:signed?.expiresIn||0,mimeType,bytes,width:Number(row.receipt_logo_width||0),height:Number(row.receipt_logo_height||0),originalName:row.receipt_logo_original_name}:null,
   verificationInstructions:row.verification_receipt_instructions||'',rechargeInstructions:row.recharge_receipt_instructions||'',updatedAt:row.receipt_template_updated_at,updatedByName:row.receipt_template_updated_by_name}};
 }
 if(!reference||!['image/png','image/jpeg','image/webp'].includes(mimeType)||!Number.isSafeInteger(bytes)||bytes<8||bytes>8*1024*1024)fail('项目LOGO记录无效','PRODUCT_LOGO_INVALID');
 if(event.expectedReference&&event.expectedReference!==reference)fail('项目LOGO已更新，请重新读取','PRODUCT_LOGO_CHANGED');
 const chunkSize=1536*1024,hasChunk=event.chunkOffset!==undefined||event.chunkLength!==undefined;
 if(bytes>3*1024*1024&&!hasChunk)return{logo:{reference,mimeType,bytes,chunked:true,chunkSize}};
 let range=null;
 if(hasChunk){const offset=Number(event.chunkOffset),length=Number(event.chunkLength);if(event.expectedReference!==reference||!Number.isSafeInteger(offset)||offset<0||offset>=bytes||offset%chunkSize||length!==Math.min(chunkSize,bytes-offset))fail('项目LOGO分块范围无效','PRODUCT_LOGO_RANGE_INVALID');range={start:offset,end:offset+length-1,total:bytes};}
 const signed=await signPhoto(reference,false,true),buffer=await downloadPrivate(signed.url,range?range.end-range.start+1:3*1024*1024,range);
 if(buffer.length!==(range?range.end-range.start+1:bytes))fail('项目LOGO未完整读取','PRODUCT_LOGO_SIZE_MISMATCH');
 return{logo:{reference,mimeType,bytes,base64:buffer.toString('base64'),...(range?{chunked:true,chunkSize,chunkOffset:range.start,chunkBytes:buffer.length}:{})}};
}
async function route(action,event,caller,model,scope){
 const direct=["queryStoreCustomers","queryStoreBusinessRecords","getStoreDashboard","getStoreBusinessAnalytics","queryInactiveVerificationCustomers","queryLowBalanceCustomers","getCustomerProfile","listCustomerMessages"];
 if(direct.includes(action))return model[action](event);
 if(action==="getStoreSubaccountRoster")return storeSubaccountRoster(event,scope);
 if(action==="listStores")return{stores:await stores(scope)};
 if(action==="listProducts"||action==="listRetailProducts")return{products:await executeSql(`SELECT id,${action==="listProducts"?"product_code,product_name,product_status,product_type":"product_code,product_name,product_status"} FROM public.${action==="listProducts"?"products":"retail_products"} ORDER BY product_name,id`)};
 if(action==="getHqDashboard")return dashboard(model,event,scope);
 if(action==="listReviewOrders"){const result=await model.listReviewOrders({uid:caller.uid,profile:caller},event);return Array.isArray(result)?{orders:result}:result;}
 if(["listRetailProductPurchaseReviews","queryStoreRetailProductRecords"].includes(action))return model.listRetailProductPurchaseReviews({uid:caller.uid,profile:caller},event);
 if(["getVerificationPhotos","getVerificationPhotoOriginalUrl","getVerificationMachineInfo","getCustomerPhotoUrl","getVerificationPhotoThumbnailData","getVerificationPhotoExportData"].includes(action))return photoRead(action,event,model,scope,caller);
 if(action==="getRatingAnalysisOptions")return{data:await model.getRatingAnalysisOptions()};
 if(action==="queryRatingAnalysis")return{data:await model.queryRatingAnalysis(event)};
 if(action==="getForStaff"){
  const order=await exactVerification(model,event,scope),rating=await model.ratingForVerification(order.id),view=model.publicRating(rating||order);
  return{data:{exists:view.submitted,linkIssued:Boolean(rating),canIssue:false,...view}};
 }
 if(["getProductReceiptTemplate","getProductReceiptLogoData"].includes(action))return productTemplateRead(action,event,model);

 fail("经销商只能使用名下门店的只读查询","FORBIDDEN");
}
exports.main=async(event={})=>{
 try{
  if(event.action==="health")return{ok:true,version:FUNCTION_VERSION,readOnly:true};
  if(!ACTIONS.has(event.action))fail("经销商没有审核、管理或业务办理权限","FORBIDDEN");
  const caller=await currentCaller(event),scope=column=>callerScope(caller,column),before=await membershipRevision(caller);
  const model=createReadModel({executeSql,sqlText,fail,caller,storeScope:scope});
  const result=await route(event.action,event,caller,model,scope);
  // Never release a response assembled across reassignment or archive boundaries.
  const afterCaller=await currentCaller(event);if(afterCaller.uid!==caller.uid||afterCaller.actorRole!==caller.actorRole||afterCaller.distributorId!==caller.distributorId||await membershipRevision(afterCaller)!==before)fail("门店分配已变化，请重新查询","SCOPE_CHANGED");
  return{...result,ok:true,version:FUNCTION_VERSION};
 }catch(error){return{ok:false,code:error.publicBusinessError?error.code:"READ_FAILED",message:error.publicBusinessError?error.message:"经销商数据暂时读取失败，请重试"};}
};
module.exports.ACTIONS=ACTIONS;
