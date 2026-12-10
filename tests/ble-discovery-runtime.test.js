const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "miniprogram-app/miniprogram/services/ble-verification.js"), "utf8");
const qr = { sn: "LA000000ABCDEF" };
const target = { name: "LA-ABCDEF", deviceId: "synthetic-target" };
const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

function harness(list = (options) => options.success({ devices: [] })) {
  let listener;
  let start;
  let serial = 0;
  const timers = new Map();
  const calls = [];
  const wx = {
    onBluetoothDeviceFound: (fn) => { calls.push("listen"); listener = fn; },
    offBluetoothDeviceFound: (fn) => { assert.equal(fn, listener); calls.push("unlisten"); },
    startBluetoothDevicesDiscovery: (options) => { calls.push("start"); start = options; },
    stopBluetoothDevicesDiscovery: (options) => { calls.push("stop"); options.complete?.(); }
  };
  if (list) wx.getBluetoothDevices = (options) => { calls.push("list"); list(options); };
  const module = { exports: {} };
  vm.runInNewContext(source, {
    module, wx, Uint8Array, ArrayBuffer, console,
    require: (id) => id === "./api"
      ? { callFace: () => { throw new Error("Discovery must not call the cloud"); } }
      : { readSession: () => ({ uid: "synthetic-staff" }) },
    setTimeout: (fn, ms) => { assert.equal(ms, 15000); const id = ++serial; timers.set(id, fn); return id; },
    clearTimeout: (id) => timers.delete(id)
  });
  const session = new module.exports.BleVerificationSession({ qualification: {}, clientRequestId: "synthetic-discovery" });
  return {
    session, calls, timers,
    start: () => start,
    emit: (...devices) => listener({ devices }),
    timeout: () => { for (const fn of [...timers.values()]) fn(); }
  };
}

test("discovery retains early broadcasts before start success and hands off once", async () => {
  const h = harness();
  const pending = h.session.discover(qr);
  assert.deepEqual(h.calls, ["listen", "start"]);
  assert.equal(h.start().allowDuplicatesKey, true);
  let delivered = 0;
  pending.then(() => delivered++);
  h.emit(target);
  await flush();
  assert.equal(delivered, 0);
  h.start().success({});
  assert.equal(await pending, target);
  assert.equal(delivered, 1);
  assert.deepEqual(h.calls, ["listen", "start", "unlisten", "stop"]);
  assert.equal(h.timers.size, 0);
});

test("already discovered target is recovered even without a discovery event", async () => {
  const h = harness((options) => options.success({ devices: [{ name: "other" }, target] }));
  const pending = h.session.discover(qr);
  h.start().success({});
  assert.equal(await pending, target);
  assert.equal(h.calls.filter((s) => s === "list").length, 1);
});

test("repeated broadcasts and a late list result never deliver the target twice", async () => {
  let snapshot;
  const h = harness((options) => { snapshot = options; });
  const pending = h.session.discover(qr);
  h.start().success({});
  await flush();
  let delivered = 0;
  pending.then(() => delivered++);
  h.emit(target, target);
  h.emit(target);
  snapshot.success({ devices: [target] });
  await pending;
  await flush();
  assert.equal(delivered, 1);
  assert.equal(h.calls.filter((s) => s === "stop").length, 1);
  assert.equal(h.calls.filter((s) => s === "unlisten").length, 1);
});

test("a failed optional list read leaves live discovery working", async () => {
  const h = harness((options) => options.fail({ errMsg: "synthetic list failure" }));
  const pending = h.session.discover(qr);
  h.start().success({});
  await flush();
  h.emit(target);
  assert.equal(await pending, target);
});

test("missing optional list API leaves live discovery working", async () => {
  const h = harness(null);
  const pending = h.session.discover(qr);
  h.start().success({});
  await flush();
  h.emit(target);
  assert.equal(await pending, target);
});

