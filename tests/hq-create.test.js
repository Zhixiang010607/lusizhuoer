"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = file => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const form = { name: "示例管理员", phone: "13900000001", password: "FixtureA7" };
const request = { action: "provisionStaff", role: "hq", staffName: form.name, phone: form.phone, initialPassword: form.password };
const success = { ok: true, uid: "demo", phone: form.phone, authAccount: "created", passwordInitialized: true,
  profile: { staffId: 7, role: "hq", staffName: form.name, storeId: "" } };

function page(callStaff, role = "hq") {
  const actions = [];
  let definition;
  const session = { uid: "owner", role };
  const wx = {
    showToast: options => actions.push(options.title),
    navigateBack: () => actions.push("back")
  };
  vm.runInNewContext(source("miniprogram-app/miniprogram/pages/hq-directory/create.js"), {
    wx, Page: config => { definition = config; },
    getCurrentPages: () => [{ route: "pages/hq-directory/index" }, {}],
    require: () => ({ callStaff, requireSession: roles => roles.includes(session.role) ? session : null })
  });
  const p = Object.assign(definition, {
    getOpenerEventChannel: () => ({ emit: (key, value) => actions.push([key, value.phone]) }),
    setData(changes) {
      for (const [key, value] of Object.entries(changes)) {
        if (key.startsWith("form.")) this.data.form[key.slice(5)] = value;
        else this.data[key] = value;
      }
    }
  });
  p.onLoad();
  p.data.form = { ...form };
  return { p, actions, session };
}

test("HQ creation only submits the normalized form once and returns to the refreshed directory", async () => {
  const calls = [];
  const { p, actions } = page(async (action, payload) => { calls.push({ action, ...payload }); return success; });
  p.data.form.phone = "+86" + form.phone;
  p.data.form.name += " ";
  p.togglePassword();
  await Promise.all(Array.from({ length: 25 }, () => p.submit()));
  assert.deepEqual(calls, [request]);
  assert.deepEqual(actions, [["hqCreated", form.phone], "总部账号已创建", "back"]);
  assert.equal(p.data.form.password, "");
  assert.equal(p.data.passwordVisible, false);
});

test("invalid HQ form and non-HQ identities never submit", async () => {
  let calls = 0;
  for (const role of ["teacher", "distributor", "store", ""]) {
    const { p } = page(() => calls++, role);
    await p.submit();
  }
  for (const [field, value] of [["phone", "a"+form.phone], ["phone","139"], ["phone","199000000012"], ["name"," "],
      ["password","Short1"], ["password", "abcdefgh"], ["password", "!Valid123"], ["password", "Aa0".repeat(11)]]) {
    const { p } = page(() => calls++);
    p.data.form[field] = value;
    await p.submit();
    assert.equal(p.data.validationField, field);
  }
  assert.equal(calls, 0);
});

test("switching HQ or leaving the screen discards delayed receipts", async () => {
  for (const leave of [true, false]) {
    let resolve;
    const { p, actions, session } = page(() => new Promise(r => { resolve = r; }));
    const pending = p.submit();
    if (leave) p.onUnload(); else { session.uid = "different"; p.onShow(); assert.equal(p.data.form.password, ""); }
    resolve(success);
    await pending;
    assert.deepEqual(actions, []);
  }
});

test("unknown results and incomplete receipts only refresh the list, never assume a new password", async () => {
  for (const result of [null, { ...success, authAccount: "recovered" }, { ...success, uid: "" },
    { ...success, phone: "different" }, { ...success, passwordInitialized: false }]) {
    const calls = [];
    const { p, actions } = page(async action => {
      calls.push(action);
      if (action === "listStaff") return { staff: [{ phone: "+86" + form.phone }] };
      if (!result) throw new Error("timeout");
      return result;
    });
    await p.submit();
    await p.submit();
    assert.deepEqual(calls, ["provisionStaff", "listStaff"]);
    assert.deepEqual(actions, []);
    assert.match(p.data.message, /尚未确认/);
    assert.equal(p.data.form.password, "");
  }
});

