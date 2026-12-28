const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const mini = path.resolve(__dirname, "../miniprogram-app/miniprogram");
const dashboard = require(path.join(mini, "services/home-dashboard"));
const clone = x => JSON.parse(JSON.stringify(x));
function deferred() { let resolve, reject; const promise = new Promise((a,b) => {resolve=a;reject=b;}); return {promise,resolve,reject}; }
const totals = { verification: 111, recharge: 222, experience: 333, refund: 444 };
const projects = Array.from({length:18},(_,i)=>({entityId:String(i+1),entityName:`完整项目${i+1}`,verification:i,recharge:i+2,experience:0,refund:0}));
const summary = rows => ({productSummary:{rows,total:rows.length,pageNumber:1,pageSize:500,totalPages:1}});
const pageData = (rows=[],page=1,total=rows.length) => ({records:rows,total,page,pageSize:10,totalPages:Math.max(1,Math.ceil(total/10))});
const record = (id="1") => ({id,recordCode:"HX/QA-"+id,customerCode:"C/QA",customerName:"合成客户",storeName:"合成门店",productName:"露思康辰-微循环调理",unitCount:7,submittedAt:"2026-12-09T01:00:00Z"});

function fixture(overrides={}) {
  const calls=[],navigations=[];let definition;
  const staff=overrides.staff || (async(_a,p)=>p.mode==="overview"?{totals}:summary(projects));
  const face=overrides.face || (async()=>pageData());
  const session=overrides.session || {role:"hq"};
  vm.runInNewContext(fs.readFileSync(path.join(mini,"components/hq-business-dashboard/index.js"),"utf8"),{
    Component(value){definition=value;},
    require(id){
      if(id==="../../services/api")return {callStaff:async(a,p)=>{calls.push({source:"staff",action:a,payload:p});return staff(a,p);},callFace:async(a,p)=>{calls.push({source:"face",action:a,payload:p});return face(a,p);}};
      if(id==="../../services/session")return {requireSession:allowed=>{assert.deepEqual(Array.from(allowed),["hq","distributor"]);return session;}};
      if(id==="../../services/home-dashboard")return dashboard;
      throw Error(id);
    },wx:{navigateTo:x=>navigations.push(x.url)},console
  });
  const component={...definition.methods,data:clone(definition.data),_authorized:true,_attached:true,setData(patch){Object.assign(this.data,patch);}};
  return {component,calls,navigations,definition};
}

test("HQ business overview lists every project, uses global unit totals and reads ten approved records",async()=>{
  const r=fixture({face:async()=>pageData([record()],1,21)});await r.component.refresh();
  assert.equal(r.component.data.summaryRows.length,18);assert.equal(r.component.data.summaryRows[17].productName,"完整项目18");
  assert.deepEqual(r.component.data.totals,totals);assert.equal(r.component.data.businessTabs[0].total,111);
  assert.equal(r.component.data.businessPage.total,21);assert.equal(r.component.data.businessRecords[0].unitCount,7);
  const q=r.calls.find(x=>x.source==="face").payload;assert.equal(q.statusCategory,"APPROVED");assert.equal(q.pageSize,10);assert.equal(q.verificationType,"NORMAL");assert.equal(q.productId,"ALL");
  assert(!("storeId" in q));assert(!("teacherId" in q));assert(!r.calls.some(x=>x.payload.mode==="ranking"));
});

test("all four detail tabs keep their distinct server filters and do not reload summaries",async()=>{
  const r=fixture();await r.component.refresh();const staffReads=r.calls.filter(x=>x.source==="staff").length;
  for(const [type,key,value] of [["VERIFICATION","verificationType","NORMAL"],["EXPERIENCE","verificationType","EXPERIENCE"],["RECHARGE","rechargeType","NEW"],["REFUND","rechargeType","REFUND"]]){
    await r.component.selectBusinessType({currentTarget:{dataset:{type}}});const q=r.calls.at(-1).payload;assert.equal(q[key],value);assert.equal(q.statusCategory,"APPROVED");assert.equal(q.page,1);assert.equal(q.pageSize,10);
  }
  assert.equal(r.calls.filter(x=>x.source==="staff").length,staffReads);
});

