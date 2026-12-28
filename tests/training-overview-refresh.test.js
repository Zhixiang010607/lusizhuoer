"use strict";
const test=require("node:test"), assert=require("node:assert/strict"), fs=require("node:fs"), vm=require("node:vm");
const mini="miniprogram-app/miniprogram/";
const dashboard=require("../"+mini+"services/home-dashboard");
const read=path=>fs.readFileSync(mini+path,"utf8");
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise};};
const event=dataset=>({currentTarget:{dataset}});
const tick=()=>new Promise(setImmediate);
const setData=function(patch,done){Object.assign(this.data,patch);done?.call(this);};
test("series are scoped to the current response; totals, input rows and unknown names survive independent toggles",()=>{
  let def;
  const pending=[];
  vm.runInNewContext(read("components/project-summary/index.js"),{
    Component:value=>{def=value;},wx:{nextTick:fn=>fn()}
  });
  const rows=Array.from({length:18},(_,i)=>Object.freeze({
    productName:i<4?"海洋之韵-项目"+i:i<17?"露思康辰-项目"+i:"魔法柔肤",
    verification:i,recharge:100,experience:i%3,refund:0
  }));
  const totals=Object.freeze({verification:153,recharge:1800,experience:18,refund:0});
  const c={...def.methods,data:{...def.data,rows:Object.freeze(rows),totals},setData,
    createSelectorQuery(){return {select(){return this;},boundingClientRect(cb){pending.push(cb);return this;},exec(){}};}};
  def.lifetimes.attached.call(c);
  assert.deepEqual(Array.from(c.data.displayRows,x=>x.size),[4,13,undefined]);
  for(const field of Object.keys(totals))assert.equal(c.data.displayRows.reduce((n,r)=>n+r[field],0),totals[field]);
  c.toggleSeries(event({series:"露思康辰"}));assert.equal(c.data.displayRows.length,16);
  c.toggleSeries(event({series:"海洋之韵"}));assert.equal(c.data.displayRows.length,20);
  assert.equal(c.data.totals,totals);assert.equal(c.data.rows.length,18);
  c.toggleSeries(event({series:"海洋之韵"}));assert.equal(c.data.displayRows.length,16);
  c.toggleSeries(event({series:"魔法柔肤"}));assert.equal(c.data.displayRows.length,16);
  c.data.rows=[];def.observers.rows.call(c);assert.equal(c.data.displayRows.length,0);
  c.data.rows=[{productName:"未来项目",verification:5}];def.observers.rows.call(c);
  pending.at(-1)({height:81.1});pending[0]({height:997});
  assert.equal(c.data.tableHeight,82);
  assert.equal(c.data.displayRows[0].productName,"未来项目");
  def.lifetimes.detached.call(c);pending.at(-1)({height:110});assert.equal(c.data.tableHeight,82);
});
for(const type of ["VERIFICATION","RECHARGE","EXPERIENCE","REFUND"]) {
  test(type+" teacher and store details have plain attribution before time, never a submitter or a link",()=>{
    const rows=dashboard.records([{teacherName:" 老师甲 ",teacherId:55,teacherCode:"blocked",submitterName:"经办人"},
      {teacher_name:"乙"},{teacherName:" ",submitterName:"经办人"}],type,true);
    assert.deepEqual(rows.map(r=>r.teacherName),["老师甲","乙","未指定"]);
    assert(!rows.some(r=>"teacherId" in r||"teacherCode" in r));
    for(const name of ["pages/home/index","pages/store-detail/index","pages/teacher-detail/teacher-workspace"]){
      const markup=read(name+".wxml");
      assert.match(markup,/<view class="ui-view">老师<\/view><view class="ui-view">提交时间/);
      assert.ok(markup.includes('<view class="ui-view">{{item.teacherName}}</view><view class="ui-view">{{item.submittedAt}}'));
    }
  });
}
for(const role of ["teacher","store"])test(role+" hide, delayed response, return, date filter, pagination failure and refresh",async()=>{
  const session={role,staffId:"7",uid:"isolated"};
  const calls=[],old=deferred();
  let page,stale=true,fail=false;
  function result(id) {
    return {summary:{products:[{productName:id}],totals:{recharge:5}},profile:{teacherName:id},
      page:{page:1,pageSize:10,total:11,totalPages:2,records:[{teacherName:id,recordCode:id}]}};
  }
  const callFace=async(action,input)=>{
    calls.push({action,input});
    if(fail)throw Error("离线");
    const value=stale ? await old.promise : result("新");
    switch(action){
      case "getTeacherWorkspace":return value;
      case "getStoreDashboard":return {store:{store_name:value.profile.teacherName}};
      case "getStoreBusinessAnalytics":return value.summary;
      case "queryStoreBusinessRecords":return value.page;
      default:throw Error(action);
    }
  };
  vm.runInNewContext(read("pages/home/index.js"),{Page:p=>{page=p;},
    require:id=>id.endsWith("/session")?{requireSession:()=>session,waitForStartupSession:async()=>{}}:
      id.endsWith("/api")?{callFace,callStaff:async()=>({})}:id.endsWith("home-dashboard")?dashboard:{},wx:{}});
  page.setData=setData;
  await page.onShow();page.onHide();
  stale=false;await page.onShow();await tick();
  assert.equal(page.data.businessRecords[0].teacherName,"新");
  old.resolve(result("旧"));await tick();
  assert.equal(page.data.summaryRows[0].productName,"新");
  assert.equal(page.data.businessRecords[0].recordCode,"新");
  page.chooseRange(event({preset:"MONTH"}));await tick();
  const applied=calls.at(-1).input.startDate;
  page.chooseRange(event({preset:"CUSTOM"}));page.changeRangeStart({detail:{value:"2000-01-01"}});
  await page.loadBusinessType(1);assert.equal(calls.at(-1).input.startDate,applied);
  page.onHide();assert.equal(page.data.businessRecords.length,0);assert.equal(page.data.summaryRows.length,0);
  await page.onShow();await tick();assert.equal(calls.at(-1).input.startDate,applied);
  fail=true;await page.loadBusinessType(2);assert.equal(page.data.businessRecords.length,0);
  assert(page.data.error);assert.equal(page.data.businessLoading,false);
  page.onHide();await page.onShow();await tick();
  assert.equal(page.data.summaryRows.length,0);
  fail=false;page.onHide();await page.onShow();await tick();
  assert.equal(page.data.businessRecords[0].teacherName,"新");
});

