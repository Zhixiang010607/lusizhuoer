"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const pageRoot = "miniprogram-app/miniprogram/pages/training-materials/";
const id = "training-123456789-test";
const domain = "https://qa.api.tcloudbasegateway.com/";
const video = { id: "71", title: "教学视频", kind: "VIDEO", status: "PUBLISHED", bytes: 90000 };
const pdf = { id: "12", title: "培训文件", kind: "PDF", status: "PUBLISHED", bytes: 8000 };
const tick = () => new Promise(setImmediate);
const tap = kind => ({ currentTarget: { dataset: { kind } } });
const fixture = (opts = {}) => {
  const globalData = { startupReady: true, session: { uid: "qa", staffId: "9", role: opts.role || "hq", loginAt: "a" } };
  const inputs = [], calls = [], saved = opts.saved || new Map();
  const queue = { pdfCover: opts.pdfCover || (() => {}), allTasks: () => [], resume: async () => {}, subscribe: () => () => {} };
  const wx = {
    setVisualEffectOnCapture: opts.capture,
    showToast: () => {}, stopPullDownRefresh: () => calls.push("stopped"),
    navigateBack: () => calls.push("back"), redirectTo: o => calls.push(o.url),
    getStorageSync: key => saved.get(key), setStorageSync: (key,value) => saved.set(key,value),
    removeStorageSync: key => saved.delete(key),
    navigateTo: o => { calls.push(o.url); page.onHide(); o.success?.(); }
  };
  const callStaff = async (action, input) => {
    calls.push(action);
    inputs.push({ action, input });
    if (action === "updateTrainingSettings") return opts.update(input);
    if (action === "listTrainingMaterials") {
      if (typeof opts.list === "function") return opts.list(input);
      if (!input.kind && opts.list) return opts.list;
      return { materials: [pdf, video] };
    }
    if (action === "getTrainingMaterialCovers") return opts.covers(input);
    if (action === "getTrainingMaterialAccess") return opts.access || { access: { material: video, url: domain + "v1/storages/object/sign/training-videos/fixture" } };
    if (action === "beginTrainingLocalPdfUpload") {
      const reference = "pg://training-materials/training-materials/2026/local-9-" + input.clientRequestId + ".pdf";
      return { reference, url: domain + "v1/storages/object/upload/sign/" + reference.slice(5) + "?token=fixture" };
    }
    if (action === "confirmTrainingLocalPdfUpload") return opts.confirmLocal ? opts.confirmLocal(input) : { material: pdf };
    throw new Error(action);
  };
  const pages = [];
  const load = name => {
    let page;
    vm.runInNewContext(fs.readFileSync(pageRoot + name + ".js", "utf8"), {
      wx, setTimeout, clearTimeout, setInterval, clearInterval, ...opts.clock, Page: spec => { page = spec; },
      getCurrentPages: () => pages, getApp: () => ({ globalData }),
      require: mod => mod.endsWith("/api") ? { callStaff } : mod.endsWith("/env") ? { envId: "qa" } :
        mod.endsWith("/session") ? { requireSession: roles => roles.includes(globalData.session.role) && globalData.session } :
        mod.endsWith("upload-queue") ? queue : {}
    });
    page.setData = (change, callback) => {
      for (const [key,value] of Object.entries(change)) {
        if (key.startsWith("covers.")) page.data.covers[key.slice(7)] = value;
        else page.data[key] = value;
      }
      if (opts.covers) callback?.();
    };
    pages.push(page);
    page.onLoad(opts.params); page.onShow();
    return page;
  };
  const page = load("index");
  return { page, calls, inputs, saved, globalData, load, wx, queue, pop: () => pages.pop() };
};
test("switching tabs protects drafts and rejects late PDF list or completion on video tab", async () => {
  let resolve;
  const h = fixture({ list: new Promise(r => { resolve = r; }) });
  const page = h.page;
  page.setData({ title: pdf.title });
  page.switchLearning(tap("VIDEO")); await tick();
  assert.equal(page.data.title, "");
  resolve({ materials: [pdf] }); await tick();
  await page.onUploadQueueEvent({ type:"committed", material:pdf, task:{ownerStaffId:"9"} });
  assert.deepEqual(Array.from(page.data.materials, row=>row.id), ["71"]);
  page.switchLearning(tap("PDF")); await tick();
  assert.equal(page.data.title,pdf.title);
  assert.deepEqual(Array.from(page.data.materials, row=>row.id), ["12"]);
});
test("teacher uses signed video player only, clears on hide and rejects late response after relogin",async()=>{
  let resolve;
  const h=fixture({role:"teacher",access:new Promise(r=>{resolve=r;})});
  h.page.switchLearning(tap("VIDEO"));await tick();
  const first=h.page.openVideo(video);
  h.globalData.session={...h.globalData.session,loginAt:"b"};
  resolve({access:{material:video,url:domain+"v1/storages/object/sign/training-videos/fixture"}});
  await first;assert.equal(h.page.data.player,null);
  const ready=fixture({role:"teacher"});ready.page.switchLearning(tap("VIDEO"));await tick();
  await ready.page.openVideo(video);
  assert.equal(ready.page.data.player.id,video.id);
  ready.page.onHide();assert.equal(ready.page.data.player,null);
  await ready.page.selectLocalPdf();assert(!ready.calls.includes("beginTrainingLocalPdfUpload"));
});
function localReceipt(child, changes = {}) {
  const { clientRequestId, title, settings } = JSON.parse(decodeURIComponent(child.data.src.split("#")[1]));
  return { type: "trainingPdfSubmitted", clientRequestId, title, settings, ...changes };
}
function deliver(child, ...data) {
  child.onPickerMessage({ detail: { data } });
}
test("folder opens without a title, confirmation or publication and only the submitted values can publish", async () => {
  for (const late of [false, true]) {
    const ready = [];
    const h = fixture({ params: { view: "upload" }, pdfCover: (...args) => ready.push(args) });
    await Promise.all([h.page.selectLocalPdf(), h.page.selectLocalPdf()]);
    assert.deepEqual(h.calls, ["beginTrainingLocalPdfUpload", "/pages/training-materials/local-pdf"]);
    assert.equal(h.page.data.settingsSheet, null);
    assert.equal(h.saved.size, 0);
    const picker = h.load("local-pdf");
    assert(picker.data.src.startsWith("https://lusizhuoer.com/training-picker/select.html#"));
    assert.equal(h.page.takeLocalUpload(h.globalData.session), null);
    if (late) h.page.onShow();
    const settings = { teacherVisible: false, partnerVisible: true, watermarkEnabled: false };
    const receipt = localReceipt(picker, { title: pdf.title, settings, reference: "forged", url: "not used" });
    deliver(picker, {}, { ...receipt, clientRequestId: "wrong" }, { ...receipt, settings: {} },
      { ...receipt, title: " " }, { ...receipt, type: "cancelled" });
    assert.equal(h.saved.size, 0);
    assert(!h.calls.includes("confirmTrainingLocalPdfUpload"));
    deliver(picker, receipt, receipt);
    assert.doesNotMatch(JSON.stringify([...h.saved]), /fixture|token|https|forged/);
    h.page.onShow();h.page.onShow();await tick();
    deliver(picker, receipt);
    const confirms = h.inputs.filter(x => x.action === "confirmTrainingLocalPdfUpload");
    assert.equal(confirms.length, 1);
    assert.deepEqual({ ...confirms[0].input.settings }, settings);
    assert.equal(confirms[0].input.title, pdf.title);
    assert.ok(confirms[0].input.reference.endsWith("/local-9-" + receipt.clientRequestId + ".pdf"));
    assert.deepEqual(ready, [[pdf.id, "9", true]]);
    assert.equal(h.saved.size, 0);
    assert.equal(h.calls.at(-1), "back");
    assert(!h.calls.includes("listTrainingMaterials"));
  }
});

