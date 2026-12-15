"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const root = path.join(__dirname, "../miniprogram-app/miniprogram");
const read = name => fs.readFileSync(path.join(root, name), "utf8");
const pickerPath = "/components/profile-photo-picker/index";
const setData = function (patch) { Object.assign(this.data, patch); };

test("only customer and teacher profile editors register the album picker", () => {
  const registered = [], embedded = [];
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (file.endsWith(".json") && read(file).includes(pickerPath)) registered.push(file);
    if (file.endsWith(".wxml") && read(file).includes("<profile-photo-picker")) embedded.push(file);
  }
  const pages = ["customer-face", "teacher-detail", "teacher-face"].map(p => "pages/" + p + "/index");
  assert.deepEqual(registered.sort(), pages.map(p => p + ".json"));
  assert.deepEqual(embedded.sort(), pages.map(p => p + ".wxml"));
  for (const page of ["attendance", "verification", "customer-create"]) {
    const base = "pages/" + page + "/index";
    const component = JSON.parse(read(base + ".json")).usingComponents["camera-capture"];
    assert.equal(component, page === "verification" ? "/components/verification-camera-capture/index" : "/components/camera-capture/index");
    for (const file of [base, component]) {
      assert.doesNotMatch(read(file + ".js"), /chooseImage|["']album["']|profile-photo-picker/);
      assert.doesNotMatch(read(file + ".wxml"), /相册|profile-photo-picker/);
    }
    assert.match(read(component + ".js"), /sourceType:\s*\["camera"\]/);
  }
  assert.match(read("pages/attendance/index.wxml"), /<camera-capture id="attendanceCamera"[^>]+photo-only="\{\{true\}\}"/);
});

function picker({ fallback = false } = {}) {
  let definition;
  const calls = [], events = [], files = new Map([["/selected", "YWxidW0="], ["/onsite", "Y2FtZXJh"]]);
  const wx = {
    chooseMedia: opt => calls.push(opt),
    getImageInfo: opt => opt.success({ width: 640, height: 800, type: "jpeg" }),
    getFileSystemManager: () => ({
      getFileInfo: opt => opt.success({ size: files.has(opt.filePath) ? 5 : 0 }),
      readFile: opt => opt.success({ data: files.get(opt.filePath) })
    })
  };
  if (!fallback) wx.chooseImage = opt => calls.push(opt);
  const service = { exports: {} };
  vm.runInNewContext(read("services/customer-capture-photo.js"), { module: service, wx, setTimeout, clearTimeout });
  vm.runInNewContext(read(pickerPath + ".js"), {
    Component: d => { definition = d; }, wx,
    require(name) { assert.equal(name, "../../services/customer-capture-photo"); return service.exports; }
  });
  const c = { ...definition.methods, data: { ...definition.data }, properties: { locked: false }, setData,
    triggerEvent(name, event) { events.push([name, event.ready ?? event.busy]); } };
  return { c, calls, events, detach: () => definition.lifetimes.detached.call(c) };
}

test("both profile photo sources prepare one image locally and never put photo bytes in view data", async () => {
  const { c, calls, events } = picker();
  const album = c.chooseAlbum();
  assert.equal(calls[0].sourceType.join(), "album");
  assert.equal(calls[0].count, 1);
  assert.equal(calls[0].sizeType.join(), "original");
  calls[0].success({ tempFilePaths: ["/selected"] });
  await album;
  assert.equal(c.getCapture().imageBase64, "data:image/jpeg;base64,YWxidW0=");
  assert.ok(!JSON.stringify(c.data).includes("YWxidW0="));
  assert.deepEqual(events, [["choosing", true], ["change", true], ["choosing", false]]);
  const camera = c.takePhoto();
  assert.equal(c.getCapture(), null);
  assert.equal(calls[1].sourceType.join(), "camera");
  assert.equal(calls[1].camera, "front");
  calls[1].success({ tempFiles: [{ tempFilePath: "/onsite" }] });
  await camera;
  assert.equal(c.getCapture().imageBase64, "data:image/jpeg;base64,Y2FtZXJh");
  c.clearPreview();
  assert.equal(c.getCapture(), null);
  assert.deepEqual(events.at(-1), ["change", false]);
});

test("cancel, unreadable image and duplicate taps leave the earlier selection intact", async () => {
  const { c, calls, events } = picker({ fallback: true });
  let task = c.chooseAlbum();
  assert.equal(calls[0].sourceType.join(), "album");
  assert.equal(calls[0].mediaType.join(), "image");
  calls[0].success({ tempFiles: [{ tempFilePath: "/selected" }] });
  await task;
  const saved = c.getCapture();
  task = c.chooseAlbum();
  await c.takePhoto();
  c.clearPreview();
  assert.equal(calls.length, 2);
  calls[1].fail({ errMsg: "chooseMedia:fail cancel" });
  await task;
  assert.equal(c.data.error, "");
  assert.equal(c.getCapture(), saved);
  task = c.chooseAlbum();
  calls[2].success({ tempFiles: [{ tempFilePath: "/invalid" }] });
  await task;
  assert.match(c.data.error, /照片处理失败/);
  assert.equal(c.getCapture(), saved);
  assert.equal(events.filter(([name]) => name === "change").length, 1);
});

test("locked or unmounted profile pickers cannot accept delayed album results", async () => {
  const { c, calls, events, detach } = picker();
  const task = c.chooseAlbum();
  c.properties.locked = true;
  calls[0].success({ tempFilePaths: ["/selected"] });
  await task;
  await c.chooseAlbum();
  await c.takePhoto();
  assert.equal(calls.length, 1);
  c.properties.locked = false;
  const late = c.chooseAlbum();
  detach();
  calls[1].success({ tempFilePaths: ["/selected"] });
  await late;
  assert.equal(c.getCapture(), null);
  assert.ok(!events.some(([type]) => type === "change"));
});

function editor(page) {
  let definition, response, beforeConfirm, readResponse;
  const storage = new Map(), requests = [], previous = {};
  const api = {
    callFace: async (action, event) => {
      if (action === "getCustomerFaceProfile") return readResponse ? readResponse(event) : { customerCode: event.customerCode, faceVersion: "v1", hasProfilePhoto: true };
      requests.push({ action, ...event });
      return response ? response(event) : { completed: true, customerCode: event.customerCode };
    },
    callTeacherCreate: async event => {
      if (event.action === "getTeacherFaceProfile") return readResponse ? readResponse(event) : { teacherId: event.teacherId, enrolled: true };
      requests.push(event);
      return response ? response(event) : { attendanceFaceEnrolled: true, teacherId: event.teacherId };
    }
  };
  vm.runInNewContext(read("pages/" + page + "/index.js"), {
    Page: d => { definition = d; }, setTimeout: () => 1, clearTimeout() {}, getCurrentPages: () => [previous, {}],
    wx: { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value),
      removeStorageSync: key => storage.delete(key),
      showModal(opts) { beforeConfirm?.(); opts.success({ confirm: true }); } },
    require(name) {
      if (name.endsWith("/save-result")) return require("../miniprogram-app/miniprogram/services/save-result");
      if (name.endsWith("/session")) return { requireSession: roles => roles.includes("hq") ? { uid: "fixture" } : null };
      if (name.endsWith("/query-tools")) return { displayDateTimeAny: () => "" };
      if (name.endsWith("/api")) return api;
      return {};
    }
  });
  const p = { ...definition, data: { ...definition.data }, setData, showFaceResultToast() {} };
  const { c, calls } = picker();
  const customer = page === "customer-face";
  p.selectComponent = id => {
    assert.equal(id, customer ? "#customerFaceCamera" : "#attendance-face-capture");
    return c;
  };
  c.triggerEvent = (name, detail) => {
    const method = name === "change" ? (customer ? "captureChanged" : "faceCaptureChange") : (customer ? "choosing" : "faceChoosing");
    p[method]({ detail });
  };
  return {
    p, storage, requests, previous, c, calls,
    async select() {
      const task = c.chooseAlbum();
      calls.at(-1).success({ tempFilePaths: ["/selected"] });
      await task;
    },
    consent() { p[customer ? "consentChanged" : "faceConsentChange"]({ detail: { value: ["consent"] } }); },
    read(fn) { readResponse = fn; }, respond(fn) { response = fn; }, beforeConfirm(fn) { beforeConfirm = fn; }
  };
}

