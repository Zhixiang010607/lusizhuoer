"use strict";
const { callFace, callStaff } = require("./api");
const { readSession } = require("./session");
const { formatCustomerAge } = require("./customer-age");
const { formatShanghaiTimestamp } = require("./business-time");
const { businessToday, rechargeLabel } = require("./query-tools");
const excel = require("./grouped-table-export");
const pdf = require("./grouped-table-pdf");
const MAX_ROWS = 1000;
const EXPORT_KINDS = new Set(["CUSTOMER", "RECHARGE", "VERIFICATION", "PRODUCT_PURCHASE", "ATTENDANCE", "DAILY_REPORT"]);
function identityPart(value) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  if (typeof value === "number" && (!Number.isSafeInteger(value) || value <= 0)) return "";
  const part = String(value).trim();
  return part && !["undefined", "null"].includes(part) ? part : "";
}
function rowIdentity(kind, row) {
  if (kind === "CUSTOMER") return identityPart(row.customerCode);
  if (kind === "ATTENDANCE" || kind === "DAILY_REPORT") return identityPart(row.teacherId);
  if (kind === "PRODUCT_PURCHASE") {
    const line = identityPart(row.source_line_id);
    return ["PURCHASE", "GIFT"].includes(row.source_type) && line ? `${row.source_type}:${line}` : "";
  }
  // A customer or teacher may have many valid orders; only the order owns this identity.
  return identityPart(row.id);
}
const status = value => ({ACTIVE:"活跃",ARCHIVED:"已封存",PENDING:"待审核",APPROVED:"已通过",REJECTED:"已驳回",VOIDED:"已作废"})[String(value)] || "—";
const day = value => value ? formatShanghaiTimestamp(value).slice(0,10) : "—";
const time = value => value ? formatShanghaiTimestamp(value).slice(11) : "—";
function duration(seconds) { if(seconds === null || seconds === undefined) return "—"; const m=Math.floor(Number(seconds)/60); return `${Math.floor(m/60)}小时${m%60}分`; }
function reportText(r) { return [["今日完成事项",r.completedWork],["客户项目进展",r.customerProjectProgress],["问题与支持",r.problemsAndSupport],["明日计划",r.tomorrowPlan]].filter(([,v])=>v).map(([k,v])=>`${k}：${v}`).join("\n") || "—"; }
const col=(key,header,width,type)=>({key,header,width,type});
function documentModel(kind, result, payload = {}, team = false, role = "") {
  if (!EXPORT_KINDS.has(kind)) throw new Error("导出类型无效");
  let rows, columns, title;
  const number=col("number","序号",6,"number"), name=col("customerName","客户",14), age=col("age","年龄",7), state=col("status","状态",9);
  if(kind === "CUSTOMER") {
    title="客户查询"; rows=(result.customers || []).map(r=>({...r,age:formatCustomerAge(r.birthDate),recharge:r.totalRechargeCount,verification:r.totalVerificationCount,creatorTeacherName:String(r.creatorTeacherName||"").trim()||"未指定",status:status(r.customerStatus),date:day(r.createdAt)}));
    columns=[number,col("customerName","姓名",14),col("recharge","充值",10,"number"),col("verification","核销",10,"number"),col("storeName","门店",20),age,col("creatorTeacherName","老师",14),col("date","建档日期",14),col("status","客户状态",9)];
  } else if(kind === "ATTENDANCE") {
    title=`${result.attendanceDate}打卡情况`; rows=(result.exportRows || []).map(r=>({...r,status:({COMPLETE:"完整打卡",CLOCK_IN_ONLY:"仅上班打卡",CLOCK_OUT_ONLY:"仅下班打卡",MISSING:"未打卡"})[r.attendanceStatus] || "—",clockIn:time(r.clockInAt),clockOut:time(r.clockOutAt),duration:duration(r.workDurationSeconds)}));
    columns=[number,col("teacherName","老师",16),col("phone","电话",16),col("status","打卡状态",14),col("clockIn","上班时间",14),col("clockOut","下班时间",14),col("duration","工作时长",15)];
  } else if(kind === "DAILY_REPORT") {
    title=`${result.reportDate}日报情况`; rows=(result.exportRows || []).map(r=>({...r,status:r.completed?"已填写":"未填写",submittedAt:r.completed?time(r.updatedAt):"—",content:reportText(r)}));
    columns=[number,col("teacherName","老师",14),col("phone","电话",16),state,col("submittedAt","提交时间",12),col("content","日报内容",65)];
  } else if(kind === "PRODUCT_PURCHASE") {
    title="产品查询"; rows=(result.orders || []).map(r=>({ ...r,storeName:r.store_name,recordCode:r.record_code,source:r.source_type === "GIFT"?"充值赠送":"产品购买",customerName:r.customer_name,age:formatCustomerAge(r.birth_date),product:r.product_name_snapshot,quantity:Number(r.unit_count),teacher:r.teacher_name||"—",date:day(r.submitted_at),status:status(r.record_status)}));
    columns=[number,col("recordCode","工单号",25),name,age,col("storeName","门店",20),col("product","产品",16),col("source","来源",12),col("teacher","老师",13),col("quantity","数量",8,"number"),state,col("date","提交时间",14)];
  } else {
    title=kind === "VERIFICATION"?"核销查询":payload.rechargeType === "REFUND"?"退费查询":"充值与退费查询";
    rows=(result.records||[]).map(r=>({...r,age:formatCustomerAge(r.birthDate),type:kind === "VERIFICATION"?(r.originalType === "EXPERIENCE"?"体验核销":r.originalType === "SUPPLEMENT" && r.recordStatus !== "APPROVED"?"补录核销":"正常核销"):(r.originalType === "REFUND"?"退费":"充值"),quantity:r.unitCount,teacher:r.teacherName || (kind === "RECHARGE" ? "未指定" : "—"),date:day(r.submittedAt),status:status(r.recordStatus)}));
    columns=[number,col("recordCode","工单号",25),name,age,col("storeName","门店",20),
      ...(kind === "RECHARGE" && role === "hq" ? [col("teacher","老师",13)] : []),col("productName","项目",15),col("type","类型",13),
      ...(kind === "VERIFICATION" ? [col("teacher","老师",13)] : []),col("quantity","次数",8,"number"),
      ...(kind === "VERIFICATION"?[]:[state]),col("date","提交时间",14)];
  }
  if(kind === "RECHARGE") {
    for(const row of rows) row.productName = rechargeLabel(row);
    const project = columns.find(c => c.key === "productName");
    project.header = "项目及次数";
    project.projectLines = true;
  }
  if(result.exportAll !== true || !Number.isInteger(result.total) || result.total !== rows.length) throw new Error("导出结果不完整，请重新查询后导出");
  if(!rows.length) throw new Error("当前条件没有可导出的结果");
  if(rows.length > MAX_ROWS) throw new Error("单次最多导出1000条，请缩小查询范围");
  const ids=new Set(); rows.forEach((r,i)=>{ const id=rowIdentity(kind,r); if(!id||ids.has(id))throw new Error("导出数据重复或编号缺失，请重新查询");ids.add(id);r.number=i+1; });
  const daily=["ATTENDANCE","DAILY_REPORT"].includes(kind);
  const criteria=`${daily?(team?"当前分配组员":"全部在职老师"):"当前查询条件"} · 共 ${rows.length} 条 · 北京时间${daily?"":` · 导出日期 ${businessToday()}`}`;
  return {title,filename:daily?title:`${businessToday()}${title}`,criteria,rows,columns,automaticWidths:true,compact:true,groupTitle:daily?"范围":"门店",...(daily?{groupKey:()=>"day",groupLabel:()=>team?"当前分配组员":"全部在职老师"}:{})};
}
async function fetchSnapshot(kind, payload, team=false) {
  if (!EXPORT_KINDS.has(kind)) throw new Error("导出类型无效");
  const data={...payload,exportAll:true};
  delete data.cursorCreatedAt; delete data.cursorSubmittedAt; delete data.cursorId;
  if(kind === "CUSTOMER") return callFace("queryStoreCustomers",data);
  if(kind === "ATTENDANCE") return callStaff(team?"getTeamAttendanceTrackingDay":"getHqAttendanceTrackingDay",data);
  if(kind === "DAILY_REPORT") return callStaff(team?"getTeamDailyReportTrackingDay":"getHqDailyReportTrackingDay",data);
  if(kind === "PRODUCT_PURCHASE") {
    // The product endpoint also falls back to productId, so remove that alias.
    const { productId, ...productData } = data;
    const selectedProduct = String(productId || "").trim();
    return callStaff(readSession()?.role === "store" ? "queryStoreRetailProductRecords" : "listRetailProductPurchaseReviews",{...productData,
      retailProductId:selectedProduct.toUpperCase() === "ALL"?"":selectedProduct,
      status:data.statusCategory === "ALL"?"":data.statusCategory||"",limit:10});
  }
  return callFace("queryStoreBusinessRecords",data);
}
async function exportPage(page,kind,payload,{team=false,valid=()=>true,format="pdf"}={}) {
  if(page.data.exporting || page.data.loading) return;
  const uid=readSession()?.uid;
  const isCurrent=()=>!page._unloaded && readSession()?.uid === uid && valid();
  page.setData({exporting:true,message:"正在生成导出文件…",error:false});
  try{
    const result=await fetchSnapshot(kind,payload,team);
    if(!isCurrent()) return;
    const model=documentModel(kind,result,payload,team,readSession()?.role);
    const daily=["ATTENDANCE","DAILY_REPORT"].includes(kind);
    let output;
    if(format === "excel") {
      output=excel.createGroupedWorkbook({...model,...(kind === "DAILY_REPORT"?{sheets:[{...model,sheetName:"当天汇总",columns:model.columns.filter(c=>c.key!=="content")},{...model,sheetName:"详细内容",narrative:true,columns:model.columns}]}:{})});
    } else {
      const font=await pdf.loadCjkFontBytes();
      let detailPages=[];
      if(kind === "DAILY_REPORT") detailPages=require("./daily-detail-report").createDetailPages(model);
      if(!isCurrent())return;
      output=pdf.createGroupedPdf({...model,columns:daily?model.columns.filter(c=>c.key!=="content"):model.columns,detailPages,cjkFontBytes:font});
    }
    if(!isCurrent()) return;
    await (format === "excel"?excel.openWorkbook:pdf.openPdf)({...output,filename:model.filename,valid:isCurrent});
    if(isCurrent()) page.setData({message:`已导出 ${model.rows.length} 条`,error:false});
  }catch(error){if(isCurrent())page.setData({message:error.message||"导出失败，请重试",error:true});}
  finally{if(!page._unloaded)page.setData({exporting:false});}
}
module.exports={MAX_ROWS,documentModel,fetchSnapshot,exportPage};