test("cancel, hide, old picker callbacks and a changed session never authorize publication", async () => {
  const h = fixture({ params: { view: "upload" } });
  const page = h.page;
  page.setData({ title: "原草稿", selectedFile: { name: "原聊天文件.pdf" } });
  await page.selectLocalPdf();
  const first = h.load("local-pdf");
  h.pop();
  page.onShow();page.onHide();page.onShow();await tick();
  assert.equal(page.data.message, "");
  assert.equal(page.data.title, "原草稿");
  assert.equal(page.data.selectedFile.name, "原聊天文件.pdf");
  await page.selectLocalPdf();
  const second = h.load("local-pdf");
  deliver(first, localReceipt(first));
  const secondReceipt = localReceipt(second);
  h.globalData.session = { ...h.globalData.session, loginAt: "b" };
  deliver(second, secondReceipt);
  second.onShow(); page.onShow(); await tick();
  assert.equal(second.data.src, "");
  assert.equal(h.saved.size, 0);
  assert(!h.calls.includes("confirmTrainingLocalPdfUpload"));
});
test("old pre-selection tickets do not publish on startup and need an explicit retry", async () => {
  const saved = new Map([["training-local-pdf-v1-9", { title: pdf.title, clientRequestId: id,
    reference: "pg://training-materials/training-materials/2026/local-9-" + id + ".pdf" }]]);
  const h = fixture({ saved });
  await tick();
  assert.equal(h.page.data.localRetry, true);
  assert(!h.calls.includes("confirmTrainingLocalPdfUpload"));
  await h.page.finishLocalUpload();
  assert.equal(h.calls.filter(x => x === "confirmTrainingLocalPdfUpload").length, 1);
  assert.equal(h.saved.size, 0);
});

