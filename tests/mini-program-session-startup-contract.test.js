"use strict";

const assert = require("node:assert/strict");
const fs = require("./helpers/presentation-source");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const mini = path.join(root, "miniprogram-app", "miniprogram");
const read = (...parts) => fs.readFileSync(path.join(mini, ...parts), "utf8");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function pageInstance(definition) {
  return Object.assign({}, definition, {
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch, complete) {
      Object.assign(this.data, patch);
      if (typeof complete === "function") complete.call(this);
    }
  });
}

test("app exposes one startup promise and marks validation ready even when a stale session is rejected", async () => {
  const validation = deferred();
  let definition;
  const keepScreenCalls = [];
  vm.runInNewContext(read("app.js"), {
    App(value) { definition = value; },
    require(id) {
      if (id === "./services/review-notifications") return { resume() {}, pause() {} };
      if (id === "./services/session") return { restoreAndValidateSession: () => validation.promise };
      if (id === "./services/verification-photo-upload-queue") return { resume: async () => true };
      if (id === "./services/training-material-upload-queue") return { resume: async () => true };
      throw new Error(`unexpected app dependency ${id}`);
    },
    wx: { setKeepScreenOn(options) { keepScreenCalls.push(options.keepScreenOn); } },
    Promise
  }, { filename: "app.js" });

  const app = Object.assign({}, definition, { globalData: { ...definition.globalData } });
  const started = app.onLaunch();
  assert.deepEqual(keepScreenCalls, [true], "launch must request a screen that stays awake");
  assert.equal(app.globalData.startupReady, false);
  assert.equal(app.globalData.startupPromise, started);
  assert.equal(typeof started.then, "function");

  validation.reject(new Error("cached business identity was revoked"));
  const session = await started;
  assert.equal(session, null);
  assert.equal(app.globalData.session, null);
  assert.equal(app.globalData.startupReady, true);
  app.onShow();
  assert.deepEqual(keepScreenCalls, [true, true], "returning to the foreground must renew the keep-awake request");
});

test("a cold app launch discards an unfinished BLE attempt but preserves a confirmed device result", async () => {
  async function launch({ intent, progress }) {
    let definition;
    const calls = [];
    vm.runInNewContext(read("app.js"), {
      App(value) { definition = value; },
      require(id) {
        if (id === "./services/review-notifications") return { resume() {}, pause() {} };
      if (id === "./services/session") return { restoreAndValidateSession: async () => ({ uid: "u1", role: "store" }) };
        if (id === "./services/verification-photo-upload-queue") return { resume: async () => true };
        if (id === "./services/training-material-upload-queue") return { resume: async () => true };
        if (id === "./services/submission") return {
          read: () => intent,
          clear: () => { calls.push("submission"); }
        };
        if (id === "./services/ble-verification") return {
          readProgress: () => progress,
          clearProgress: () => { calls.push("ble"); }
        };
        throw new Error(`unexpected app dependency ${id}`);
      },
      wx: { setKeepScreenOn() {} },
      console, Promise, Number
    }, { filename: "app.js" });
    const app = Object.assign({}, definition, { globalData: { ...definition.globalData } });
    await app.onLaunch();
    return calls;
  }

  assert.deepEqual(await launch({ intent: { state: "UNCERTAIN" }, progress: {} }), ["ble", "submission"]);
  assert.deepEqual(await launch({ intent: { state: "UNCERTAIN" }, progress: { deviceResult: { status: 2 } } }), []);
  assert.deepEqual(await launch({ intent: { state: "CONFIRMED" }, progress: {} }), []);
});

