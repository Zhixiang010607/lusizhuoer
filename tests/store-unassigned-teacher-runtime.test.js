"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const source = fs.readFileSync(path.join(__dirname, "../cloudfunctions/faceRecognition/index.js"), "utf8");

function extract(name) {
  const start = source.search(new RegExp("^(?:async )?function " + name + "\\(", "m"));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf("\n}", start) + 2);
}
const lines = [{ productId: "5", unitCount: 1 }, { productId: "6", unitCount: 2 }];
const scenarios = [
  ["recharge", "createRechargeApplication", {}, "SELECT 'NEW', 42, "],
  ["gift", "createRechargeApplication", { orderItems: lines, productGifts: [{ retailProductId: "7", unitCount: 1 }] }, "SELECT 'NEW', 42, "],
  ["refund", "createRechargeApplication", { applicationType: "REFUND" }, "SELECT 'REFUND', 42, "],
  ["multi-refund", "createRechargeApplication", { applicationType: "REFUND", action: "createMultiRefundApplication", orderItems: lines }, "SELECT 'REFUND', 42, "],
  ["purchase", "createRetailProductPurchaseApplication", { retailProductId: "7" }, "VALUES (42::bigint, "],
  ["supplement", "createSupplementVerificationApplication", {}, "create_supplement_verification_application( 42::bigint, "],
  ["normal", "createVerificationBleQualification", { verificationType: "NORMAL" }, "'NORMAL', 42, "]
];
const code = Array.from(new Set([
  "activeBusinessCaller", "activeStoreCaller", "listActiveTeachers", "positiveDatabaseId", "sqlText",
  "databaseBoolean", "normalizeRechargeProductGifts", "validateRechargeItems", "rechargeSubmissionKey",
  ...scenarios.map(row => row[1])
])).map(extract).join("\n");

// Execute production handlers with synthetic identities. Stop at the SQL boundary, before any write.
function harness(identity) {
  const isTeacher = identity === "teacher";
  const staffId = { primary: 31, child: 32, teacher: 33 }[identity];
  const account = { role_code: isTeacher ? "teacher" : "store", staff_id: staffId, account_status: "ACTIVE",
    store_id: 42, store_status: "ACTIVE", teacher_id: isTeacher ? 9 : null, teacher_status: "ACTIVE" };
  const reads = [], writes = [];
  const stopped = new Error("intercepted");
  const context = {
    app: () => ({ auth: () => ({ getUserInfo: () => ({ uid: identity }) }) }),
    hasStoreSubaccountBindings: true, getStoreBindingLayout: async () => "stores",
    fail(message, code) { throw Object.assign(new Error(message), { code }); },
    crypto: require("node:crypto"), verificationDeviceType: () => "QA",
    requireVerificationBleSchema() {}, requireVerificationFaceSubjectSchema() {},
    requireVerificationSubmissionSchema() {}, requireRetailProductPurchaseSchema() {},
    requireRechargeSubmissionSchema: () => ({ has_gift_table: true }),
    async executeSql(text) {
      const sql = text.replace(/\s+/g, " ").trim();
      if (/INSERT INTO|SELECT \* FROM public\.create_supplement/.test(sql)) {
        writes.push(sql);
        throw stopped;
      }
      reads.push(sql);
      if (sql.startsWith("SELECT TO_REGPROCEDURE")) return [{ ready: true }];
      if (sql.includes("FROM public.staff_accounts a")) return [account];
      if (sql.includes("FROM public.stores")) return [{ id: 42 }];
      if (sql.includes("FROM public.customers")) return [{ id: 55 }];
      if (sql.includes("FROM public.teachers")) return [{ id: 9 }];
      if (sql.includes("FROM public.retail_products")) return [{ id: 7 }];
      if (sql.includes("FROM public.products")) return [{ id: 5, remaining_count: 9 }];
      if (sql.includes("FROM public.verification_photo_drafts")) return [{ evidence_token: "a".repeat(48) }];
      if (sql.includes("FROM public.customer_product_balances")) return [{ remaining_count: 9 }];
      if (sql.includes("FROM public.verification_ble_qualifications")) return [];
      throw Error("Unexpected query " + sql);
    }
  };
  vm.runInNewContext(code, context);
  return { context, reads, writes, stopped, staffId };
}
const base = { storeId: "42", productId: "5", customerCode: "QA-C", unitCount: 1, clientRequestId: "qa-request",
  faceRequestId: "qa-verified", faceEvidenceToken: "a".repeat(48) };
