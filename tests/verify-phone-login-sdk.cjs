"use strict";

// Use the actual DevTools build. Stub the transport, not CloudBase Auth.
// Usage: node tests/verify-phone-login-sdk.cjs [staged-miniprogram-project]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const project = path.resolve(process.argv[2] || path.join(__dirname, "../miniprogram-app"));
const root = path.join(project, "miniprogram");
const sdk = path.join(root, "miniprogram_npm/@cloudbase");
const storage = new Map();
const requests = [];
const app = { globalData: {} };
const uid = "manual-fixture-uid";
const appId = "wx-fixture";
let registered = false;
let sessionReads = 0;
let grants = 0;

global.Page = () => {};
global.getApp = () => app;
global.wx = {
  getStorageSync: key => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  clearStorageSync: () => storage.clear(),
  getStorage({key, success, fail}) {
    if (storage.has(key)) success?.({data: storage.get(key)});
    else fail?.({errMsg: "not found"});
  },
  setStorage({key, data, success, complete}) { storage.set(key, data); success?.({}); complete?.({}); },
  removeStorage({key, success}) { storage.delete(key); success?.({}); },
  connectSocket() { throw Error("unexpected socket"); },
  getSystemInfoSync: () => ({platform: "ios", model: "fixture", system: "iOS", SDKVersion: "3.10.1"}),
  getAppBaseInfo: () => ({platform: "ios", version: "8.0.0"}),
  getDeviceInfo: () => ({platform: "ios", system: "iOS"}),
  getAccountInfoSync: () => ({miniProgram: {appId}}),
  login: async () => ({code: "platform-" + (++grants)}),
  request(options) {
    const url = new URL(options.url);
    const body = typeof options.data === "string" ? JSON.parse(options.data || "{}") : options.data || {};
    requests.push({route: url.pathname, body: JSON.parse(JSON.stringify(body))});
    const response = {statusCode: 200, header: {"content-type": "application/json"}, errMsg: "request:ok"};
    switch (url.pathname) {
      case "/auth/v1/provider/token":
        response.data = {provider_token: "grant-" + grants, expires_in: 3600};
        break;
      case "/auth/v1/signin/with/provider":
        if (!registered) {
          if (body.force_disable_sign_up !== true) throw Error("request would create an orphan");
          response.statusCode = 400;
          response.data = {error_code: "USER_NOT_FOUND", error_description: "fixture"};
          break;
        }
        // fall through
      case "/auth/v1/token":
        response.data = {sub: uid, access_token: "fixture-at", refresh_token: "fixture-rt",
          token_type: "Bearer", expires_in: 7200};
        break;
      case "/auth/v1/user/me":
        response.data = {sub: uid, user_id: uid, status: "ACTIVE", type: "externalUser"};
        break;
      case "/auth/v1/revoke":
        response.data = {};
        break;
      default:
        throw Error("unexpected authentication endpoint");
    }
    setImmediate(() => { options.success(response); options.complete?.(response); });
    return {abort() {}};
  }
};

async function check() {
  const cloud = require(path.join(sdk, "js-sdk"));
  cloud.useAdapters(require(path.join(sdk, "adapter-wx_mp")).default);
  const auth = cloud.init({env: "local-test-only", region: "ap-shanghai"}).auth();
  const sandbox = {
    module: {exports: {}}, wx, getApp, setTimeout, clearTimeout,
    require(id) {
      if (id === "./cloudbase") return {getAuth: () => auth};
      if (id === "./api") return {async callStaff(...args) {
        sessionReads++;
        assert.deepEqual(args, ["session"]);
        assert.ok(registered);
        return {uid, profile: {staffId: "1", role: "hq"}};
      }};
      throw Error("unexpected import");
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, "services/session.js"), "utf8"), sandbox);
  const api = sandbox.module.exports;
  await assert.rejects(api.wechatPhoneLogin("phone-1"), /尚未注册/);
  assert.equal(api.readSession(), null);
  assert.equal(sessionReads, 0);
  assert.equal(requests.length, 2);
  assert.equal((await auth.getSession()).data.session, null);
  registered = true;
  assert.equal((await api.wechatPhoneLogin("phone-2")).uid, uid);
  assert.equal(sessionReads, 1);
  const pairs = requests.filter(r => r.route.endsWith("/provider/token") || r.route.endsWith("/signin/with/provider"));
  assert.equal(pairs.length, 4);
  for (const i of [1, 2]) {
    assert.deepEqual(pairs[2*i-2], {route: "/auth/v1/provider/token", body: {
      provider_id: appId, provider_code: "platform-" + i,
      provider_params: {provider_code_type: "phone", code: "phone-" + i, appid: appId}
    }});
    assert.deepEqual(pairs[2*i-1], {route: "/auth/v1/signin/with/provider", body: {
      provider_token: "grant-" + i, force_disable_sign_up: true
    }});
  }
  return {sdk: cloud.version, forcedLoginOnly: true, transport: "offline-fixture"};
}
check().then(result => {
  console.log(JSON.stringify(result));
  process.exit(0);
}, error => {
  console.error(error);
  process.exit(1);
});