test("local selection never embeds an upload credential for a different session",async()=>{
  const h=fixture({params:{view:"upload"}});await tick();
  h.page.setData({title:pdf.title});await h.page.selectLocalPdf();
  h.globalData.session={...h.globalData.session,uid:"different"};
  const child=h.load("local-pdf");
  assert.equal(child.data.src,"");
  h.page.onShow();await tick();
  assert(!h.calls.includes("confirmTrainingLocalPdfUpload"));
});

const image = "/9j/fixture";
const afterBatch = () => new Promise(resolve => setTimeout(resolve, 80));
test("covers load in small batches and ignore foreign, archived and oversized responses", async () => {
  const requests = [];
  const list = Array.from({length: 16}, (_,i) => ({ ...pdf, id: String(i+1) }));
  list[1].status = "ARCHIVED";
  const h = fixture({ list: { materials: list }, covers: input => {
    requests.push(Array.from(input.materialIds));
    return { covers: [
      ...input.materialIds.map(id => ({id,jpeg:id === "3" ? image.repeat(4096) : image})),
      {id:"2",jpeg:image},{id:"99",jpeg:image}
    ] };
  }});
  await afterBatch();
  assert.deepEqual(requests, [["1","3","4","5","6","7"]]);
  assert.deepEqual(Object.keys(h.page.data.covers), ["m1","m4","m5","m6","m7"]);
  h.page.onReachBottom(); await afterBatch();
  assert.equal(requests[1].length,8);
  assert.equal(h.page.data.covers.m8,"data:image/jpeg;base64," + image);
  h.page.coverError({currentTarget:{dataset:{id:"8"}}});
  assert.equal(h.page.data.covers.m8,"");
  h.page.onHide();
  assert.equal(Object.keys(h.page.data.covers).length,0);
  assert.equal(h.saved.size,0);
  assert(!h.calls.includes("getTrainingMaterialAccess"));
});
test("only HQ starts missing renders, and a late rendering cannot reappear after logout", async () => {
  for (const role of ["hq","teacher"]) {
    let done, renders = 0;
    const h = fixture({role, covers: () => ({covers: [{id:pdf.id,canPrepare:true}]}),
      pdfCover: (key,owner,prepare) => {
        assert.equal(key,pdf.id);assert.equal(owner,"9");
        if (prepare) { renders++; return new Promise(r => {done=r}); }
      }
    });
    await afterBatch();
    assert.equal(renders,role === "hq" ? 1 : 0);
    h.globalData.session = {...h.globalData.session,loginAt:"changed"};
    done?.(image); await tick();
    assert.equal(Object.keys(h.page.data.covers).length,0);
    h.page.onUnload();
  }
});
test("a slow cover response cannot re-enter a hidden page or replace another tab", async () => {
  for(const hide of [true,false]){
    let send;
    const h=fixture({role:"teacher",covers: ({materialIds}) => materialIds.includes(pdf.id)
      ? new Promise(resolve=>{send=resolve}) : {covers:[{id:video.id,jpeg:image}]}});
    await afterBatch();
    if(hide) h.page.onHide();
    else h.page.switchLearning(tap("VIDEO"));
    send({covers:[{id:pdf.id,jpeg:image}]}); await afterBatch();
    assert.equal(h.page.data.covers.m12,undefined);
    if(!hide)assert.equal(h.page.data.covers.m71,"data:image/jpeg;base64,"+image);
    h.page.onUnload();
  }
});
test("cover generation completing during metadata transfer still appears without refreshing", async () => {
  let resolve,respond,job=new Promise(r=>{resolve=r});
  const h=fixture({covers:()=>new Promise(r=>{respond=r}),pdfCover:()=>job});
  await afterBatch(); resolve(image);job=undefined;
  respond({covers:[{id:pdf.id,jpeg:"",canPrepare:false}]}); await tick();
  assert.equal(h.page.data.covers.m12,"data:image/jpeg;base64,"+image);
});

