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
  h.emit({ name: "LA-000001", localName: target.name }, { name: "la-abcdef" });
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

test("BLE outside name selection/discovery and the verification page preserve the saved baseline", () => {
  let frozen = require("./helpers/ble-prefix-baseline")(source);
  for (const [start, end] of [["function deviceName(device) {", "\nfunction localProtocolError"], ["  async discover(qr) {", "\n  async connect(device)"]]) {
    const a = frozen.indexOf(start), b = frozen.indexOf(end, a);
    assert.ok(a >= 0 && b > a);
    frozen = frozen.slice(0, a) + "/* approved scan section */" + frozen.slice(b);
  }
  const digest = value => crypto.createHash("sha256").update(value).digest("hex");
  assert.equal(digest(frozen), "330244426e4d3b66e08fa2a3b6d2eb36cd9518583b6254485f2a271d303a2a47");
  assert.equal(digest(require("./helpers/verification-page-baseline")(fs.readFileSync(path.join(root, "miniprogram-app/miniprogram/pages/verification/index.js")))), "cbcc357673766f6d394aa6eb021ef1055d817c32e7d30c0bc3f86898e278fa64");
});

test('1000 consecutive scans with early, late and duplicate callbacks hand off exactly once and release timers', async () => {
  const h = harness();
  for (let i = 0; i < 1000; i++) {
    const s = new h.session.constructor({ qualification: {}, clientRequestId: `synthetic-${i}` });
    const pending = s.discover(qr); let delivered = 0; pending.then(() => delivered++);
    if (i % 3 === 0) h.emit(target);
    h.start().success({}); await flush();
    h.emit(target, target); h.emit(target);
    assert.equal(await pending, target); await flush();
    assert.equal(delivered, 1); assert.equal(h.timers.size, 0);
  }
});

test('200 cancel-then-rescan cycles reject old scans while late old starts leave the new scan alive', async () => {
  const h = harness();
  for (let i = 0; i < 200; i++) {
    const old = new h.session.constructor({ qualification: {}, clientRequestId: `old-${i}` });
    const first = old.discover(qr), rejected = assert.rejects(first, {code: 'BLE_WINDOW_CLOSED'}), oldStart = h.start();
    await old.cancel(); await rejected;
    const next = new h.session.constructor({ qualification: {}, clientRequestId: `new-${i}` });
    const pending = next.discover(qr), stopped = h.calls.filter(x => x === 'stop').length;
    oldStart.success({}); await flush(); assert.equal(h.calls.filter(x => x === 'stop').length, stopped);
    h.start().success({}); await flush(); h.emit(target); assert.equal(await pending, target); assert.equal(h.timers.size, 0);
  }
});

test('scan-only fix still reports service discovery failure instead of pretending a connection is usable', async () => {
  const module = {exports: {}}; let cloudCalls = 0;
  vm.runInNewContext(source, {module, Uint8Array, ArrayBuffer, setTimeout, clearTimeout, console,
    require: id => id === './api' ? {callFace(){cloudCalls++; throw Error('forbidden cloud call');}} : {readSession:()=>({uid:'synthetic'})},
    wx: {createBLEConnection: o => o.success({}), getBLEDeviceServices: o => o.fail({errCode:10004,errMsg:'getBLEDeviceServices:fail:no service'})}
  });
  const s = new module.exports.BleVerificationSession({qualification:{expectedDeviceType:'LASER-BLE'}});
  await s.connect(target);
  await assert.rejects(s.discoverProtocol(), {code:'WX_GETBLEDEVICESERVICES_FAILED'});
  assert.equal(cloudCalls, 0);
});

for (const [label, fields, found] of [
  ['name only', {name:'LA-ABCDEF'}, true],
  ['localName only', {localName:'LA-ABCDEF'}, true],
  ['both exact and consistent', {name:'LA-ABCDEF',localName:'LA-ABCDEF'}, true],
  ['generic name with exact localName', {name:'HC-08',localName:'LA-ABCDEF'}, true],
  ['exact name with generic localName', {name:'LA-ABCDEF',localName:'HC-08'}, true],
  ['empty name with exact localName', {name:'',localName:'LA-ABCDEF'}, true],
  ['surrounding whitespace retains existing trim behavior', {name:' LA-ABCDEF ',localName:'LA-ABCDEF'}, true],
  ['two different valid instrument IDs', {name:'LA-000001',localName:'LA-ABCDEF'}, false],
  ['conflicting IDs in reverse order', {name:'LA-ABCDEF',localName:'LA-000001'}, false],
  ['cross-prefix conflict', {name:'LA-ABCDEF',localName:'NCM-000001'}, false],
  ['prefix alone', {name:'LA-ABCD'}, false],
  ['extra suffix alone', {name:'LA-ABCDEF-extra'}, false],
  ['lowercase alone', {name:'la-abcdef'}, false],
  ['unrelated valid ID', {localName:'LA-000001'}, false],
  ['both empty', {name:'',localName:''}, false]
]) test(`compatible field selection: ${label}`, async () => {
  const h=harness(),pending=h.session.discover(qr);
  const rejection=found?null:assert.rejects(pending,{code:'BLE_DEVICE_NOT_FOUND'});
  h.start().success({});await flush();h.emit({deviceId:'synthetic-field-case',...fields});await flush();
  if(found)assert.equal((await pending).deviceId,'synthetic-field-case');else {h.timeout();await rejection;}
  assert.equal(h.timers.size,0);
});

test('compatible name survives connection into the original compact identity validation', async () => {
  const module={exports:{}};let networkCalls=0,connections=0;
  vm.runInNewContext(source,{module,Uint8Array,ArrayBuffer,setTimeout,clearTimeout,console,
    require:id=>id==='./api'?{callFace(){networkCalls++;throw Error('cloud prohibited');}}:{readSession:()=>({uid:'synthetic'})},
    wx:{createBLEConnection:o=>{connections++;o.success({});}}
  });
  const s=new module.exports.BleVerificationSession({qualification:{expectedDeviceType:'LASER-BLE'}});
  await s.connect({deviceId:'synthetic-only',name:'HC-08',localName:'LA-ABCDEF'});
  assert.equal(s.connectedBleName,'LA-ABCDEF');
  const info={q:1,c:'i',s:1,n:'a'.repeat(32)};
  assert.equal(s.validateInfo(qr,info).ble_name,'LA-ABCDEF');
  assert.throws(()=>s.validateInfo(qr,{...info,n:'bad'}),{code:'BLE_NONCE_INVALID'});
  assert.throws(()=>s.validateInfo(qr,{...info,s:3}),{code:'BLE_DEVICE_NOT_READY'});
  assert.equal(networkCalls,0);assert.equal(connections,1);
});