function loadLogin(waitForStartupSession, stack = [{ route: "pages/company-intro/index" }, { route: "pages/login/index" }]) {
  let definition;
  const launches = [];
  const navigations = [];
  const backs = [];
  let passwordLogins = 0;
  vm.runInNewContext(read("pages", "login", "index.js"), {
    Page(value) { definition = value; },
    require(id) {
      if (id === "../../services/session") return {
        waitForStartupSession,
        passwordLogin: async () => { passwordLogins += 1; return {}; },
        wechatPhoneLogin: async () => ({})
      };
      if (id === "../../services/wechat-phone") return {
        authorizationFailureMessage: () => "微信手机号授权失败",
        loginFailureMessage: () => "手机号快捷登录失败"
      };
      throw new Error(`unexpected login dependency ${id}`);
    },
    getCurrentPages: () => stack,
    wx: {
      reLaunch(options) { launches.push(options.url); options.complete?.(); },
      navigateTo(options) { navigations.push(options.url); options.complete?.(); },
      navigateBack(options) { backs.push(options.delta); options.complete?.(); },
      showToast() {}
    },
    Promise, Number, String, encodeURIComponent
  }, { filename: "pages/login/index.js" });
  return { page: pageInstance(definition), launches, navigations, backs, passwordLoginCount: () => passwordLogins };
}

test("returning from the separate login page cannot be interrupted by a late startup redirect", async () => {
  const validation = deferred();
  const { page, launches, backs, passwordLoginCount } = loadLogin(() => validation.promise);
  const showing = page.onShow();
  page.returnToCompany();
  assert.deepEqual(backs, [1]);
  assert.equal(passwordLoginCount(), 0, "returning to the public home must not start login");
  page.onHide();
  validation.resolve({ uid: "validated", role: "store", storeId: "7" });
  await showing;
  assert.deepEqual(launches, [], "a hidden login page must not pull the company home into the staff workspace");
  await page.onShow();
  assert.deepEqual(launches, ["/pages/home/index"], "opening login again still follows the validated startup session");
});

test("a direct login route can return to the public company home", () => {
  const direct = loadLogin(async () => null, [{ route: "pages/login/index" }]);
  direct.page.returnToCompany();
  assert.deepEqual(direct.launches, ["/pages/company-intro/index"]);
});

test("login never routes a stale cached identity before authoritative startup validation", async () => {
  const validation = deferred();
  const { page, launches, passwordLoginCount } = loadLogin(() => validation.promise);

  const showing = page.onShow();
  assert.equal(page.data.startupChecking, true);
  assert.deepEqual(launches, [], "the stale cache must not briefly open home while validation is pending");
  await page.submit();
  assert.equal(passwordLoginCount(), 0, "a second login must not race the startup restore");

  validation.resolve(null);
  await showing;
  assert.equal(page.data.startupChecking, false);
  assert.deepEqual(launches, [], "a rejected cached identity must remain on login");

  const valid = loadLogin(async () => ({ uid: "valid", role: "store", storeId: "7" }));
  await valid.page.onShow();
  assert.deepEqual(valid.launches, ["/pages/home/index"]);
});

function loadHome(waitForStartupSession, requireSession, reviews = { subscribe: () => () => {} }) {
  let definition;
  const scrolls = [];
  const dashboard = require(path.join(mini, "services", "home-dashboard.js"));
  vm.runInNewContext(read("pages", "home", "index.js"), {
    Page(value) { definition = value; },
    require(id) {
      if (id === "../../services/review-notifications") return reviews;
      if (id === "../../services/api") return { callFace: async () => ({}), callStaff: async () => ({}) };
      if (id === "../../services/session") return {
        waitForStartupSession, requireSession, getSelectedStore: () => null,
        setSelectedStore() {}, signOut: async () => {}
      };
      if (id === "../../services/home-dashboard") return dashboard;
      if (id === "../../services/hq-dashboard-report") return { createReportPdf: () => ({ bytes: new Uint8Array(), pages: 1 }), safeFilename: () => "report" };
      throw new Error(`unexpected home dependency ${id}`);
    },
    wx: {
      pageScrollTo(options) { scrolls.push(options); },
      navigateTo() {}, reLaunch() {}, getFileSystemManager: () => ({})
    },
    console, Date, Math, Promise, String, Number, Boolean, Object, encodeURIComponent
  }, { filename: "pages/home/index.js" });
  return { page: pageInstance(definition), scrolls };
}