test("video capture protection is scoped to authorized playback and resets on hide, close and error", async () => {
  for (const who of ["hq", "teacher"]) {
    const calls = [];
    const h = fixture({ role: who, capture: o => { calls.push(o.visualEffect); o.success?.(); } });
    h.page.switchLearning(tap("VIDEO")); await tick();
    assert.deepEqual(calls, []);
    for (const stop of [() => h.page.closeVideo(), () => h.page.videoError({currentTarget:{dataset:{id:video.id}}}), () => h.page.onHide()]) {
      await h.page.openVideo(video);
      assert.equal(h.page.data.player.id, video.id);
      assert.deepEqual(calls, ["hidden"]);
      stop();
      assert.deepEqual(calls.splice(0), ["hidden","none"]);
    }
    h.page.onUnload();
    assert.equal(calls.length, 0);
  }
});

test("video cannot reopen on a late capture callback, and unsupported devices can play", async () => {
  const calls = [];
  let release;
  const h = fixture({ capture: o => { calls.push(o.visualEffect); if (o.visualEffect === "hidden") release = o.success; } });
  h.page.switchLearning(tap("VIDEO")); await tick();
  const pending = h.page.openVideo(video); await tick();
  assert.equal(h.page.data.player, null);
  h.page.onUnload(); release(); await pending;
  assert.deepEqual(calls, ["hidden","none"]);
  assert.equal(h.page.data.player, null);
  const fallback = fixture({ capture: o => o.fail() });
  fallback.page.switchLearning(tap("VIDEO")); await tick();
  await fallback.page.openVideo(video);
  assert.equal(fallback.page.data.player.id, video.id);
  fallback.page.onUnload();
});

for (const kind of ["PDF", "VIDEO"]) test(kind + " viewer updates the local watermark once a minute, stops on hide and account change",async()=>{
  let now = Date.UTC(2026,11,20,15,59,25), timer, redraws = 0;
  const clock = {
    Date: class extends Date { static now() { return now; } },
    setTimeout(fn, ms) { assert.equal(timer, undefined); return timer = { fn, ms }; },
    clearTimeout(t) { if (t === timer) timer = undefined; }
  };
  const {page,globalData,calls} = fixture({role:"teacher",clock});
  Object.assign(globalData.session,{staffName:"测试老师",staffCode:"TCH021"});
  if (kind === "VIDEO") page.switchLearning(tap(kind));
  await tick();
  if (kind === "PDF") page._reader = {refreshMark(){redraws++;},close(){}};
  const startCalls = calls.length;
  const advance = () => {
    assert.equal(timer.ms, 60000);
    const next = timer.fn;
    timer = undefined;
    now += 60000;
    next();
  };
  page.startMark(kind);
  assert.equal(page.data.mark.name,"测试老师");
  assert.equal(page.data.mark.code,"TCH021");
  assert.equal(page.data.mark.time,"2026-12-20 23:59:25");
  advance();
  assert.equal(page.data.mark.time,"2026-12-21 00:00:25");
  assert.equal(page.data.mark.position,kind === "PDF" ? 1 : 0);
  assert.equal(redraws,kind === "PDF"?2:0);
  assert.equal(calls.length,startCalls);
  page.onHide();
  assert.equal(timer,undefined);
  assert.equal(page.data.mark,null);
  page.onShow(); await tick();
  page.startMark(kind);
  globalData.session = {...globalData.session,loginAt:"changed"};
  advance();
  assert.equal(timer,undefined);
  assert.equal(page.data.mark,null);
});

