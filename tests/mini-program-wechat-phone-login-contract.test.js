"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const sessionSource = fs.readFileSync(
  path.join(root, "miniprogram-app", "miniprogram", "services", "session.js"),
  "utf8"
);
const sessionKey = /const SESSION_KEY = "([^"]+)"/.exec(sessionSource)?.[1];
assert.ok(sessionKey, "session.js must declare a local session cache key");

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function loadSession({ authError, authResult, staffErrorSequence = [], staffResult, storedSession, cachedUserMissing = false, fallbackUserUid = "staff-auth-uid" } = {}) {
  const storage = new Map();
  if (storedSession) storage.set(sessionKey, storedSession);
  const app = { globalData: { session: storedSession || null } };
  const state = {
    app,
    authEvents: [],
    callStaffArgs: [],
    removedKeys: [],
    refreshSessionCalls: 0,
    userReadModes: [],
    fallbackUserReads: 0,
    grants: [],
    signInArgs: [],
    signOutCalls: 0,
    storageWrites: []
  };
  const auth = {
    async grantProviderToken(args) {
      state.authEvents.push("grant");
      state.grants.push(plain(args));
      return { provider_token: "fixture-grant" };
    },
    async signInWithProvider(args) {
      state.authEvents.push("login-only");
      state.signInArgs.push(plain(args));
      if (authError) throw authError;
      return { user: { uid: "staff-auth-uid" } };
    },
    async getSession() {
      return authResult || { data: { session: { user: { uid: "staff-auth-uid" } } } };
    },
    async signOut() {
      state.authEvents.push("signOut");
      state.signOutCalls += 1;
    },
    async refreshSession() {
      state.refreshSessionCalls += 1;
      return authResult || { data: { user: { uid: "staff-auth-uid" } } };
    },
    async getAccessToken() {
      return { accessToken: "test-token" };
    },
    async getCurrentUser(refresh) {
      state.userReadModes.push(refresh);
      if (cachedUserMissing) return null;
      return { uid: "staff-auth-uid" };
    },
    async getUserInfo() {
      state.fallbackUserReads += 1;
      return { uid: fallbackUserUid };
    }
  };
  const sandbox = {
    Date,
    console,
    setTimeout,
    getApp: () => app,
    module: { exports: {} },
    exports: {},
    require(id) {
      if (id === "./cloudbase") return { getAuth: () => auth };
      if (id === "./api") {
        return {
          callStaff: async (...args) => {
            state.callStaffArgs.push(plain(args));
            const staffError = staffErrorSequence.shift();
            if (staffError) throw staffError;
            return staffResult;
          }
        };
      }
      throw new Error(`unexpected require: ${id}`);
    },
    wx: {
      getAccountInfoSync: () => ({ miniProgram: { appId: "wx-test" } }),
      login: async () => ({ code: "platform-code" }),
      getStorageSync: (key) => storage.get(key),
      removeStorageSync(key) {
        state.removedKeys.push(key);
        storage.delete(key);
      },
      setStorageSync(key, value) {
        storage.set(key, value);
        state.storageWrites.push({ key, value: plain(value) });
      },
      reLaunch() {},
      showToast() {}
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(sessionSource, sandbox, { filename: "mini-program-session.js" });
  return { api: sandbox.module.exports, state, storage, auth, wx: sandbox.wx };
}

const activeStaff = {
  ok: true,
  uid: "staff-auth-uid",
  profile: {
    role: "teacher",
    staffId: "41",
    staffCode: "TCH041",
    staffName: "测试老师",
    teacherId: "17",
    phone: "13900000000",
    storeId: "",
    storeCode: "",
    storeName: ""
  }
};

test("WeChat phone login exchanges only phoneCode and resolves staff session by authenticated UID", async () => {
  const { api, state, storage } = loadSession({ staffResult: activeStaff });
  assert.equal(typeof api.wechatPhoneLogin, "function", "session.js must export wechatPhoneLogin(phoneCode)");

  const session = await api.wechatPhoneLogin("one-time-phone-code");

  assert.deepEqual(state.grants, [{
    provider_id: "wx-test", provider_code: "platform-code",
    provider_params: { provider_code_type: "phone", code: "one-time-phone-code", appid: "wx-test" }
  }]);
  assert.deepEqual(state.signInArgs, [{ provider_token: "fixture-grant", force_disable_sign_up: true }]);
  assert.deepEqual(state.authEvents, ["signOut", "grant", "login-only"],
    "an explicit login must clear any stale CloudBase identity before exchanging the phone code");
  assert.deepEqual(state.callStaffArgs, [["session"]],
    "the public session action must not receive a client-supplied phone");
  assert.equal(session.uid, activeStaff.uid, "the staff service UID is the cached identity authority");
  assert.equal(session.teacherId, activeStaff.profile.teacherId,
    "teacher sessions must preserve the server-authoritative teacher binding");
  assert.equal(Object.hasOwn(session, "phone"), false, "the returned local session must omit phone");

  const cached = storage.get(sessionKey);
  assert.ok(cached, "successful login must cache the non-secret business session");
  assert.equal(Object.hasOwn(cached, "phone"), false, "the persistent session must omit phone");
  assert.equal(JSON.stringify(cached).includes("13900000000"), false,
    "a phone returned by staffAccount must not leak into persistent storage");
  assert.equal(state.signOutCalls, 1,
    "the pre-login sign-out prevents a stale SDK token from reaching staffAccount");
  assert.equal(state.refreshSessionCalls, 1,
    "phone login must refresh the SDK session before resolving the business identity");
  assert.deepEqual(state.userReadModes, [false],
    "after refreshing credentials, login must not force a second user-profile network read");
  assert.equal(state.fallbackUserReads, 0, "a synchronized user must not trigger the fallback profile request");
});

test("a missing SDK user still refreshes the profile before resolving the staff identity", async () => {
  const { api, state } = loadSession({ staffResult: activeStaff, cachedUserMissing: true });
  const session = await api.wechatPhoneLogin("one-time-phone-code");
  assert.equal(session.uid, activeStaff.uid);
  assert.deepEqual(state.userReadModes, [false]);
  assert.equal(state.fallbackUserReads, 1);
  assert.deepEqual(state.callStaffArgs, [["session"]]);
});

test("a refreshed fallback belonging to another UID cannot reach the staff service", async () => {
  const { api, state, storage } = loadSession({
    staffResult: activeStaff, cachedUserMissing: true, fallbackUserUid: "different-sdk-identity"
  });
  await assert.rejects(api.wechatPhoneLogin("one-time-phone-code"), { code: "AUTH_IDENTITY_MISMATCH" });
  assert.equal(state.fallbackUserReads, 1);
  assert.deepEqual(state.callStaffArgs, []);
  assert.equal(storage.has(sessionKey), false);
  assert.equal(state.app.globalData.session, null);
});

test("WeChat phone login retries a transient stale-token staff session without rebinding the account", async () => {
  const staleTokenError = Object.assign(new Error("身份尚未绑定"), { code: "UNASSIGNED_IDENTITY" });
  const { api, state } = loadSession({
    staffResult: activeStaff,
    staffErrorSequence: [staleTokenError]
  });

  const session = await api.wechatPhoneLogin("one-time-phone-code");

  assert.equal(session.uid, activeStaff.uid);
  assert.deepEqual(state.callStaffArgs, [["session"], ["session"]],
    "only the UID-based public session action may be retried");
  assert.equal(state.refreshSessionCalls, 2,
    "the SDK session must be refreshed again after a transient stale-token response");
  assert.deepEqual(state.userReadModes, [false, false],
    "each retry must check the synchronized SDK identity without repeating a forced profile read");
  assert.equal(state.grants.length, 1);
  assert.deepEqual(state.signInArgs, [{ provider_token: "fixture-grant", force_disable_sign_up: true }],
    "a retry must not exchange or reuse the one-time phone code twice");
  assert.equal(state.signOutCalls, 1,
    "a recovered transient response must keep the newly authenticated session");
});

test("a rejected business identity signs out and clears any local session", async () => {
  const staleSession = { uid: "stale-uid", role: "teacher", staffName: "旧会话" };
  const rejectedStaff = { ok: true, uid: "staff-auth-uid", profile: { role: "unassigned" } };
  const { api, state, storage } = loadSession({ staffResult: rejectedStaff, storedSession: staleSession });

  await assert.rejects(api.wechatPhoneLogin("rejected-one-time-code"));

  assert.deepEqual(state.callStaffArgs, [["session"]]);
  assert.equal(state.signOutCalls, 2,
    "the stale identity and the rejected new identity must both be signed out");
  assert.equal(storage.has(sessionKey), false, "failed login must clear the cached session");
  assert.equal(state.app.globalData.session, null, "failed login must clear the in-memory session");
});

test("an authentication error signs out, clears local state, and skips the staff session", async () => {
  const staleSession = { uid: "stale-uid", role: "teacher", staffName: "旧会话" };
  const authResult = { data: {}, error: { code: "INVALID_CREDENTIALS", message: "认证失败" } };
  const { api, state, storage } = loadSession({ authResult, storedSession: staleSession });

  await assert.rejects(api.wechatPhoneLogin("invalid-one-time-code"), /认证失败/);

  assert.deepEqual(state.callStaffArgs, [], "an authentication error must not reach staffAccount");
  assert.equal(state.signOutCalls, 2, "an authentication error must clear both stale and partial SDK login state");
  assert.equal(storage.has(sessionKey), false, "an authentication error must clear the cached business session");
  assert.equal(state.app.globalData.session, null, "an authentication error must clear the in-memory session");
});

test("a blank CloudBase UNKNOWN error reports transport configuration instead of bad credentials", async () => {
  const authResult = {
    data: {},
    error: { category: "UNKNOWN", message: "", requestId: "request-id-is-diagnostic-only" }
  };
  const { api, state } = loadSession({ authResult });

  await assert.rejects(
    api.wechatPhoneLogin("blocked-before-authentication"),
    /登录服务暂不可用.*网络.*request 合法域名配置/
  );

  assert.deepEqual(state.callStaffArgs, [], "a blocked Auth request must not reach staffAccount");
  assert.equal(state.signOutCalls, 2, "a blocked Auth request must clear stale and partial SDK login state");
});

test("a rejected authentication promise also signs out and clears local state", async () => {
  const staleSession = { uid: "stale-uid", role: "teacher", staffName: "旧会话" };
  const { api, state, storage } = loadSession({ authError: new Error("网络认证失败"), storedSession: staleSession });

  await assert.rejects(api.wechatPhoneLogin("rejected-one-time-code"), /网络认证失败/);

  assert.deepEqual(state.callStaffArgs, [], "a rejected SDK promise must not reach staffAccount");
  assert.equal(state.signOutCalls, 2, "a rejected SDK promise must clear stale and partial SDK login state");
  assert.equal(storage.has(sessionKey), false, "a rejected SDK promise must clear the cached business session");
  assert.equal(state.app.globalData.session, null, "a rejected SDK promise must clear the in-memory session");
});

test("a phone-free cached session can be restored without sending phone to staffAccount", async () => {
  const storedSession = {
    uid: activeStaff.uid,
    role: "teacher",
    staffId: "41",
    staffCode: "TCH041",
    staffName: "测试老师",
    teacherId: "17",
    storeId: "",
    storeCode: "",
    storeName: "",
    loginAt: "2026-08-24T00:00:00.000Z"
  };
  const { api, state } = loadSession({ staffResult: activeStaff, storedSession });

  const restored = await api.restoreAndValidateSession();

  assert.ok(restored, "a valid UID/role cache must restore without a phone field");
  assert.deepEqual(state.callStaffArgs, [["session"]]);
  assert.equal(Object.hasOwn(restored, "phone"), false);
  assert.equal(restored.teacherId, activeStaff.profile.teacherId);
});

for (const [scenario, fail] of [
  ["unsupported SDK", ({auth}) => { delete auth.grantProviderToken; }],
  ["missing app ID", ({wx}) => { wx.getAccountInfoSync = () => ({}); }],
  ["missing login code", ({wx}) => { wx.login = async () => ({}); }],
  ["missing provider token", ({auth}) => { auth.grantProviderToken = async () => ({}); }],
  ["expired authorization", ({auth}) => { auth.grantProviderToken = async () => ({error_code:"EXPIRED", provider_token:"private"}); }],
  ["signup refused", ({auth}) => { auth.signInWithProvider = async () => { throw {error_code:"SIGN_UP_DISABLED", message:"private"}; }; }],
  ["no SDK login state", ({auth}) => { auth.signInWithProvider = async () => null; }],
  ["partial credentials", ({auth}) => { auth.getSession = async () => ({data:{session:null}}); }],
  ["stale SDK UID", ({auth}) => { auth.getSession = async () => ({data:{session:{user:{uid:"wrong"}}}}); }],
  ["mismatched subject", ({auth}) => { auth.getSession = async () => ({data:{session:{sub:"wrong",user:{uid:"staff-auth-uid"}}}}); }]
]) {
  test("phone login closes without fallback or session on " + scenario, async () => {
    const client = loadSession({storedSession:{uid:"old"},staffResult:activeStaff});
    let unsafe = 0;
    client.auth.signInWithPhoneAuth = client.auth.signUp = () => { unsafe++; };
    fail(client);
    await assert.rejects(client.api.wechatPhoneLogin("private"), err => {
      assert.doesNotMatch(err.message, /private|fixture-grant/);
      if (scenario === "signup refused") assert.match(err.message, /尚未注册/);
      return true;
    });
    assert.equal(unsafe, 0);
    assert.equal(client.state.callStaffArgs.length, 0);
    assert.equal(client.api.readSession(), null);
    assert.equal(client.state.app.globalData.session, null);
    assert.equal(client.state.signOutCalls, 2);
  });
}

test("an unregistered phone stays free through a double tap and can be provisioned afterwards", async () => {
  const { api, state, auth } = loadSession({staffResult:activeStaff});
  const accounts = new Map();
  let exchanges = 0;
  auth.signInWithProvider = async body => {
    exchanges++;
    if (!accounts.has("phone")) {
      if (body.force_disable_sign_up === true) throw { code: "USER_NOT_FOUND" };
      accounts.set("phone", "unbound");
    }
    return {user:{uid:accounts.get("phone")}};
  };
  const attempts = await Promise.allSettled(Array.from({length:32}, () => api.wechatPhoneLogin("once")));
  assert.ok(attempts.every(item => item.status === "rejected"));
  assert.equal(exchanges, 1);
  assert.equal(accounts.size, 0);
  assert.deepEqual(state.callStaffArgs, []);
  assert.deepEqual(state.storageWrites, []);
  accounts.set("phone", activeStaff.uid);
  assert.equal((await api.wechatPhoneLogin("new-grant")).uid, activeStaff.uid);
  assert.equal(exchanges, 2);
  assert.equal(accounts.size, 1);
  assert.deepEqual(state.callStaffArgs, [["session"]]);
});