test("customer replacement requires consent for the selected image and preserves the face version", async () => {
  const h = editor("customer-face");
  await h.p.onLoad({ customerCode: "fixture-customer" });
  await h.select();
  await h.p.save();
  assert.equal(h.requests.length, 0);
  h.consent();
  const picking = h.c.chooseAlbum();
  await h.p.save();
  h.calls.at(-1).fail({ errMsg: "chooseImage:fail cancel" });
  await picking;
  assert.equal(h.p.data.consent, true);
  assert.equal(h.requests.length, 0);
  await h.select();
  assert.equal(h.p.data.consent, false);
  h.consent();
  await Promise.all([h.p.save(), h.p.save()]);
  assert.equal(h.requests.length, 1);
  const req = h.requests[0];
  assert.equal(req.action, "saveCustomerFacePhoto");
  assert.equal(req.expectedFaceVersion, "v1");
  assert.equal(req.customerCode, "fixture-customer");
  assert.equal(req.consent, true);
  assert.equal(req.imageBase64, "data:image/jpeg;base64,YWxidW0=");
  assert.equal(h.storage.size, 0);
  assert.equal(h.previous._photoNeedsRefresh, true);
  assert.equal(h.c.getCapture(), null);
});

test("liveness rejection leaves original customer photo in place and permits a different image", async () => {
  const h = editor("customer-face");
  await h.p.onLoad({ customerCode: "fixture-customer" });
  await h.select();
  h.consent();
  h.respond(() => { throw Object.assign(new Error("活体检测未通过"), { code: "LIVENESS_FAILED" }); });
  await h.p.save();
  assert.equal(h.p.data.hasProfilePhoto, true);
  assert.equal(h.p.data.pending, false);
  assert.match(h.p.data.message, /活体检测未通过/);
  assert.equal(h.previous._photoNeedsRefresh, undefined);
  const retake = h.c.takePhoto();
  h.calls.at(-1).success({ tempFiles: [{ tempFilePath: "/onsite" }] });
  await retake;
  assert.equal(h.p.data.consent, false);
  h.consent();
  h.respond(null);
  await h.p.save();
  assert.notEqual(h.requests[1].clientRequestId, h.requests[0].clientRequestId);
  assert.notEqual(h.requests[1].imageBase64, h.requests[0].imageBase64);
  assert.equal(h.previous._photoNeedsRefresh, true);
});