test("ALL starts without a historical cutoff and ends at Shanghai today",async()=>{
  const r=fixture();await r.component.chooseRange({currentTarget:{dataset:{preset:"ALL"}}});
  for(const c of r.calls){assert(!("startDate" in c.payload));if(c.source==="staff"){assert(!("endDate" in c.payload));assert.equal(c.payload.allTime,true);}else assert.equal(c.payload.endDate,dashboard.today());}
  assert.equal(r.component.data.rangeLabel,"全部时间");
});

test("a completed old date request cannot overwrite a newer date scope",async()=>{
  const oldOverview=deferred(),oldSummary=deferred(),oldRecords=deferred();let first=true;
  const r=fixture({staff:async(_a,p)=>first?(p.mode==="overview"?oldOverview.promise:oldSummary.promise):(p.mode==="overview"?{totals}:summary(projects)),face:async()=>first?oldRecords.promise:pageData([record("new")])});
  const old=r.component.refresh();first=false;await r.component.chooseRange({currentTarget:{dataset:{preset:"MONTH"}}});
  oldOverview.resolve({totals:{verification:999999}});oldSummary.resolve(summary([{entityId:"old",entityName:"旧日期项目"}]));oldRecords.resolve(pageData([record("old")]));await old;
  assert.equal(r.component.data.summaryRows.length,18);assert.equal(r.component.data.totals.verification,111);assert.equal(r.component.data.businessRecords[0].id,"new");
});

test("a late response from the previous business type cannot replace the current tab",async()=>{
  const old=deferred();const r=fixture({face:async(_a,p)=>p.verificationType==="NORMAL"?old.promise:pageData([record("refund")])});
  const initial=r.component.refresh();await r.component.selectBusinessType({currentTarget:{dataset:{type:"REFUND"}}});old.resolve(pageData([record("normal")]));await initial;
  assert.equal(r.component.data.businessType,"REFUND");assert.equal(r.component.data.businessRecords[0].id,"refund");
});

test("custom date drafts wait for Apply and detail tabs retain the currently applied scope",async()=>{
  const r=fixture();await r.component.refresh();const original=r.calls.find(c=>c.source==="face").payload;
  r.component.chooseRange({currentTarget:{dataset:{preset:"CUSTOM"}}});r.component.changeRangeStart({detail:{value:"2026-11-01"}});r.component.changeRangeEnd({detail:{value:"2026-11-30"}});
  const count=r.calls.length;assert.equal(r.calls.length,count);await r.component.selectBusinessType({currentTarget:{dataset:{type:"RECHARGE"}}});assert.equal(r.calls.at(-1).payload.startDate,original.startDate);
  await r.component.applyCustomRange();assert.equal(r.calls.filter(c=>c.source==="face").at(-1).payload.startDate,"2026-11-01");assert.equal(r.calls.filter(c=>c.source==="face").at(-1).payload.endDate,"2026-11-30");
});

test("invalid custom dates cancel pending data and never send an unbounded query",async()=>{
  const r=fixture();await r.component.refresh();const count=r.calls.length;
  r.component.data.rangePreset="CUSTOM";r.component.data.rangeStart="2026-12-10";r.component.data.rangeEnd="2026-12-01";await r.component.applyCustomRange();
  assert.equal(r.calls.length,count);assert.equal(r.component.data.summaryRows.length,0);assert.equal(r.component.data.totalsReady,false);assert(r.component.data.businessError);assert.equal(r.component.data.businessRecords.length,0);
});

test("aggregate failure is an explicit error, never a confirmed zero total",async()=>{
  const r=fixture({staff:async(_a,p)=>{if(p.mode==="overview")throw Error("合计读取失败");return summary(projects);}});await r.component.refresh();
  assert.equal(r.component.data.totalsReady,false);assert.equal(r.component.data.summaryError,"合计读取失败");assert.equal(r.component.data.summaryRows.length,18);
});

test("missing detail records are an error rather than an empty business list",async()=>{
  const r=fixture({face:async()=>({total:0})});await r.component.refresh();assert.match(r.component.data.businessError,/不完整/);assert.equal(r.component.data.businessLoading,false);
});

test("detail failure retries the failed page and uses the server-clamped page number",async()=>{
  let fail=true;const r=fixture({face:async(_a,p)=>{if(p.page===2&&fail)throw Error("第二页失败");return pageData([record()],p.page===2?1:p.page,21);}});await r.component.refresh();await r.component.nextPage();assert.equal(r.component.data.businessError,"第二页失败");
  fail=false;await r.component.retryRecords();assert.equal(r.calls.at(-1).payload.page,2);assert.equal(r.component.data.businessPage.page,1);assert.equal(r.component.data.businessPageInput,"1");
  r.component.data.businessPageInput="99";const count=r.calls.length;await r.component.jumpPage();assert.equal(r.calls.length,count);assert.match(r.component.data.message,/页码/);
});