for (const role of ["primary", "child", "teacher"]) {
  const teacher = role === "teacher";
  test(role + " gets no third party roster, including legacy requests", async () => {
    const h = harness(role);
    const { teachers } = await h.context.listActiveTeachers(base);
    assert.deepEqual(Array.from(teachers, t => t.teacherId), teacher ? ["9"] : []);
    assert.ok(!h.reads.some(sql => sql.includes("FROM public.teachers")));
    if (!teacher) {
      await assert.rejects(h.context.listActiveTeachers({ storeId: "84" }), { code: "FORBIDDEN" });
      await assert.rejects(h.context.createVerificationBleQualification({ ...base, teacherId: "9", verificationType: "EXPERIENCE" }), { code: "FORBIDDEN" });
    }
    assert.equal(h.writes.length, 0);
  });
  for (const [name, handler, options, prefix] of scenarios) {
    test(role + " " + name + " binds only trusted identity, including stale client state", async () => {
      for (const teacherId of [undefined, "", "9", "82", "invalid"]) {
        const h = harness(role);
        const call = h.context[handler]({ ...base, ...options, teacherId, role: "teacher", staffId: 97 });
        if (teacher && teacherId && teacherId !== "9") {
          await assert.rejects(call, { code: "FORBIDDEN" });
          assert.equal(h.writes.length, 0);
          continue;
        }
        await assert.rejects(call, e => e === h.stopped);
        assert.equal(h.writes.length, 1);
        const sql = h.writes[0];
        assert.ok(sql.includes(prefix + (teacher ? "'9'::bigint" : "NULL") + ", '55'::bigint"), sql);
        assert.match(sql, new RegExp("\\b" + h.staffId + "(?:::bigint)?, ''"));
        assert.equal(h.reads.some(q => q.includes("FROM public.teachers")), teacher);
        if (!teacher) assert.ok(h.reads.some(q => q.includes("store_account_bindings_v102")));
        if (name === "gift") assert.match(sql, /inserted\.store_id, inserted\.customer_id, inserted\.teacher_id/);
        if (!teacher) await assert.rejects(h.context[handler]({ ...base, ...options, storeId: "84" }), { code: "FORBIDDEN" });
        assert.equal(h.writes.length, 1);
      }
    });
  }
}
test("existing BLE authorizations finalize with their original recorded teacher and direct writes stay closed", () => {
  assert.match(extract("confirmVerificationBleWorkStarted"), /teacherId: authorization\.teacher_id \? String\(authorization\.teacher_id\) : ""/);
  assert.match(extract("finalizeVerificationApplicationInternal"), /requestedTeacherId \? positiveDatabaseId\(requestedTeacherId, "老师"\) : ""/);
  assert.match(source, /action === "createVerificationApplication"\) \{\s*fail\([^\n]*"BLE_REQUIRED"/);
});

test("legacy Web recharge accepts the empty roster and the retired direct verification path stays disabled", async () => {
  const web = fs.readFileSync(path.join(__dirname, "../store-business.js"), "utf8");
  const select = {};
  const h = harness("child");
  const start = web.indexOf("async function loadActiveTeachers(");
  assert.ok(start >= 0);
  const fn = vm.runInNewContext("(" + web.slice(start, web.indexOf("\n  }", start) + 4) + ")", {
    $: () => select, teacherMode: false, databaseTeachers: [], normalizedTeacherProfile: t => t,
    callCustomerEnrollment: event => h.context.listActiveTeachers(event)
  });
  assert.match(web, /loadActiveTeachers\("rechargeTeacher", "rechargeCreateMessage", \{ optional: true \}\)/);
  await fn("rechargeTeacher", "rechargeCreateMessage", { optional: true });
  assert.equal(select.innerHTML, '<option value="">不指定业务老师</option>');
  assert.equal(select.disabled, false);
  assert.equal(select.textContent, undefined);
  assert.equal(h.writes.length, 0);
});