const control = (key, value) => ({currentTarget:{dataset:{[key]:value}}});
const plain = value => JSON.parse(JSON.stringify(value));
const allOn = {teacherVisible:true,partnerVisible:true,watermarkEnabled:true};
for (const role of ["teacher","store","distributor"]) {
  test(role+" cannot enter upload or edit by URL; hide, return and late search cannot restore withdrawn titles", async()=>{
    let answer;
    const options={role,params:{view:"upload"},list:()=>new Promise(done=>{answer=done})};
    const h=fixture(options),p=h.page;
    assert.equal(p.data.uploadMode,false);
    p.openUpload();await p.selectLocalPdf();await p.uploadPdf();
    assert.deepEqual(h.calls,["listTrainingMaterials"]);
    p.onHide(); options.list=()=>({materials:[pdf]});p.onShow();await tick();
    assert.equal(p.data.materials[0].id,pdf.id);
    answer({materials:[{...pdf,title:"old"}]});await tick();
    assert.equal(p.data.materials[0].title,pdf.title);
    p.editSettings(control("id",pdf.id));assert.equal(p.data.settingsSheet,null);
    p.setData({covers:{m12:"old"}});
    p.onHide();assert.equal(p.data.materials.length,0);assert.deepEqual(plain(p.data.covers),{});
    options.list=()=>({materials:[]});p.onShow();await tick();
    assert.equal(p.data.materials.length,0);assert.equal(p.data.loading,false);
    options.list=async()=>{throw Error("network");};
    await p.onPullDownRefresh();assert.equal(h.calls.at(-1),"stopped");assert.equal(p.data.error,true);
    assert.equal(p.data.materials.length,0);
  });
}
test("HQ uses a separate upload stack entry per media type, tap twice opens once, lists are never fetched there",async()=>{
  for (const kind of ["PDF","VIDEO"]) {
    const h=fixture({params:{kind}});await tick();
    h.page.openUpload();h.page.openUpload();
    assert.deepEqual(h.calls,["listTrainingMaterials","/pages/training-materials/index?view=upload&kind="+kind]);
    const upload=fixture({params:{view:"upload",kind}});
    assert.equal(upload.page.data.uploadMode,true);
    assert.deepEqual(plain(upload.page.data.publishSettings),allOn);
    upload.page.changeSetting(control("key","watermarkEnabled"));
    upload.page.onHide();upload.page.onShow();await tick();
    assert.equal(upload.page.data.publishSettings.watermarkEnabled,false);
    assert.equal(upload.calls.length,0);
    upload.page.returnToLibrary();upload.page.returnToLibrary();
    assert.deepEqual(upload.calls,["/pages/training-materials/index?kind="+kind]);
  }
});
test("each published item edits independently; duplicate taps save once and conflicting changes refresh",async()=>{
  let finish;
  const first={...pdf,settings:{...allOn},settingsVersion:1};
  const second={...first,id:"19"};
  const options={list:()=>({materials:[first,second]}),update:input=>new Promise(done=>{finish=()=>done({...input,settingsVersion:2})})};
  const h=fixture(options),p=h.page;await tick();
  p.editSettings(control("id",pdf.id));
  for(const key of Object.keys(allOn))p.changeSetting(control("key",key));
  assert.deepEqual(plain(p.data.materials[0].settings),allOn);
  const save=p.saveSettings();await p.saveSettings();
  assert.equal(h.calls.filter(x=>x==="updateTrainingSettings").length,1);
  first.settings=plain(p.data.settingsSheet.settings);first.settingsVersion=2;first.watermarkEnabled=false;
  finish();await save;await tick();
  assert.equal(p.data.materials[0].audienceLabel,"仅总部可见");
  assert.equal(p.data.materials[0].watermarkEnabled,false);
  assert.deepEqual(plain(p.data.materials[1].settings),allOn);
  p.editSettings(control("id",pdf.id));
  options.update=async()=>{throw Object.assign(Error(),{code:"TRAINING_SETTINGS_CONFLICT"})};
  first.settingsVersion=3;first.settings={...allOn};first.watermarkEnabled=true;
  await p.saveSettings();await tick();
  assert.equal(p.data.settingsSheet,null);assert.equal(p.data.materials[0].settingsVersion,3);
  assert.equal(p.data.materials[0].audienceLabel,"全部可见");
  assert.match(p.data.message,/已被修改/);
});
test("new search wins over a late result, account change clears all titles and upload controls",async()=>{
  let pending;
  const h=fixture({list:({keyword})=>keyword?{materials:[pdf]}:new Promise(done=>{pending=done})});
  const p=h.page;p.inputKeyword({detail:{value:"培训"}});p.searchByTitle();await tick();
  pending({materials:[]});await tick();assert.equal(p.data.materials[0].id,pdf.id);
  h.globalData.session={...h.globalData.session,uid:"new"};p.onShow();
  assert.equal(p.data.materials.length,0);assert.equal(p.data.isHq,false);
});
test("video uses fresh watermark settings independently of the list",async()=>{
  const h=fixture({role:"store",params:{kind:"VIDEO"},access:{access:{material:{...video,watermarkEnabled:false},url:domain+"v1/storages/object/sign/training-videos/qa"}}});
  await tick();await h.page.openVideo(video);
  assert.equal(h.page.data.mark,null);assert.equal(h.page.data.player.id,video.id);
  h.page.onHide();assert.equal(h.page.data.player,null);
});