test("a failed later aggregate batch cannot leave a partial project table",async()=>{
  let fail=true;const r=fixture({staff:async(_a,p)=>{if(p.mode==="overview")return {totals};if(p.pageNumber===2&&fail)throw Error("缺少第二批");return {productSummary:{rows:projects.slice((p.pageNumber-1)*10,p.pageNumber*10),total:18,pageNumber:p.pageNumber,pageSize:10,totalPages:2}};}});
  await r.component.refresh();assert.equal(r.component.data.summaryRows.length,0);assert.equal(r.component.data.summaryError,"缺少第二批");fail=false;await r.component.retrySummary();assert.equal(r.component.data.summaryRows.length,18);assert.equal(r.component.data.summaryError,"");
});

test("detach and non-HQ sessions cannot produce a stale update or broaden read scope",async()=>{
  const r=fixture({session:{role:"teacher"}});r.definition.lifetimes.attached.call(r.component);await Promise.resolve();assert.equal(r.calls.length,0);
  const pending=deferred(),s=fixture({face:async()=>pending.promise});const request=s.component.refresh();s.definition.lifetimes.detached.call(s.component);pending.resolve(pageData([record()]));await request;assert.equal(s.component.data.businessRecords.length,0);
});

test("only returned order and customer identities can navigate and route parameters remain encoded",async()=>{
  const r=fixture({face:async()=>pageData([record()])});await r.component.refresh();r.component.openCustomer({currentTarget:{dataset:{code:"forged"}}});r.component.openOrder({currentTarget:{dataset:{id:"forged"}}});assert.equal(r.navigations.length,0);
  r.component.openCustomer({currentTarget:{dataset:{code:"C/QA"}}});r.component.openOrder({currentTarget:{dataset:{id:"1"}}});assert.equal(r.navigations[0],"/pages/customer-detail/index?customerCode=C%2FQA");assert.match(r.navigations[1],/type=verification&category=VERIFICATION&recordId=1&recordCode=HX%2FQA-1/);
});

function parentFixture(staff=async()=>({})) {
  let definition,report;const calls=[],navigation=[],session={role:"hq"};let refreshes=0;
  vm.runInNewContext(fs.readFileSync(path.join(mini,"pages/home/index.js"),"utf8"),{
    Page(x){definition=x;},require(id){
      if(id==="../../services/api")return {callFace:async()=>({}),callStaff:async(a,p)=>{calls.push({action:a,payload:p});return staff(a,p);}};
      if(id==="../../services/home-dashboard")return dashboard;
      if(id==="../../services/review-notifications")return {subscribe:()=>()=>{}};
      if(id==="../../services/session")return {waitForStartupSession:async()=>{},requireSession:()=>session,getSelectedStore:()=>null};
      if(id==="../../services/hq-dashboard-report")return {loadCjkFontBytes:async()=>new Uint8Array(),createReportPdf:value=>{report=value;return {bytes:new Uint8Array(),pages:1};},safeFilename:()=>"qa"};
      throw Error(id);
    },wx:{pageScrollTo(){},navigateTo:x=>navigation.push(x.url),env:{USER_DATA_PATH:"/qa"},getFileSystemManager:()=>({writeFile:o=>o.success()}),openDocument:o=>o.success()},console
  });
  const page={...definition,data:clone(definition.data),setData(patch,done){Object.assign(this.data,patch);done?.call(this);},selectComponent:()=>({refresh(){refreshes++;}})};page.data.session=session;
  return {page,calls,get report(){return report;},get refreshes(){return refreshes;}};
}

test("initial HQ home shows business and leaves ranking reads lazy",async()=>{
  const r=parentFixture();await r.page.onShow();assert.equal(r.page.data.hqDashboardTab,"business");assert.equal(r.calls.length,0);assert.equal(r.refreshes,1);
});