test("an occupied number allows correction but never displays success", async () => {
  const { p, actions } = page(async () => { throw Object.assign(Error("conflict"), { code: "PHONE_ALREADY_PROVISIONED" }); });
  await p.submit();
  assert.match(p.data.message, /占用/);
  assert.equal(p.data.locked, false);
  assert.deepEqual(actions, []);
});

// Exercise the production dispatcher against isolated Auth and SQL adapters.
function backend(options = {}) {
  const log = { writes: [], auth: 0, reads: 0 };
  const user = {
    async describeUserList(filter) {
      if (options.incomplete) return {};
      const rows = options.authRow && (options.authRow.Phone === filter.phone || options.authRow.Name === filter.name)
        ? [options.authRow] : [];
      return { Data: { UserList: rows, Total: rows.length } };
    },
    async createUser(data) {
      log.auth++;
      assert.equal(data.phone, form.phone);
      if (log.auth > 1) throw Object.assign(Error("duplicate"), { code: "DUPLICATE_DATA" });
      return { Data: { Uid: "demo" } };
    }
  };
  const db = async sql => {
    if (sql.includes(" AS available")) return [{ available: !options.reserved }];
    if (sql.startsWith("WITH actor")) {
      log.writes.push(sql);
      if (options.lostAck) throw Error("lost acknowledgement");
      return [];
    }
    assert.match(sql, /JOIN public.credential_events/);
    log.reads++;
    return options.missing ? [] : [{ id: 7 }];
  };
  const context = { require, exports: {}, process: { env: {} }, console: { error() {} },
    db, user, who: { uid: "operator", profile: { role: options.role || "hq", staffId: "1" } } };
  vm.runInNewContext(source("cloudfunctions/staffAccount/index.js") + `
    currentUser = async () => who;
    manager = () => ({ user });
    executeSql = db;
  `, context);
  return { invoke: context.exports.main, log };
}

test("HQ creation requires the server's HQ identity even if client requests role hq", async () => {
  for (const role of ["store", "teacher", "distributor"]) {
    const { invoke, log } = backend({ role });
    assert.equal((await invoke(request)).code, "FORBIDDEN");
    assert.equal(log.auth, 0);
  }
});

test("existing, archived, reserved and unbound identities never become a new HQ", async () => {
  for (const options of [{ reserved: true }, { incomplete: true }, { authRow: { Name: "staff_"+form.phone } },
    { authRow: { Phone: "+86"+form.phone, UserStatus: "BLOCKED" } }, { authRow: { Phone: form.phone } }]) {
    const { invoke, log } = backend(options);
    const result = await invoke(request);
    assert.ok(["PHONE_ALREADY_PROVISIONED", "AUTH_LOOKUP_FAILED"].includes(result.code), result.code);
    assert.deepEqual(log, { writes: [], auth: 0, reads: 0 });
  }
});

test("concurrent HQ creation accepts one Auth winner and one insert, never updates an existing profile", async () => {
  const { invoke, log } = backend({ lostAck: true });
  const results = await Promise.all(Array.from({ length: 24 }, (_, i) => invoke({ ...request, phone: (i%2 ? "+86" : "") + form.phone })));
  assert.equal(results.filter(r => r.ok).length, 1, JSON.stringify(results[0]));
  assert.equal(log.writes.length, 1);
  assert.equal(log.reads, 1);
  assert.match(log.writes[0], /account_status='ACTIVE' FOR UPDATE/);
  assert.match(log.writes[0], /INSERT INTO public.staff_accounts[\s\S]*INSERT INTO public.credential_events/);
  assert.doesNotMatch(log.writes[0], /UPDATE public.staff_accounts|DELETE FROM/);
  assert.ok(!log.writes[0].includes(form.password));
});

test("no matching creation audit means no success and no automatic replay", async () => {
  const { invoke, log } = backend({ missing: true });
  assert.equal((await invoke(request)).code, "HQ_PROFILE_UNCONFIRMED");
  assert.equal(log.writes.length, 1);
  assert.equal(log.auth, 1);
});