test("customer save reads a delayed receipt without a second tap or a second photo write", async () => {
  const h = editor("customer-face");
  await h.p.onLoad({ customerCode: "fixture-customer" });
  await h.select();
  h.consent();
  h.respond(() => { throw Object.assign(new Error("timeout"), { submissionUncertain: true }); });
  const lookups=[];
  h.read(event => {
    lookups.push(event);
    return { customerCode: event.customerCode, faceVersion: "v2", hasProfilePhoto: true, requestCompleted: lookups.length === 2 };
  });
  await h.p.save();
  assert.equal(h.requests.length, 1);
  assert.equal(lookups.length, 2);
  for (const request of lookups) {
    assert.equal(request.clientRequestId, h.requests[0].clientRequestId);
    assert.equal(request.imageBase64, undefined);
  }
  assert.equal(h.p.data.pending, false);
  assert.equal(h.p.data.message, "照片已保存");
  assert.equal(h.previous._photoNeedsRefresh, true);
  assert.equal(h.storage.size, 0);
});

test("offline customer photo save preserves only the receipt ID and resumes on return", async () => {
  const h = editor("customer-face");
  await h.p.onLoad({ customerCode: "fixture-customer" });
  await h.select();
  h.consent();
  h.respond(() => { throw Object.assign(new Error("timeout"), { submissionUncertain: true }); });
  h.read(() => { throw new Error("offline"); });
  await h.p.save();
  assert.equal(h.p.data.pending, true);
  assert.deepEqual([...h.storage.values()], [h.requests[0].clientRequestId]);
  await h.p.save();
  assert.equal(h.requests.length, 1);
  h.read(e => ({ customerCode:e.customerCode, faceVersion:"v2", requestCompleted:true, hasProfilePhoto:true }));
  await h.p.onShow();
  assert.equal(h.p.data.pending,false);
  assert.equal(h.p.data.error,false);
  assert.equal(h.storage.size,0);
});