test("page tabs preserve each page's filters and read rankings only on first entry",async()=>{
  const r=parentFixture();let reads=0;r.page.loadHqHome=async()=>{reads++;};const tap=tab=>r.page.selectHqDashboardTab({currentTarget:{dataset:{tab}}});
  r.page.data.hqPeriod="MONTH";r.page.data.hqProductId="17";await tap("ranking");assert.equal(reads,1);await tap("business");await tap("ranking");assert.equal(reads,1);assert.equal(r.page.data.hqPeriod,"MONTH");assert.equal(r.page.data.hqProductId,"17");
  r.page.data.hqExporting=true;await tap("business");assert.equal(r.page.data.hqDashboardTab,"ranking");r.page.data.hqExporting=false;r.page.data.session={role:"teacher"};await tap("business");assert.equal(r.page.data.hqDashboardTab,"ranking");
});

test("ranking PDF takes fresh totals and the complete report from one captured ranking scope",async()=>{
  const wait=deferred();const r=parentFixture(async(_a,p)=>{
    if(p.mode==="overview")return wait.promise;
    if(p.mode==="product-summary")return summary(projects);
    return {ranking:{dimension:p.dimension,rankingMetric:p.rankingMetric,productId:p.productId,rows:[],total:0,pageNumber:1,pageSize:500,totalPages:1}};
  });Object.assign(r.page.data,{loading:false,hqPeriod:"CUSTOM",hqStart:"2026-11-01",hqEnd:"2026-11-30",hqProjectSummaryTotals:{recharge:999999},hqProductLabels:["全部项目"],hqProductIndex:0});
  const exportRead=r.page.exportHqRanking();r.page.chooseHqPeriod({detail:{value:0}});assert.equal(r.page.data.hqPeriod,"CUSTOM");r.page.data.hqPeriod="ALL";wait.resolve({totals});await exportRead;
  assert(r.report);assert.deepEqual(r.report.totals,totals);assert.equal(r.report.startDate,"2026-11-01");assert.equal(r.report.endDate,"2026-11-30");assert.equal(r.report.productRows.length,18);
  assert(r.calls.every(c=>c.payload.startDate==="2026-11-01"&&c.payload.endDate==="2026-11-30"&&!c.payload.allTime));
});


test("multiple ranking projects apply together, cancel safely, and reset pagination",async()=>{
  const r=parentFixture();Object.assign(r.page.data,{loading:false,hqRankingLoading:false,hqProducts:[{id:"",label:"全部项目"},{id:"2",label:"甲项目"},{id:"7",label:"乙项目（已封存）"}]});
  const queries=[];r.page.loadHqRanking=async page=>queries.push({page,ids:clone(r.page.data.hqProductIds)});
  const tap=id=>r.page.toggleHqDraftProduct({currentTarget:{dataset:{id}}});
  r.page.openHqProductPicker();tap("7");tap("2");assert.equal(queries.length,0);r.page.cancelHqProductPicker();assert.deepEqual(r.page.data.hqProductIds,[]);
  r.page.openHqProductPicker();tap("7");tap("2");await r.page.confirmHqProductPicker();assert.deepEqual(queries,[{page:1,ids:["2","7"]}]);assert.equal(r.page.data.hqProductLabel,"已选 2 个项目");assert.equal(r.page.data.hqProductScopeLabel,"甲项目、乙项目（已封存）");
  r.page.openHqProductPicker();tap("7");tap("2");await r.page.confirmHqProductPicker();assert.match(r.page.data.hqProductDraftError,/请选择/);assert.equal(queries.length,1);
  tap("");await r.page.confirmHqProductPicker();assert.deepEqual(queries.at(-1),{page:1,ids:[]});
});

test("ranking multi-project requests reject a stale or legacy all-project response",async()=>{
  let echo=false;const r=parentFixture(async(_a,p)=>({ranking:{dimension:p.dimension,rankingMetric:p.rankingMetric,productId:"",...(echo?{productIds:["7","2"]}:{}),rows:[],total:0,pageNumber:p.pageNumber,pageSize:10,totalPages:1}}));
  Object.assign(r.page.data,{hqProductIds:["2","7"],hqProductId:"",loading:false});await r.page.loadHqRanking(1);assert.match(r.page.data.hqRankingError,/范围未确认/);assert.deepEqual(clone(r.calls.at(-1).payload.productIds),["2","7"]);
  echo=true;await r.page.retryHqRanking();assert.equal(r.page.data.hqRankingError,"");
});

