"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const root = path.join(__dirname, "../miniprogram-app/miniprogram");
const click = dataset => ({currentTarget:{dataset}});
const today = "2026-12-20";
function roster(kind, count) {
  const groups = kind === "attendance" ? ["completed","clockInOnly","clockOutOnly","missing"] : ["completed","incomplete"];
  const data = { attendanceDate:today, reportDate:today, serverToday:today };
  for (const [i, group] of groups.entries()) {
    data[group] = Array.from({length:count},(_,n)=>{
      const id = String(100*i+n+1);
      return {teacherId:id,teacherName:"同名",phone:"—",completed:i===0,reportId:i===0?id:"",
        updatedAt:"2026-12-19T18:08:07Z",
        clockIn:i===0 || i===1?{id:"a"+id,checkedInAt:"2026-12-20T01:08:07Z"}:null,
        clockOut:i===0 || i===2?{id:"b"+id,checkedInAt:"2026-12-20T09:12:01Z"}:null,
        workDurationSeconds:i===0?29034:null};
    });
  }
  return {data,groups};
}
function screen(kind,role,answer) {
  const calls=[],routes=[],exports=[],scrolls=[];
  let page;
  const session = {requireSession:roles=>roles.includes(role==="leader"?"teacher":role)?{role}:null,waitForStartupSession:async()=>{}};
  const api = {callStaff:async(action,payload)=>{
    calls.push({action,payload});
    if(action==="getTeamAccess") return {isTeamLeader:role==="leader"};
    return answer(action,payload);
  }};
  const team = {exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(root,"services/teacher-team.js"),"utf8"),{
    module:team,require:file=>file.endsWith("/api")?api:session
  });
  vm.runInNewContext(fs.readFileSync(path.join(root,"pages",kind+"-tracking","index.js"),"utf8"),{
    Page:value=>{page=value;},
    wx:{navigateTo:o=>routes.push(o.url),pageScrollTo:o=>scrolls.push(o.selector)},
    require:file=>file.endsWith("/session")?session:file.endsWith("/api")?api:file.endsWith("/teacher-team")?team.exports:
      file.endsWith("/query-report-export")?{exportPage:(_,type,payload,opts)=>exports.push({type,payload,opts})}:
        require(path.join(root,"services/business-time"))
  });
  page.setData = (patch,done)=>{ Object.assign(page.data,patch);done?.(); };
  return {page,calls,routes,exports,scrolls};
}
for (const kind of ["attendance","daily-report"]) {
  const att = kind==="attendance";
  for (const role of ["hq","leader"]) {
    const team = role==="leader";
    const prefix = team?"getTeam":"getHq";
    const opts = team?{scope:"TEAM"}:{};
    test(kind+" "+role+" keeps complete counts, independent 20-row pages, full scoped export and teacher links",async()=>{
      const {data,groups}=roster(kind,41);
      const {page,calls,routes,exports,scrolls}=screen(kind,role,()=>data);
      await page.onLoad(opts);
      assert.equal(calls.at(-1).action,prefix+(att?"Attendance":"DailyReport")+"TrackingDay");
      const reads=calls.length;
      for(const [index,status] of groups.entries()){
        page.changeList(click({status}));
        assert.equal(page.data.counts[status],41);
        assert.equal(page.data.rows.length,20);
        page.changeList(click({step:-1})); assert.equal(page.data.page,1);
        const ids = page.data.rows.map(row=>row.teacherId);
        for(const count of [20,1]){
          page.changeList(click({step:1}));
          assert.equal(page.data.rows.length,count);
          ids.push(...page.data.rows.map(row=>row.teacherId));
        }
        assert.deepEqual([...ids],data[status].map(row=>row.teacherId));
        page.changeList(click({step:1}));assert.equal(page.data.page,3);
        const row=page.data.rows[0];
        page.openTeacher(click({id:row.teacherId}));
        assert.equal(routes.at(-1),"/pages/teacher-detail/index?"+(team?"scope=TEAM&teacherId=":"teacherRef=")+row.teacherId);
        if(att){
          assert.equal(row.workDurationText,index===0?"8小时3分钟":"—");
          assert.equal(row.clockInTime,index<=1?"09:08:07":"—");
          assert.equal(row.clockOutTime,index===0 || index===2?"17:12:01":"—");
          for(const punch of ["clockIn","clockOut"]){
            page.openDetail(click({id:row.teacherId,kind:punch}));
            assert.equal(page.data.detailOpen,!!row[punch]);
            if(row[punch]) assert.equal(page.data.detail.attendance.id,row[punch].id);
            page.closeDetail();
          }
        } else assert.equal(row.submittedAt,index===0?"02:08":"—");
      }
      page.changeList(click({status:"completed"}));
      assert.equal(page.data.page,3);
      assert.equal(scrolls.length,groups.length*2);
      assert.equal(calls.length,reads);
      page.exportFile(click({format:"excel"}));
      assert.equal(exports[0].opts.team,team);
      assert.deepEqual({...exports[0].payload},att?{attendanceDate:today}:{reportDate:today});
      data.attendanceDate=data.reportDate="2026-12-19";
      await page.loadDay("2026-12-19");
      assert.equal(page.data.page,1);
      assert.equal(exports[0].opts.valid(),false);
    });
    test(kind+" "+role+" clamps short/empty pages, rejects stale day responses and clears rows on failure",async()=>{
      let result=roster(kind,21).data, release;
      const {page}=screen(kind,role,()=>result);
      await page.onLoad(opts);
      page.changeList(click({step:1}));assert.equal(page.data.rows.length,1);
      result = new Promise(done=>{release=done;});
      const late=page.loadDay(today);
      result=roster(kind,20).data;
      await page.loadDay(today);release(roster(kind,40).data);await late;
      assert.equal(page.data.totalPages,1);assert.equal(page.data.rows.length,20);
      result=roster(kind,0).data;await page.loadDay(today);
      assert.equal(page.data.rows.length,0);assert.equal(page.data.counts.completed,0);
      result=Promise.reject(new Error("读取失败"));await page.loadDay(today);
      assert.equal(page.data.exportReady,false);assert.equal(page.data.rows.length,0);
      assert.equal(page.data.authorized,!team);
    });
  }
  test(kind+" tracking denies store, distributor and non-leader teacher entries",async()=>{
    for(const role of ["store","distributor","teacher"]) for(const options of [{},{scope:"TEAM"}]){
      const {page,calls}=screen(kind,role,()=>{throw Error("unexpected call");});
      await page.onLoad(options);
      assert.equal(page.data.authorized,false);
      assert.ok(calls.every(c=>c.action==="getTeamAccess"));
    }
  });
}
test("late daily detail cannot open over another status, date or another page",async()=>{
  for(const role of ["hq","leader"]){
    let release;
    const {page,calls}=screen("daily-report",role,action=>action.endsWith("Detail")?
      new Promise(done=>{release=done;}):roster("daily-report",21).data);
    await page.onLoad(role==="hq"?{}:{scope:"TEAM"});
    for(const event of [{status:"incomplete"},{step:1},null]){
      const pending=page.openReport(click({id:"1"}));
      assert.equal(calls.at(-1).action,role==="hq"?"getHqDailyReportDetail":"getTeamDailyReportDetail");
      if(event)page.changeList(click(event));else await page.loadDay(today);
      release({teacher:{teacherId:"1"},report:{completedWork:"测试"}});await pending;
      assert.equal(page.data.detailOpen,false);assert.equal(page.data.detailLoading,false);
      if(event?.step)page.changeList(click({step:-1}));
      if(event?.status)page.changeList(click({status:"completed"}));
    }
  }
});
