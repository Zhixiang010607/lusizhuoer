"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const mini = path.resolve(__dirname, "../miniprogram-app/miniprogram");
const choose = value => ({detail:{value}});
const tap = id => ({currentTarget:{dataset:{id}}});
function screen(name, role, callFace) {
  let page;
  const routes = [], current = { role };
  const api = {callFace, callStaff: async () => ({stores:[{id:1,storeName:"一"},{id:2,storeName:"二"}]})};
  vm.runInNewContext(fs.readFileSync(path.join(mini,"pages",name,"index.js"),"utf8"), {
    Page: p => { page = p; },
    wx: {navigateTo: config=>routes.push(config.url), setNavigationBarTitle(){}},
    require: mod => mod.endsWith("/api") ? api : mod.endsWith("/session") ?
      {requireSession:()=>({...current})} : require(path.resolve(mini,"pages",name,mod))
  });
  page.setData = (data, done)=>{Object.assign(page.data,data);done?.();};
  return {page,routes,current};
}
for (const name of ["customers","records"]) for (const role of ["hq","store","distributor"]) {
  test(name+" teacher links check the active session and visible row for "+role, async()=>{
    const {page,routes,current} = screen(name,role,async()=>({
      customers:[{creatorTeacherId:"41",creatorTeacherName:"甲"},{creatorTeacherId:"42"}],
      records:[{teacher_id:"41",teacher_name:"甲"},{teacherId:"42",submitterName:"乙"}],
      creatorTeachers:[{id:"41",name:"甲"}],total:2
    }));
    await page.onLoad({type:"recharge"});
    assert.equal(page.data[name].length,2,page.data.message);
    if (name==="customers") assert.equal(page.data.customers[1].creatorTeacherName,"未指定");
    for(const id of ["41","42","0","99",""]) page.openTeacher(tap(id));
    assert.deepEqual(routes,role==="hq"?["/pages/teacher-detail/index?teacherId=41"]:[]);
    routes.length=0;
    current.role="store";
    page.openTeacher(tap("41"));
    assert.equal(routes.length,0);
  });
}
test("customer teacher options follow the newest store, clear stale selections and use IDs for matching names",async()=>{
  let resolve;
  const {page} = screen("customers","hq",async(_,payload)=>{
    if(!payload.creatorTeachersOnly) return {customers:[]};
    if(payload.storeId==="1") return new Promise(r=>{resolve=r;});
    return {creatorTeachers:[{id:"41",name:"甲"},{id:"42",name:"甲"}]};
  });
  await page.onLoad();
  page.chooseTeacher(choose(3));
  assert.equal(page.scopedPayload().creatorTeacherId,"42");
  const old = page.chooseQueryStore(choose(2));
  assert.equal(page.scopedPayload().creatorTeacherId,"ALL");
  await page.chooseQueryStore(choose(3));
  resolve({creatorTeachers:[{id:"31",name:"乙"}]}); await old;
  assert.deepEqual(Array.from(page.data.teachers,t=>t.id),["ALL","UNASSIGNED","41","42"]);
  page.chooseTeacher(choose(1));
  assert.equal(page.scopedPayload().storeId,"2");
  assert.equal(page.scopedPayload().creatorTeacherId,"UNASSIGNED");
  page.setMode({currentTarget:{dataset:{mode:"manual"}}});
  assert.equal(page.scopedPayload().creatorTeacherId,undefined);
});