test("PDF captures the complete selected project set and names before asynchronous reads",async()=>{
  const wait=deferred();const r=parentFixture(async(_a,p)=>p.mode==="overview"?wait.promise:p.mode==="product-summary"?summary(projects):{ranking:{dimension:p.dimension,rankingMetric:p.rankingMetric,productIds:p.productIds,rows:[],total:0,pageNumber:1,pageSize:500,totalPages:1}});
  Object.assign(r.page.data,{loading:false,hqProductIds:["2","7"],hqProductScopeLabel:"甲项目、乙项目"});const pending=r.page.exportHqRanking();r.page.data.hqProductIds=["99"];r.page.data.hqProductScopeLabel="其他项目";wait.resolve({totals});await pending;
  assert(r.report);assert.equal(r.report.productLabel,"甲项目、乙项目");assert.deepEqual(clone(r.calls.find(c=>c.payload.mode==="ranking").payload.productIds),["2","7"]);
});


test("ranking caption shows at most three names without narrowing the applied scope",async()=>{
  const r=parentFixture();r.page.loadHqRanking=async()=>{};Object.assign(r.page.data,{loading:false,hqProducts:[{id:"",label:"全部项目"},...[1,2,3,4,5].map(i=>({id:String(i),label:`项目${i}`}))]});
  r.page.openHqProductPicker();for(const id of ["1","2","3","4","5"])r.page.toggleHqDraftProduct({currentTarget:{dataset:{id}}});await r.page.confirmHqProductPicker();
  assert.equal(r.page.data.hqProductScopeLabel,"项目1、项目2、项目3等共 5 个项目");assert.equal(r.page.data.hqProductScopeFullLabel,"项目1、项目2、项目3、项目4、项目5");assert.deepEqual(clone(r.page.data.hqProductIds),["1","2","3","4","5"]);
});

test("HQ overview shows only the attributed teacher name across tabs, scoped views stay unchanged", async () => {
  const face = async () => pageData([{...record(),teacherName:"示例老师",teacherId:"83",teacherCode:"TCH099"}, {...record("2"),submitterName:"经办人"}]);
  for (const role of ["hq","distributor"]) {
    const {component,navigations} = fixture({face, session:{role}});
    await component.refresh();
    for (const type of ["RECHARGE","REFUND","EXPERIENCE","VERIFICATION"]) {
      component.data.businessType=type;
      await component.loadRecords(1);
      assert.equal(component.data.showTeacher, role==="hq");
      for (const id of ["", "999", "83"]) component.openTeacher({currentTarget:{dataset:{id}}});
      assert.deepEqual(navigations.splice(0),role==="hq"?["/pages/teacher-detail/index?teacherId=83"]:[]);
      assert.equal(component.data.businessRecords[0].teacherName,role==="hq"?"示例老师":undefined);
      assert.equal(component.data.businessRecords[1].teacherName,role==="hq"?"未指定":undefined);
    }
  }
  const markup=fs.readFileSync(path.join(mini,"components/hq-business-dashboard/index.wxml"),"utf8");
  assert.ok(markup.includes('>次数</view></block><view wx:if="{{showTeacher}}" class="table-cell">老师</view><view class="table-cell">提交时间</view>'));
  assert.match(markup, /item.unitCount.*showTeacher.*catchtap="openTeacher".*item.teacherName.*item.submittedAt/);
});

test("recharge rows show each name and its own units without creating extra orders or reads", async () => {
  const group = {...record("88"), productName:"海洋之韵-综合抗衰 × 5次、海洋之韵-肌肉抗衰 × 5次、魔法柔肤 × 20次",
    unitCount:30, teacherId:"81", teacherName:"测试老师"};
  const single = {...record("89"), productName:"露思康辰-一卡通", unitCount:12};
  for (const role of ["hq","distributor"]) {
    const r = fixture({session:{role},face:async(_a,p)=>p.page===1 ? pageData([group,single],1,11) : pageData([single],2,11)});
    r.component.data.businessType="RECHARGE";
    await r.component.refresh();
    const d=r.component.data;
    assert.equal(d.businessRecords.length,2);
    assert.equal(d.businessRecords[0].rechargeLabel,"海洋之韵-综合抗衰 × 5 次\n海洋之韵-肌肉抗衰 × 5 次\n魔法柔肤 × 20 次");
    assert.equal(d.businessRecords[0].unitCount,30);
    assert.equal(d.businessRecords[0].productName,group.productName);
    assert.equal(d.businessRecords[1].rechargeLabel,"露思康辰-一卡通 × 12 次");
    assert.equal(d.businessPage.total,11);
    assert.equal(d.totals.recharge,totals.recharge);
    assert.equal(d.showTeacher,role==="hq");
    assert.equal(r.calls.filter(c=>c.source==="face").length,1);
    r.component.openOrder({currentTarget:{dataset:{id:"88"}}});
    assert.match(r.navigations[0],/category=RECHARGE&recordId=88&/);
    await r.component.nextPage();
    assert.equal(d.businessRecords.length,1);
    assert.equal(d.businessRecords[0].rechargeLabel,"露思康辰-一卡通 × 12 次");
    assert.equal(d.businessPage.page,2);
    assert.equal(d.businessPage.nextDisabled,true);
  }
});

