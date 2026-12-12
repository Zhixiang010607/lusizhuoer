const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const cloud = read("cloudfunctions/faceRecognition/index.js");
const mini = read("miniprogram-app/miniprogram/pages/verification/index.js");
const declaration = (name) => {
  const a = cloud.indexOf("async function " + name + "(");
  const b = cloud.indexOf("\nasync function ", a + 1);
  assert.ok(a >= 0 && b > a);
  return cloud.slice(a, b);
};
const stopped = Object.assign(new Error("synthetic read boundary"), { code: "READ_BOUNDARY" });
function server(name, count) {
  const calls = [];
  const context = {
    activeBusinessCaller: async () => ({ storeId: "1", staffId: "2", teacherId: "3", role: "teacher" }),
    requireVerificationSubmissionSchema: async () => {}, requireVerificationFaceSubjectSchema: async () => {},
    requireVerificationBleSchema: async () => {}, requireTeacherExperienceQuotaLifecycleSchema: async () => {},
    requireCustomerFaceExperienceSchema: async () => {},
    fail: (message, code) => { throw Object.assign(new Error(message), { code }); },
    positiveDatabaseId: (x) => String(x), sqlText: (x) => "'" + x + "'", rechargeSubmissionKey: () => "synthetic-request",
    isSupportedVerificationDeviceSerial: () => true, verificationBleName: () => "LA-ABCDEF",
    isHc08CompactDeviceType: () => true, isAutomaticHc08DeviceType: () => false,
    executeSql: async (sql) => {
      calls.push(sql);
      if (name === "issueVerificationBleAuthorization" && sql.includes("SELECT qualification.*")) {
        return [{ id: "1", unit_count: count, valid_seconds: 90, expected_device_type: "LASER-BLE" }];
      }
      throw stopped;
    }
  };
  vm.createContext(context);vm.runInContext(declaration(name), context);
  return { run: (event) => context[name](event), calls };
}
const event = (unitCount, verificationType = "NORMAL") => ({ customerCode: "SYNTHETIC", productId: "1", teacherId: "3", unitCount, verificationType, faceRequestId: "synthetic-face", faceEvidenceToken: "a".repeat(48), clientRequestId: "synthetic-request" });

for (const mode of ["NORMAL", "EXPERIENCE", "SUPPLEMENT"]) {
  test(`${mode}: rejects counts outside 1—9 before any SQL or mutation`, async () => {
    const name = mode === "SUPPLEMENT" ? "createSupplementVerificationApplication" : "createVerificationBleQualification";
    for (const count of [0, -1, 10, 20, 999, 1.5]) {
      const h = server(name);
      await assert.rejects(h.run(event(count, mode)), { code: "INVALID_UNIT_COUNT" });
      assert.equal(h.calls.length, 0);
    }
  });
  test(`${mode}: accepts 1 and 9 through validation without executing business writes`, async () => {
    const name = mode === "SUPPLEMENT" ? "createSupplementVerificationApplication" : "createVerificationBleQualification";
    for (const count of [1, 9]) {
      const h = server(name);
      await assert.rejects(h.run(event(count, mode)), (error) => error === stopped);
      assert.equal(h.calls.length, 1);
      assert.match(h.calls[0], /^SELECT/);
    }
  });
}

test("new authorization rejects oversized persisted qualifications before reservation or signing", async () => {
  for (const count of [10, 20, 999]) {
    const h = server("issueVerificationBleAuthorization", count);
    await assert.rejects(h.run({ qualificationToken: "a".repeat(48), qrSn: "LA000000ABCDEF", qrCode: "123456", deviceInfo: { device_id: "LA000000ABCDEF", device_type: "LASER-BLE", ble_name: "LA-ABCDEF", nonce: "0".repeat(32), status: 1 } }), { code: "INVALID_UNIT_COUNT" });
    assert.equal(h.calls.length, 1);
    assert.match(h.calls[0], /SELECT qualification/);
  }
});

test("Mini Program caps normal, experience and supplemental selection by nine and available units", () => {
  let definition;
  vm.runInNewContext(mini, { Page: (p) => { definition = p; }, require: () => ({}), wx: {}, setInterval, clearInterval });
  for (const experience of [false, true]) {
    for (const available of [0, 4, 9, 50, 999]) {
      const p = { ...definition, data: { ...definition.data, session: { role: "teacher" }, customer: {}, selectedTeacher: { teacherId: "3" }, experience, products: [{ remainingCount: available, availableCount: available }] }, setData(data) { Object.assign(this.data, data); }, resetFace() {} };
      p.selectProduct({ detail: { value: 0 } });
      assert.equal(p.data.unitCountMax, Math.min(9, available));
      p.inputUnitCount({ detail: { value: "10" } });
      assert.equal(p.data.unitCount, "10", "must not turn an entered 10 into 1");
      assert.equal(p.data.ready, false);
      p.inputUnitCount({ detail: { value: "9" } });
      assert.equal(p.data.unitCountValid, available >= 9);
    }
  }
});

test("current release keeps the 0.3.79 BLE remainder and the approved 1-9 page ceiling", () => {
  const digest = (s) => crypto.createHash("sha256").update(s).digest("hex");
  let frozen = require("./helpers/ble-prefix-baseline")(read("miniprogram-app/miniprogram/services/ble-verification.js"));
  for (const [start,end] of [["function deviceName(device) {","\nfunction localProtocolError"],["  async discover(qr) {","\n  async connect(device)"]]) {
    const a=frozen.indexOf(start),b=frozen.indexOf(end,a);assert.ok(a>=0&&b>a);frozen=frozen.slice(0,a)+"/* approved scan section */"+frozen.slice(b);
  }
  assert.equal(digest(frozen), "330244426e4d3b66e08fa2a3b6d2eb36cd9518583b6254485f2a271d303a2a47");
  assert.equal(digest(require("./helpers/verification-page-baseline")(mini).replace("Math.min(9,", "Math.min(999,")), "be7401739842cc3f5695856e5f1edd9e48a5295a568df9f4eeee6308578ee72e");
  assert.match(declaration("finalizeVerificationApplicationInternal"), /unitCount < 1 \|\| unitCount > 999/);
});