test("HQ teacher photo update is limited to an active teacher and never submits an attendance record", async () => {
  const h = editor("teacher-detail");
  h.p.setData({ teacherId: "8", profile: { name: "示例老师" }, activeSection: "basic" });
  await h.select();
  await h.p.replaceAttendanceFace();
  h.consent();
  h.p.data.teamScope = true;
  await h.p.replaceAttendanceFace();
  h.p.data.teamScope = false;
  h.p.data.profile.archived = true;
  await h.p.replaceAttendanceFace();
  h.p.data.profile.archived = false;
  h.beforeConfirm(() => { h.p.data.teacherId = "9"; });
  await h.p.replaceAttendanceFace();
  h.p.data.teacherId = "8";
  assert.equal(h.requests.length, 0);
  h.beforeConfirm(null);
  await h.p.replaceAttendanceFace();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].action, "replaceTeacherAttendanceFace");
  assert.equal(h.requests[0].teacherId, "8");
  assert.equal(h.requests[0].imageBase64, "data:image/jpeg;base64,YWxidW0=");
  assert.equal(h.p.data.faceConsent, false);
  assert.equal(h.c.getCapture(), null);
});

test("HQ teacher photo uses only the matching receipt after a lost response", async () => {
  const h = editor("teacher-detail");
  h.p.setData({ teacherId: "8", profile: { name: "示例老师" } });
  await h.select();
  h.consent();
  const reads=[];
  h.respond(() => { throw Object.assign(new Error("timeout"), { submissionUncertain: true }); });
  h.read(event => {
    reads.push(event);
    return { teacherId: reads.length === 1 ? "9" : "8", enrolled: true, requestCompleted: true };
  });
  await Promise.all([h.p.replaceAttendanceFace(), h.p.replaceAttendanceFace()]);
  assert.equal(h.requests.length, 1);
  assert.equal(reads.length, 2);
  assert.equal(h.storage.size, 0);
  for (const event of reads) {
    assert.equal(event.teacherId, "8");
    assert.equal(event.clientRequestId, h.requests[0].clientRequestId);
    assert.equal(event.imageBase64, undefined);
  }
  assert.equal(h.p.data.faceProfile.teacherId, "8");
  assert.equal(h.p.data.message, "照片已保存");
  assert.equal(h.p.data.faceConsent, false);
  assert.equal(h.c.getCapture(), null);
});

test("HQ rejected teacher photo reports failure and a new photo receives a fresh request ID", async () => {
  const h = editor("teacher-detail");
  h.p.setData({ teacherId: "8", profile: { name: "示例老师" } });
  await h.select();
  h.consent();
  h.respond(() => { throw Object.assign(new Error("照片检测未通过"), { code: "LIVENESS_FAILED" }); });
  await h.p.replaceAttendanceFace();
  assert.equal(h.storage.size, 0);
  assert.equal(h.p.data.message,"照片检测未通过");
  assert.equal(h.p.data.error,true);
  await h.select();
  await h.p.replaceAttendanceFace();
  assert.equal(h.requests.length,1);
  h.respond(null);
  h.consent();
  await h.p.replaceAttendanceFace();
  assert.notEqual(h.requests[0].clientRequestId,h.requests[1].clientRequestId);
  assert.equal(h.p.data.error,false);
});

test("a customer archived while selecting a photo cannot submit again or see a false success", async () => {
  const h = editor("customer-face");
  await h.p.onLoad({ customerCode: "fixture-customer" });
  await h.select();
  h.consent();
  h.respond(() => { throw Object.assign(new Error("非活跃状态，无法修改"), { code: "CUSTOMER_INACTIVE" }); });
  await h.p.save();
  assert.equal(h.p.data.message, "非活跃状态，无法修改");
  assert.equal(h.p.data.error, true);
  assert.equal(h.p.data.profileLoaded, false);
  assert.equal(h.storage.size, 0);
  assert.equal(h.c.getCapture(), null);
  await h.p.save();
  assert.equal(h.requests.length, 1);
});

test("concurrent photo change reloads the current version and discards the stale draft", async () => {
  const h = editor("customer-face");
  await h.p.onLoad({ customerCode: "fixture-customer" });
  await h.select();
  h.consent();
  h.respond(() => { throw Object.assign(new Error("changed"), { code: "FACE_PROFILE_CHANGED" }); });
  h.read(e => ({ customerCode:e.customerCode, faceVersion:"v2", hasProfilePhoto:true }));
  await h.p.save();
  assert.equal(h.p.data.error, true);
  assert.equal(h.storage.size, 0);
  assert.equal(h.c.getCapture(), null);
  assert.equal(h.p.data.consent, false);
  assert.equal(h.requests.length, 1);
  await h.select();
  h.consent();
  h.respond(null);
  await h.p.save();
  assert.equal(h.requests[1].expectedFaceVersion, "v2");
});