test("local picker failure returns to the same PDF draft, safely switching to chat with every audience and watermark combination", async () => {
  for (let mask = 0; mask < 8; mask++) {
    const expected = { teacherVisible: !!(mask & 1), partnerVisible: !!(mask & 2), watermarkEnabled: !!(mask & 4) };
    const h = fixture({
      params: { view: "upload" },
      confirmLocal() { throw Object.assign(new Error(), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); }
    });
    const page = h.page;
    await tick();
    page.setData({ title: pdf.title });
    for (const [key, enabled] of Object.entries(expected)) {
      if (!enabled) page.changeSetting({ currentTarget: { dataset: { key } } });
    }
    await Promise.all([page.selectLocalPdf(), page.selectLocalPdf()]);
    const child = h.load("local-pdf");
    const receipt = localReceipt(child);
    assert.deepEqual(receipt.settings, expected);
    child.onPickerError();
    deliver(child, receipt);
    assert.equal(child.data.failed, true);
    assert.equal(child.data.src, "");
    page.onShow();
    page.onShow();
    await tick();
    assert.equal(h.saved.size, 0);
    assert.equal(h.calls.filter(x => x === "beginTrainingLocalPdfUpload").length, 1);
    assert.equal(h.calls.filter(x => x === "confirmTrainingLocalPdfUpload").length, 0);
    assert.equal(page.data.message, "");
    assert.equal(h.calls.includes("back"), false);
    assert.equal(page.data.busy, false);
    assert.equal(page.data.localRetry, false);
    assert.equal(page.data.title, pdf.title);
    assert.deepEqual({ ...page.data.publishSettings }, expected);
    const tasks = [];
    h.queue.enqueue = task => tasks.push(task);
    h.wx.env = { USER_DATA_PATH: "/fixture" };
    h.wx.chooseMessageFile = opts => opts.success({ tempFiles: [{ path: "/chat/pick.pdf", name: "课件.PDF", size: pdf.bytes }] });
    h.wx.getFileSystemManager = () => ({
      copyFile: opts => opts.success(),
      stat: opts => opts.success({ stats: { size: pdf.bytes } })
    });
    await page.choosePdf();
    await Promise.all([page.uploadPdf(), page.uploadPdf()]);
    assert.equal(tasks.length, 1);
    assert.deepEqual({ ...tasks[0].settings }, expected);
    assert.equal(tasks[0].title, pdf.title);
    assert.equal(tasks[0].originalName, "课件.PDF");
    assert.notEqual(tasks[0].clientRequestId, h.inputs.find(x => x.action === "beginTrainingLocalPdfUpload").input.clientRequestId);
    assert.equal(h.calls.filter(x => x === "back").length, 1);
    page.onUnload();
  }
});

test("local picker recovery reuses the exact ticket reference and settings after a lost response", async () => {
  let attempts = 0;
  const h = fixture({
    params: { view: "upload" },
    confirmLocal() {
      if (++attempts === 1) throw new Error("timeout");
      return { material: pdf };
    }
  });
  h.page.setData({ title: pdf.title });
  h.page.changeSetting({ currentTarget: { dataset: { key: "partnerVisible" } } });
  await h.page.selectLocalPdf();
  const child = h.load("local-pdf");
  deliver(child, localReceipt(child));
  h.page.onShow();
  await tick();
  assert.equal(h.page.data.localRetry, true);
  assert.equal(h.saved.size, 1);
  await Promise.all([h.page.finishLocalUpload(), h.page.finishLocalUpload()]);
  const confirms = h.inputs.filter(x => x.action === "confirmTrainingLocalPdfUpload");
  assert.equal(confirms.length, 2);
  assert.deepEqual(confirms[1].input, confirms[0].input);
  assert.equal(confirms[1].input.settings.partnerVisible, false);
  assert.equal(h.saved.size, 0);
  assert.equal(h.calls.filter(x => x === "back").length, 1);
  h.page.onUnload();
});