test("teacher item snapshots take priority and browse labels preserve punctuation and counts", () => {
  const format = row => dashboard.records([row],"RECHARGE")[0].rechargeLabel;
  const orderItems=[{productName:"护理、舒缓",unitCount:1},{productName:"魔法柔肤",unitCount:999}];
  const row={orderItems,productName:"护理、舒缓 × 1次、魔法柔肤 × 999次",unitCount:1000};
  assert.equal(format({...row,productName:"旧摘要"}),"护理、舒缓 × 1 次\n魔法柔肤 × 999 次");
  assert.equal(format({...row,orderItems:[]}),format(row));
  assert.equal(format({productName:"肩、颈护理",unitCount:1}),"肩、颈护理 × 1 次");
  assert.equal(format({productName:"护理 × 2次",unitCount:6}),"护理 × 2次 × 6 次");
  assert.equal(format({...row,orderItems:[],unitCount:8}),row.productName+" × 8 次");
  assert.equal(dashboard.records([row],"REFUND")[0].rechargeLabel,format(row));
  for(const type of ["VERIFICATION","EXPERIENCE"]) {
    const projected=dashboard.records([row],type)[0];
    assert.equal(projected.rechargeLabel,undefined);
    assert.equal(projected.unitCount,1000);
    assert.equal(projected.productName,row.productName);
  }
});

test("100 projects remain one order, with the last line visible to all dashboard viewers", () => {
  const names=Array.from({length:100},(_,i)=>`项目${i+1}`);
  const [row]=dashboard.records([{productName:names.map(n=>n+" × 999次").join("、"),unitCount:99900}],"RECHARGE");
  assert.deepEqual(row.rechargeLabel.split("\n"),names.map(n=>n+" × 999 次"));
  for (const dir of ["pages/home","pages/store-detail","pages/teacher-detail","components/hq-business-dashboard"]) {
    const wxml=fs.readFileSync(path.join(mini,dir,dir==="pages/teacher-detail"?"teacher-workspace.wxml":"index.wxml"),"utf8");
    assert.match(wxml,/businessType === 'RECHARGE' \|\| businessType === 'REFUND'\) \? 'recharge-panel'/);
    assert.match(wxml,/businessType === 'RECHARGE'[^>]+>项目及次数<\/view><block wx:else>/);
    assert.match(wxml,/class="recharge-lines ui-text">\{\{item.rechargeLabel\}\}<\/text><\/view><block wx:else>/);
  }
  const styles=fs.readFileSync(path.join(mini,"styles/recharge-lines.wxss"),"utf8");
  assert.match(styles,/\.recharge-panel \.table-scroll\.record-scroll\s*\{[^}]*height: auto !important/);
  assert.match(styles,/\.recharge-lines\s*\{[^}]*text-align: center;[^}]*white-space: pre;/);
});

for (const role of ["hq","distributor"]) test(role+" return drops pending refresh and old rows even if the old response arrives last",async()=>{
  const old=deferred();let first=true;
  const r=fixture({session:{role},face:async()=>first?old.promise:pageData([record("latest")])});
  const initial=r.component.refresh();
  r.definition.pageLifetimes.hide.call(r.component);
  first=false;await r.component.refresh();
  assert.equal(r.component.data.businessRecords[0].id,"latest");
  old.resolve(pageData([record("old")]));await initial;
  assert.equal(r.component.data.businessRecords[0].id,"latest");
  assert.equal(r.component.data.summaryRows.length,18);
});