test("unrelated devices retain the exact existing name filter and time out", async () => {
  const h = harness((options) => options.success({ devices: [{ name: "LA-ABCDEF-extra" }] }));
  const pending = h.session.discover(qr);
  const failed = assert.rejects(pending, { code: "BLE_DEVICE_NOT_FOUND" });
  h.start().success({});
  await flush();
  h.emit({ name: "other", localName: target.name }, { name: "la-abcdef" });
  h.timeout();
  await failed;
  assert.equal(h.timers.size, 0);
});

test("an early target cannot override a failed scan start", async () => {
  const h = harness();
  const pending = h.session.discover(qr);
  const failed = assert.rejects(pending, { code: "WX_STARTBLUETOOTHDEVICESDISCOVERY_FAILED" });
  h.emit(target);
  h.start().fail({ errMsg: "synthetic start failure" });
  await failed;
  assert.equal(h.calls.includes("list"), false);
  assert.equal(h.timers.size, 0);
});

test("cancellation before starting registers no active scan", async () => {
  const h = harness();
  h.session.cancelled = true;
  await assert.rejects(h.session.discover(qr), { code: "BLE_WINDOW_CLOSED" });
  assert.equal(h.calls.includes("start"), false);
  assert.equal(h.timers.size, 0);
});

test("cancellation during pending start also stops a late successful start", async () => {
  const h = harness();
  const pending = h.session.discover(qr);
  const failed = assert.rejects(pending, { code: "BLE_WINDOW_CLOSED" });
  await h.session.cancel();
  await failed;
  const stopped = h.calls.filter((s) => s === "stop").length;
  h.start().success({});
  await flush();
  h.emit(target);
  assert.equal(h.calls.filter((s) => s === "stop").length, stopped + 1);
  assert.equal(h.calls.includes("list"), false);
  assert.equal(h.timers.size, 0);
});

test("late snapshot after timeout cannot revive the expired discovery", async () => {
  let snapshot;
  const h = harness((options) => { snapshot = options; });
  const pending = h.session.discover(qr);
  const failed = assert.rejects(pending, { code: "BLE_DEVICE_NOT_FOUND" });
  h.start().success({});
  await flush();
  h.timeout();
  await failed;
  snapshot.success({ devices: [target] });
  h.emit(target);
  await flush();
  assert.equal(h.calls.filter((s) => s === "stop").length, 1);
});

test("a previous cancelled start cannot stop the next session's scan", async () => {
  const h = harness();
  const first = h.session.discover(qr);
  const failed = assert.rejects(first, { code: "BLE_WINDOW_CLOSED" });
  const oldStart = h.start();
  await h.session.cancel();
  await failed;
  const next = new h.session.constructor({ qualification: {}, clientRequestId: "synthetic-next" });
  const pending = next.discover(qr);
  const stopped = h.calls.filter((s) => s === "stop").length;
  oldStart.success({});
  await flush();
  assert.equal(h.calls.filter((s) => s === "stop").length, stopped);
  h.start().success({});
  await flush();
  h.emit(target);
  assert.equal(await pending, target);
});

test("a scan start that never completes still obeys the discovery deadline", async () => {
  const h = harness();
  const pending = h.session.discover(qr);
  const failed = assert.rejects(pending, { code: "BLE_DEVICE_NOT_FOUND" });
  h.timeout();
  await failed;
  assert.equal(h.timers.size, 0);
});

test("all BLE bytes outside discovery and the verification page retain the 0.3.79 baseline", () => {
  const start = source.indexOf("  async discover(qr) {");
  const end = source.indexOf("\n  async connect(device)", start);
  const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
  assert.equal(digest(source.slice(0, start) + "  /* discovery-only change */\n" + source.slice(end)), "07933b0c2d1e0f12d01d1d21e70dbd2295f43c6d80b3081a7f16a2f232fc11ae");
  assert.equal(digest(fs.readFileSync(path.join(root, "miniprogram-app/miniprogram/pages/verification/index.js"))), "be7401739842cc3f5695856e5f1edd9e48a5295a568df9f4eeee6308578ee72e");
});