test("only the training view opts into rotation, with the video mark above the lower-right controls", () => {
  const read = file => fs.readFileSync(pageRoot + file, "utf8");
  assert.equal(JSON.parse(read("index.json")).pageOrientation, "auto");
  assert.notEqual(JSON.parse(read("../../app.json")).window.pageOrientation, "auto");
  assert.match(read("index.wxss"), /\.video-mark \{ right: \d+px; bottom: 5\dpx;/);
  assert.doesNotMatch(read("index.wxml"), /mark-\{\{mark\.position/);
});
test("rotating a playing video resizes in place and restores portrait mode without refreshing access or marks", async () => {
  const landscape = {size:{windowWidth:874,windowHeight:330}};
  const portrait = {size:{windowWidth:402,windowHeight:778}};
  for (const role of ["teacher","hq","distributor","store"]) {
    const h = fixture({ role, params:{ kind:"VIDEO" } });
    const page = h.page;
    await tick();
    h.wx.getWindowInfo = () => portrait.size;
    await page.openVideo(video);
    const { player, mark } = page.data;
    assert.ok(player && mark);
    const before = h.calls.length;
    page.onResize(landscape);
    assert.equal(page.data.expanded,true);
    page.expandVideo();
    page.onResize(landscape);
    assert.equal(page.data.expanded,false);
    page.onResize(portrait);
    assert.equal(page.data.expanded,false);
    page.expandVideo();
    page.onResize(landscape);
    page.onResize(portrait);
    assert.equal(page.data.expanded,true);
    assert.equal(page.data.player,player);
    assert.equal(page.data.mark,mark);
    assert.equal(h.calls.length,before);
    page.closeVideo();
    h.wx.getWindowInfo = () => landscape.size;
    await page.openVideo(video);
    assert.equal(page.data.expanded,true);
    page.onResize(portrait);
    assert.equal(page.data.expanded,false);
    h.globalData.session = {...h.globalData.session,loginAt:"changed"};
    page.onResize(landscape);
    assert.equal(page.data.player,null);
    assert.equal(page.data.mark,null);
    page.onHide();
    page.onResize(landscape);
    assert.equal(page.data.expanded,false);
    page.onUnload();
  }
});
test("only a submitted local file is recovered on restart, and a confirmed incomplete result stops retries",async()=>{
  const h = fixture({params:{view:"upload"}});
  await h.page.selectLocalPdf();
  const child = h.load("local-pdf");
  deliver(child,localReceipt(child,{title:pdf.title}));
  assert.equal(h.saved.size,1);
  h.page.onUnload();
  const resumed = fixture({saved:h.saved, confirmLocal:()=>{throw Object.assign(new Error(),{code:"TRAINING_MATERIAL_UPLOAD_INCOMPLETE"});}});
  await tick();
  assert.match(resumed.page.data.message,/未收到完整 PDF/);
  assert.equal(h.saved.size,0);
  resumed.page.onHide();resumed.page.onShow();await tick();
  assert.equal(resumed.calls.filter(x=>x==="confirmTrainingLocalPdfUpload").length,1);
  resumed.page.onUnload();
});
test("letterbox and pillarbox edges place the watermark on the picture; stale geometry cannot move it",async()=>{
  const {page} = fixture({role:"teacher",params:{kind:"VIDEO"}});
  await tick();await page.openVideo(video);
  const reads = [];
  page.setData=(patch,callback)=>{Object.assign(page.data,patch);callback?.();};
  page.createSelectorQuery=()=>({
    select(selector){assert.equal(selector,".training-video");return this;},
    boundingClientRect(){return this;},exec(callback){reads.push(callback);}
  });
  const metadata=(width,height,id=video.id)=>page.videoMetadata({currentTarget:{dataset:{id}},detail:{width,height}});
  metadata(640,360,"retired");
  metadata(0,0);
  assert.equal(reads.length,0);
  metadata(640,360);
  reads.shift()([{width:390,height:669}]);
  assert.equal(page.data.videoMarkStyle,"right:12px;bottom:237px;max-width:366px;");
  metadata(640,360);
  metadata(360,640);
  assert.equal(page.data.portraitVideo,true);
  reads.pop()([{width:812,height:320}]);
  assert.equal(page.data.videoMarkStyle,"right:328px;bottom:52px;max-width:156px;");
  reads.pop()([{width:390,height:669}]);
  assert.equal(page.data.videoMarkStyle,"right:328px;bottom:52px;max-width:156px;");
  metadata(640,360);
  page.onHide();
  reads.shift()([{width:390,height:669}]);
  assert.equal(page.data.videoMarkStyle,"");
  page.onUnload();
});
test("a list restored after backing out of pending confirmation resumes only the submitted request",async()=>{
  const saved=new Map();
  const library=fixture({saved});await tick();library.page.openUpload();
  const upload=fixture({saved,params:{view:"upload"}});
  await upload.page.selectLocalPdf();
  const picker=upload.load("local-pdf");
  const receipt=localReceipt(picker,{title:pdf.title});
  deliver(picker,receipt);upload.page.onUnload();
  library.page.onShow();library.page.onShow();await tick();
  const calls=library.inputs.filter(x=>x.action==="confirmTrainingLocalPdfUpload");
  assert.equal(calls.length,1);
  assert.equal(calls[0].input.clientRequestId,receipt.clientRequestId);
  assert.equal(saved.size,0);
  library.page.onUnload();
});

test("viewer tools hide after three seconds of playback, taps rearm, pause and end keep controls visible", async () => {
  for (const role of ["hq", "teacher", "store", "distributor"]) {
    const timers = new Map();
    const h = fixture({role, params:{kind:"VIDEO"}, clock:{
      setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
      clearTimeout(fn) { timers.delete(fn); }
    }});
    const p = h.page;
    await tick();
    await p.openVideo(video);
    const event = (type, show, id=video.id) => p.showVideoTools({type, detail:{show}, currentTarget:{dataset:{id}}});
    const pending = () => [...timers].filter(([,delay]) => delay === 3000).map(([fn])=>fn);
    const expire = () => {
      const [fn] = pending();
      assert.equal(pending().length, 1);
      timers.delete(fn);
      fn();
    };
    const {player, mark} = p.data, count = h.calls.length;
    event("play");
    const stale = pending()[0];
    event("tap");
    stale();
    assert.equal(p.data.videoTools,true);
    expire();
    assert.equal(p.data.videoTools,false);
    event("controlstoggle", false);
    event("pause", true, "different");
    assert.equal(p.data.videoTools,false);
    event("controlstoggle", true);
    assert.equal(p.data.videoTools,true);
    expire();
    for (const type of ["pause","ended"]) {
      event(type);
      assert.equal(p.data.videoTools,true);
      assert.equal(pending().length,0);
      event("play");
      expire();
    }
    event("tap");
    p.expandVideo();
    assert.equal(pending().length,1);
    await p.onPullDownRefresh();
    assert.equal(p.data.player,player);
    assert.equal(p.data.mark,mark);
    assert.deepEqual(h.calls.slice(count),["stopped"]);
    const last = pending()[0];
    p.leaveViewer();
    assert.equal(p.data.player,null);
    assert.equal(p.data.mark,null);
    assert.equal(pending().length,0);
    await p.openVideo(video);
    last();
    assert.equal(p.data.videoTools,true);
    event("play");
    await p.openMaterial({currentTarget:{dataset:{id:video.id}}});
    assert.equal(p.data.player,null);
    assert.equal(pending().length,0);
    p.onUnload();
  }
});

test("video tools cannot reopen on identity change, hide or unload", async () => {
  for (const mode of ["account","hide","unload"]) {
    const h = fixture({params:{kind:"VIDEO"}});
    await tick();
    const p=h.page, event={type:"play",currentTarget:{dataset:{id:video.id}}};
    await p.openVideo(video);
    p.showVideoTools(event);
    assert.ok(p._toolsTimer);
    if (mode === "account") h.globalData.session={...h.globalData.session,loginAt:"different"};
    else if (mode === "hide") p.onHide();
    else p.onUnload();
    p.showVideoTools(event);
    assert.equal(p._toolsTimer,null);
    if (mode !== "unload") assert.equal(p.data.player,null);
  }
});
