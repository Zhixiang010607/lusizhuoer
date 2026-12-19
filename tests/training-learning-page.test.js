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
  const calls = [], saved = new Map();
  const queue = { allTasks: () => [], resume: async () => {}, subscribe: () => () => {} };
  const wx = {
    showActionSheet: options => options.success({ tapIndex: 1 }),
    getStorageSync: key => saved.get(key), setStorageSync: (key,value) => saved.set(key,value),
    removeStorageSync: key => saved.delete(key),
    navigateTo: o => { calls.push(o.url); page.onHide(); o.success(); }
  };
  const callStaff = async (action, input) => {
    calls.push(action);
    if (action === "listTrainingMaterials") {
      if (!input.kind && opts.list) return opts.list;
      return { materials: [pdf, video] };
    }
    if (action === "getTrainingMaterialAccess") return opts.access || { access: { material: video, url: domain + "v1/storages/object/sign/training-videos/fixture" } };
    if (action === "beginTrainingLocalPdfUpload") {
      const reference = "pg://training-materials/training-materials/2026/local-9-" + input.clientRequestId + ".pdf";
      return { reference, url: domain + "v1/storages/object/upload/sign/" + reference.slice(5) + "?token=fixture" };
    }
    if (action === "confirmTrainingLocalPdfUpload") return { material: pdf };
    throw new Error(action);
  };
  const pages = [];
  const load = name => {
    let page;
    vm.runInNewContext(fs.readFileSync(pageRoot + name + ".js", "utf8"), {
      wx, setTimeout, clearTimeout, setInterval, clearInterval, Page: spec => { page = spec; },
      getCurrentPages: () => pages, getApp: () => ({ globalData }),
      require: mod => mod.endsWith("/api") ? { callStaff } : mod.endsWith("/env") ? { envId: "qa" } :
        mod.endsWith("/session") ? { requireSession: roles => roles.includes(globalData.session.role) && globalData.session } :
        mod.endsWith("upload-queue") ? queue : {}
    });
    page.setData = change => Object.assign(page.data, change);
    pages.push(page);
    page.onLoad(); page.onShow();
    return page;
  };
  const page = load("index");
  return { page, calls, saved, globalData, load };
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
  await ready.page.selectPdfSource();assert(!ready.calls.includes("beginTrainingLocalPdfUpload"));
});
test("HQ folder upload keeps the credential out of routes and storage and publishes once on return",async()=>{
  const h=fixture(); await tick();
  h.page.setData({title:pdf.title});
  await h.page.selectPdfSource();
  assert.equal(h.calls.at(-1),"/pages/training-materials/local-pdf");
  assert.doesNotMatch(JSON.stringify([...h.saved]),/fixture|token|https/);
  const picker=h.load("local-pdf");
  assert(picker.data.src.startsWith("https://lusizhuoer.com/training-picker/index.html#"));
  assert.equal(h.page.takeLocalUpload(h.globalData.session),null);
  h.page.onShow();h.page.onShow();await tick();
  assert.equal(h.calls.filter(a=>a==="confirmTrainingLocalPdfUpload").length,1);
  assert.equal(h.saved.size,0);
  assert.equal(h.page.data.materials[0].id,pdf.id);
});
test("local selection never embeds an upload credential for a different session",async()=>{
  const h=fixture();await tick();
  h.page.setData({title:pdf.title});await h.page.selectPdfSource();
  h.globalData.session={...h.globalData.session,uid:"different"};
  const child=h.load("local-pdf");
  assert.equal(child.data.src,"");
  h.page.onShow();await tick();
  assert(!h.calls.includes("confirmTrainingLocalPdfUpload"));
});