test("missing customer receipts preserve the photo and request until completion without another write", async () => {
  const h = editor("customer-face");
  await h.p.onLoad({ customerCode: "fixture-customer" });
  await h.select(); h.consent();
  const photo = h.c.getCapture();
  h.respond(() => { throw Object.assign(new Error("timeout"), { submissionUncertain: true }); });
  h.read(e => ({ customerCode:e.customerCode, faceVersion:"v1", hasProfilePhoto:false, requestCompleted:false }));
  await h.p.save();
  assert.equal(h.p.data.pending,true);
  assert.equal(h.c.getCapture(),photo);
  assert.equal(h.p.data.captureReady,true);
  assert.equal(h.p.data.error,false);
  assert.equal(h.storage.size,1);
  await h.p.save(); assert.equal(h.requests.length,1);
  h.read(e => ({ customerCode:e.customerCode, faceVersion:"v2", hasProfilePhoto:true, requestCompleted:true }));
  await h.p.onShow();
  assert.equal(h.p.data.message,"照片已保存");
  assert.equal(h.storage.size,0);
  assert.equal(h.requests.length,1);
});

test("a definite upstream photo error remains visible with its draft and permits an explicit retry", async () => {
  for(const code of ["InvalidParameterValue.ImageFormatError","FailedOperation.ImageDecodeFailed","RequestLimitExceeded","FUNCTION_ERROR"]){
    const h = editor("customer-face");
    await h.p.onLoad({ customerCode: "fixture-customer" });
    await h.select(); h.consent();
    const photo = h.c.getCapture();
    h.respond(() => { throw Object.assign(new Error("照片服务暂不可用"), { code }); });
    h.read(() => { throw new Error("must not hide the failure by checking receipts"); });
    await h.p.save();
    assert.equal(h.p.data.message,"照片服务暂不可用");
    assert.equal(h.p.data.error,true);assert.equal(h.p.data.pending,false);
    assert.equal(h.c.getCapture(),photo);assert.equal(h.storage.size,0);
    h.read(null); h.respond(null);await h.p.save();
    assert.equal(h.p.data.message,"照片已保存");assert.equal(h.requests.length,2);
  }
});

test("a pending customer photo stops querying and editing when the customer is archived", async () => {
 const h=editor("customer-face");await h.p.onLoad({customerCode:"fixture-customer"});await h.select();h.consent();
 h.respond(()=>{throw Object.assign(Error("timeout"),{submissionUncertain:true})});
 let reads=0;h.read(()=>{reads++;throw Object.assign(Error("非活跃状态，无法修改"),{code:"CUSTOMER_INACTIVE"})});
 await h.p.save();assert.equal(reads,1);assert.equal(h.p.data.pending,true);assert.equal(h.p.data.accessBlocked,true);
 assert.equal(h.p.data.error,true);assert.equal(h.p.data.message,"非活跃状态，无法修改");
 assert.equal(h.p.data.captureReady,false);assert.equal(h.c.getCapture(),null);assert.equal(h.storage.size,1);
 await h.p.save();h.p.scheduleRead();assert.equal(h.requests.length,1);assert.equal(h.p._pollTimer,null);
 h.read(e=>({customerCode:e.customerCode,faceVersion:"v2",hasProfilePhoto:true,requestCompleted:true}));
 await h.p.onShow();assert.equal(h.p.data.pending,false);assert.equal(h.p.data.accessBlocked,false);assert.equal(h.storage.size,0);
});

test("explicit permission rejection is not masked as a transport failure", async () => {
 for(const code of ["CUSTOMER_NOT_FOUND","FORBIDDEN","ARCHIVED","UNAUTHENTICATED","STAFF_PROFILE_MISSING"]){
  const h=editor("customer-face");await h.p.onLoad({customerCode:"fixture-customer"});await h.select();h.consent();
  h.respond(()=>{throw Object.assign(Error("timeout"),{submissionUncertain:true})});let reads=0;
  h.read(()=>{reads++;throw Object.assign(Error("permission removed"),{code})});await h.p.save();
  assert.equal(reads,1);assert.equal(h.p.data.accessBlocked,true);assert.equal(h.p.data.profileLoaded,false);
  assert.equal(h.p.data.pending,true);assert.equal(h.requests.length,1);
 }
});