test("project series use a non-shrinking square chevron with labels independent of the fixed detail text width", () => {
  const markup = read("components/project-summary/index.wxml");
  const css = read("components/project-summary/index.wxss");
  const chevron = read("styles/disclosure-chevron.wxss");
  assert.match(css, /@import ["']\.\.\/\.\.\/styles\/disclosure-chevron\.wxss["']/);
  assert.match(chevron, /\.ui-chevron\s*\{[^}]*flex:\s*none[^}]*width:\s*(\d+rpx);\s*height:\s*\1;/);
  assert.match(markup, /class="series-caret ui-chevron ui-view"/);
  assert.match(markup, /class="series-title ui-view"/);
  assert.match(markup, /class="series-size ui-view"/);
  assert.match(css, /\.series-caret\s*\{[^}]*rotate\(-90deg\)/);
  assert.match(css, /\.series-open \.series-caret\s*\{[^}]*transform:\s*none/);
});

test("HQ can edit each published item between open and delete; upload and edit keep only the live watermark switch", () => {
  const root = "pages/training-materials/index.";
  const markup = read(root + "wxml");
  const css = read(root + "wxss");
  const actions = markup.match(/<view class="material-actions">([\s\S]*?)<\/view>/)[1];
  assert.deepEqual([...actions.matchAll(/bindtap="(\w+)"/g)].map(m => m[1]), ["openMaterial", "editSettings", "archiveMaterial"]);
  assert.match(actions, /wx:if="{{isHq && item.status === 'PUBLISHED' && item.settings}}" class="edit-settings" data-id="{{item.id}}"/);
  assert.match(css, /\.managed \.material-actions\s*\{[^}]*display:\s*grid/);
  assert.doesNotMatch(markup + css + read(root + "js"), /预览效果|水印预览|mark-preview|markPreview|previewMark|mark-sample|material-control/);
  assert.match(markup, /<template is="trainingSettings" data="{{prefs: publishSettings,/);
  assert.match(markup, /<template is="trainingSettings" data="{{prefs: settingsSheet.settings,/);
  assert.match(markup, /<switch [^>]*checked="{{prefs.watermarkEnabled}}"[^>]*bindchange="changeSetting"/);
});