test("home waits for startup validation and store sections switch locally without scrolling or resetting filters", async () => {
  const validation = deferred();
  let guardCalls = 0;
  const { page, scrolls } = loadHome(
    () => validation.promise,
    () => { guardCalls += 1; return null; }
  );

  const showing = page.onShow();
  assert.equal(guardCalls, 0, "home must not trust cached role/store data before validation finishes");
  validation.resolve(null);
  await showing;
  assert.equal(guardCalls, 1);

  assert.equal(page.data.storeSection,"profile");
  page.setData({rangePreset:"MONTH",customerStatus:"ARCHIVED"});
  for (const section of ["business","customers","profile"]) {
    page.selectStoreSection({currentTarget:{dataset:{section}}});
    assert.equal(page.data.storeSection,section);
  }
  page.selectStoreSection({currentTarget:{dataset:{section:"other"}}});
  assert.equal(page.data.storeSection,"profile");
  assert.equal(page.data.rangePreset,"MONTH");
  assert.equal(page.data.customerStatus,"ARCHIVED");
  assert.equal(scrolls.length,0);
  const wxml = read("pages", "home", "index.wxml");
  for (const id of ["business-summary", "business-records", "store-customers"]) assert.match(wxml, new RegExp(`id="${id}"`));
  const wxss = read("pages", "home", "index.wxss");
  assert.match(wxss, /\.summary-table, \.record-table, \.customer-table \{ width: auto; min-width: 100%; display: inline-table; table-layout: auto;/,
    "home tables must fit the viewport first and expand only for real content");
});

test("synchronous deep-link guards fail closed until startup and never fall back to stale storage when app state exists", () => {
  const stale = { uid: "stale", role: "store", storeId: "old-store" };
  const app = { globalData: { startupReady: false, session: null } };
  const launches = [];
  const sandbox = {
    module: { exports: {} },
    exports: {},
    getApp: () => app,
    require(id) {
      if (id === "./cloudbase") return { getAuth: () => ({}) };
      if (id === "./api") return { callStaff: async () => ({}) };
      throw new Error(`unexpected session dependency ${id}`);
    },
    wx: {
      getStorageSync: () => stale,
      setStorageSync() {}, removeStorageSync() {},
      reLaunch({ url }) { launches.push(url); }, showToast() {}
    },
    console, Date, Promise, Set, String, Number, Math
  };
  vm.runInNewContext(read("services", "session.js"), sandbox, { filename: "services/session.js" });
  const api = sandbox.module.exports;

  assert.equal(api.requireSession(["store"]), null);
  assert.deepEqual(launches, ["/pages/login/index"], "a pending restore must reject a stale deep-link cache");

  app.globalData.startupReady = true;
  assert.equal(api.requireSession(["store"]), null);
  assert.equal(launches.length, 2, "validated app state must stay authoritative over stale storage");

  const validated = { uid: "valid", role: "store", storeId: "current-store" };
  app.globalData.session = validated;
  assert.equal(api.requireSession(["store"]), validated);
  assert.equal(launches.length, 2);
});

test("hidden HQ home cannot subscribe after late startup",async()=>{
  const validation=deferred();
  let guards=0;
  const {page}=loadHome(()=>validation.promise,()=>{guards++;return null;});
  const pending=page.onShow();
  page.onHide();
  validation.resolve(null);await pending;
  assert.equal(guards,0);
  assert.ok(!page._reviewUnsubscribe);
});

test("visible HQ home handles pushes and rechecks once on menu open, never on close or hide",async()=>{
  let reads=0,receive;
  const {page}=loadHome(async()=>{},()=>({role:"hq",uid:"qa"}),{
    subscribe(cb){receive=cb;return ()=>{receive=null;};},
    invalidate(){reads++;}
  });
  page.selectComponent=()=>null;
  await page.onShow();
  receive({ready:true,total:3,counts:{purchase:0,recharge:2,refund:1,verification:0}});
  assert.equal(page.data.reviewNoticeTotal,3);
  assert.equal(page.data.reviewNoticeReady,true);
  assert.equal(page.data.reviewNoticeCounts.recharge,2);
  assert.equal(reads,0);
  page.toggleReviewMenu();
  assert.equal(reads,1);
  page.toggleReviewMenu();
  page.onHide();
  assert.equal(receive,null);
  assert.equal(reads,1);
});
