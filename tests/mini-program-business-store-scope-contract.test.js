"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const mini = path.join(root, "miniprogram-app", "miniprogram");
const selectedStore = Object.freeze({ id: "42", code: "S0042", name: "测试门店" });
const teacherSession = Object.freeze({ role: "teacher", teacherId: "9", uid: "uid-teacher" });
const storeSession = Object.freeze({ role: "store", storeId: "42", storeCode: "S0042", storeName: "测试门店", uid: "uid-store" });
const scopedLoadActions = new Set([
  "listActiveTeachers",
  "listActiveProducts",
  "getCustomerProductBalances",
  "getTeacherExperienceEntitlements"
]);

function responseFor(action) {
  if (action === "getTeacherBusinessContext") {
    return { teacher: { teacherId: "9", teacherCode: "T0009", teacherName: "测试老师" }, stores: [
      { storeId: "42", storeCode: "S0042", storeName: "测试门店" },
      { storeId: "84", storeCode: "S0084", storeName: "第二门店" }
    ] };
  }
  if (action === "listActiveTeachers") {
    return { teachers: [{ teacherId: "9", teacherCode: "T0009", teacherName: "测试老师" }] };
  }
  if (action === "listActiveProducts") {
    return { products: [{ productId: "6", productCode: "P0006", productName: "测试项目" }] };
  }
  if (action === "getCustomerProductBalances") {
    return {
      balances: [{
        productId: "6", productCode: "P0006", productName: "测试项目",
        purchasedCount: 3, remainingCount: 3
      }]
    };
  }
  if (action === "getTeacherExperienceEntitlements") {
    return {
      entitlements: [{
        productId: "6", productCode: "P0006", productName: "测试项目",
        availableCount: 3
      }]
    };
  }
  throw new Error(`unexpected face action ${action}`);
}

function loadPage(relativeFile, session = teacherSession, submissionOverrides = {}, respond = responseFor) {
  const source = fs.readFileSync(path.join(mini, relativeFile), "utf8");
  const calls = [];
  const persistedStores = [];
  let cameraResetCount = 0;
  let definition = null;
  const sandbox = {
    module: { exports: {} }, exports: {}, console, Date, Math, Promise,
    Page(value) { definition = value; },
    wx: {
      reLaunch() {},
      showModal() {}
    },
    require(id) {
      if (id === "../../services/api") {
        return {
          async callFace(action, payload) {
            calls.push({ action, payload });
            return respond(action);
          }
        };
      }
      if (id === "../../services/session") {
        return {
          requireSession: () => session,
          getSelectedStore: () => session.role === "store" ? selectedStore : null,
          setSelectedStore(store) { persistedStores.push({ ...store }); }
        };
      }
      if (id === "../../services/query-tools") return { businessToday: () => "2026-08-25" };
      if (id === "../../services/customer-capture-photo") return { prepareCustomerCapture: async capture => capture };
      if (id === "../../services/submission") {
        return {
          read: () => null,
          begin: () => ({ clientRequestId: "unused" }),
          clear() {},
          markUncertain() {},
          recover: async () => ({ found: false, complete: false }),
          ...submissionOverrides
        };
      }
      if (id === "../../services/ble-verification") {
        return {
          BleVerificationSession: class {},
          readProgress: () => null,
          saveProgress() {},
          clearProgress() {},
          retryFinalization: async () => null,
          errorFeedback: (error) => ({ message: String(error && error.message || "蓝牙连接失败"), recoverable: true })
        };
      }
      throw new Error(`unexpected require ${id}`);
    }
  };
  vm.runInNewContext(source, sandbox, { filename: relativeFile });
  assert.ok(definition, `${relativeFile} must register a Page`);
  const page = Object.assign({}, definition, {
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) { Object.assign(this.data, patch); },
    selectComponent() { return { reset() { cameraResetCount += 1; } }; }
  });
  return { page, calls, persistedStores, getCameraResetCount: () => cameraResetCount };
}

async function settlePageTasks() {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

function assertScopedCalls(calls, expectedActions, label) {
  for (const action of expectedActions) {
    assert.ok(calls.some((call) => call.action === action), `${label} must load ${action}`);
  }
  const scopedCalls = calls.filter((call) => scopedLoadActions.has(call.action));
  assert.ok(scopedCalls.length, `${label} must make scoped option-loading calls`);
  for (const call of scopedCalls) {
    assert.equal(call.payload?.storeId, selectedStore.id,
      `${label} ${call.action} must carry the teacher-selected storeId`);
  }
}

async function selectFirstTeacherStore(page, calls) {
  await settlePageTasks();
  assert.ok(calls.some((call) => call.action === "getTeacherBusinessContext"), "the business page must load the teacher's active stores");
  assert.equal(page.data.store.id, undefined, "a saved homepage store must not be reused on entry");
  assert.equal(page.data.storeIndex, 0);
  assert.equal(page.data.storeLabels[0], "请选择门店", "the picker must own a real placeholder so choosing its first store always emits a change");
  assert.equal(calls.some((call) => scopedLoadActions.has(call.action)), false, "store-scoped options stay unloaded before the page selection");
  page.selectStore({ detail: { value: 1 } });
  await settlePageTasks();
  assert.equal(page.data.store.id, selectedStore.id);
}

test("teacher recharge selects its store inside the page before loading scoped options", async () => {
  const { page, calls } = loadPage("pages/recharge/index.js");
  page.onLoad({ mode: "NEW" });
  await selectFirstTeacherStore(page, calls);
  assertScopedCalls(calls, ["listActiveProducts"], "recharge");
  assert.equal(calls.some(call => call.action === "listActiveTeachers"), false);
  assert.equal(page.data.selectedTeacher.teacherId, teacherSession.teacherId);
});

test("teacher refund selects its store inside the page before loading scoped options", async () => {
  const { page, calls } = loadPage("pages/recharge/index.js");
  page.onLoad({ mode: "REFUND" });
  await selectFirstTeacherStore(page, calls);
  await page.customerConfirmed({ detail: { customer: { customerCode: "C0001", customerName: "测试客户" } } });
  assertScopedCalls(calls, ["getCustomerProductBalances"], "refund");
  assert.equal(calls.some(call => call.action === "listActiveTeachers"), false);
  assert.equal(page.data.selectedTeacher.teacherId, teacherSession.teacherId);
});

test("teacher recharge and refund bind the authenticated self at every offered store without a store teacher roster", async () => {
  for (const mode of ["NEW", "REFUND"]) {
    const { page, calls } = loadPage("pages/recharge/index.js", teacherSession, {}, action => {
      assert.notEqual(action, "listActiveTeachers", "teacher identity must not depend on a second parallel roster read");
      return responseFor(action);
    });
    page.onLoad({ mode });
    await selectFirstTeacherStore(page, calls);
    for (const storeIndex of [1, 2, 1]) {
      page.selectStore({ detail: { value: storeIndex } });
      await settlePageTasks();
      await page.customerConfirmed({ detail: { customer: { customerCode: "QA-CUSTOMER", customerName: "示例客户" } } });
      page.setData({ selectedProduct: { productId: "6", usableCount: 3 } });
      page.inputCount({ detail: { value: "1" } });
      assert.equal(page.data.ready, true);
      assert.equal(page.data.selectedTeacher.teacherId, teacherSession.teacherId);
      assert.equal(page.data.store.id, storeIndex === 1 ? "42" : "84");
      assert.doesNotMatch(page.data.message, /老师.*名单/);
    }
  }
});

test("recharge rejects missing or different authenticated teacher identity before offering stores", async () => {
  for (const authenticatedTeacher of [undefined, { teacherId: "" }, { teacherId: "other-teacher" }]) {
    const { page } = loadPage("pages/recharge/index.js", teacherSession, {}, action => {
      assert.equal(action, "getTeacherBusinessContext");
      return { ...responseFor(action), teacher: authenticatedTeacher };
    });
    page.onLoad({ mode: "NEW" });
    await settlePageTasks();
    assert.equal(page.data.stores.length, 0);
    assert.equal(page.data.selectedTeacher, null);
    assert.equal(page.data.ready, false);
    assert.match(page.data.message, /退出并重新登录/);
  }
});

test("archived teacher or failed context cannot reuse a previously confirmed recharge identity", async () => {
  for (const code of ["ARCHIVED", "UNAUTHENTICATED", "FUNCTION_INVOCATION_FAILED"]) {
    let failed = false;
    const { page, calls } = loadPage("pages/recharge/index.js", teacherSession, {}, action => {
      if (action === "getTeacherBusinessContext" && failed) throw Object.assign(Error(code), { code });
      return responseFor(action);
    });
    page.onLoad({ mode: "NEW" });
    await selectFirstTeacherStore(page, calls);
    assert.equal(page.data.selectedTeacher.teacherId, teacherSession.teacherId);
    failed = true;
    await page.loadTeacherStores();
    assert.equal(page.data.stores.length, 0);
    assert.equal(page.data.selectedTeacher, null);
    assert.equal(page.data.ready, false);
    assert.equal(page._businessTeacher, null);
    assert.equal(page.data.message, code);
  }
});

test("late recharge teacher contexts and unloaded pages cannot replace a newer identity", async () => {
  const pending = [];
  const { page } = loadPage("pages/recharge/index.js", teacherSession, {}, action => {
    assert.equal(action, "getTeacherBusinessContext");
    return new Promise(resolve => pending.push(resolve));
  });
  page.setData({ session: teacherSession });
  const first = page.loadTeacherStores();
  const second = page.loadTeacherStores();
  pending[1](responseFor("getTeacherBusinessContext"));
  await second;
  pending[0]({ teacher: { teacherId: "unrelated" }, stores: [] });
  await first;
  assert.equal(page._businessTeacher.teacherId, teacherSession.teacherId);
  assert.equal(page.data.stores.length, 2);
  const third = page.loadTeacherStores();
  page.onUnload();
  pending[2](responseFor("getTeacherBusinessContext"));
  await third;
  assert.equal(page._businessTeacher, null);
  assert.equal(page.data.ready, false);
});

test("simultaneous recharge pages keep teacher identities independent", async () => {
  const pages = ["9", "10"].map(id => loadPage("pages/recharge/index.js", { ...teacherSession, teacherId: id, uid: "qa-" + id }, {}, action => ({
    ...responseFor(action), ...(action === "getTeacherBusinessContext" ? { teacher: { teacherId: id, teacherName: "示例老师" } } : {})
  })));
  pages.forEach(({ page }) => page.onLoad({ mode: "NEW" }));
  await settlePageTasks();
  pages.forEach(({ page }) => page.selectStore({ detail: { value: 1 } }));
  await settlePageTasks();
  assert.deepEqual(pages.map(({ page }) => page.data.selectedTeacher.teacherId), ["9", "10"]);
});

test("teacher NORMAL verification selects its store inside the page", async () => {
  const { page, calls } = loadPage("pages/verification/index.js");
  page.onLoad({ mode: "NORMAL" });
  await selectFirstTeacherStore(page, calls);
  await page.customerConfirmed({ detail: { customer: { customerCode: "C0001", customerName: "测试客户" } } });
  assertScopedCalls(calls, ["getCustomerProductBalances"], "NORMAL verification");
  assert.equal(calls.some(call => call.action === "listActiveTeachers"), false);
});

test("teacher EXPERIENCE verification selects its store inside the page", async () => {
  const { page, calls } = loadPage("pages/verification/index.js");
  page.onLoad({ mode: "EXPERIENCE" });
  await selectFirstTeacherStore(page, calls);
  await page.customerConfirmed({ detail: { customer: { customerCode: "C0001", customerName: "测试客户" } } });
  assertScopedCalls(calls, ["getTeacherExperienceEntitlements"], "EXPERIENCE verification");
  assert.equal(calls.some(call => call.action === "listActiveTeachers"), false);
});

test("teacher customer creation selects and persists its store inside the page and clears old form state", async () => {
  const { page, calls, persistedStores, getCameraResetCount } = loadPage("pages/customer-create/index.js");
  page.onLoad();
  await settlePageTasks();
  assert.ok(calls.some((call) => call.action === "getTeacherBusinessContext"));
  page.setData({ name: "旧客户", birthDate: "2001-01-01", notes: "旧门店资料", consent: true, captureReady: true });
  page.selectStore({ detail: { value: 1 } });
  assert.equal(page.data.store.id, "42");
  assert.equal(page.data.name, "");
  assert.equal(page.data.birthDate, "");
  assert.equal(page.data.notes, "");
  assert.equal(page.data.consent, false);
  assert.equal(page.data.captureReady, false);
  assert.equal(getCameraResetCount(), 1);
  assert.equal(persistedStores.length, 1);
  assert.equal(persistedStores[0].id, "42");
});

test("switching a teacher business page store clears every old-store customer, option, face, and form value", async () => {
  const rechargeHarness = loadPage("pages/recharge/index.js");
  rechargeHarness.page.onLoad({ mode: "NEW" });
  await selectFirstTeacherStore(rechargeHarness.page, rechargeHarness.calls);
  rechargeHarness.page.setData({
    customer: { customerCode: "OLD" }, selectedTeacher: { teacherId: "9" }, teacherOptionsReady: true,
    selectedProduct: { productId: "6" }, productIndex: 0, unitCount: "9", note: "旧门店留言", ready: true
  });
  rechargeHarness.page.selectStore({ detail: { value: 2 } });
  assert.equal(rechargeHarness.page.data.store.id, "84");
  assert.equal(rechargeHarness.page.data.customer, null);
  assert.equal(rechargeHarness.page.data.selectedTeacher.teacherId, teacherSession.teacherId,
    "switching stores preserves only the same server-confirmed self, never a store-scoped teacher choice");
  assert.equal(rechargeHarness.page.data.selectedProduct, null);
  assert.equal(rechargeHarness.page.data.unitCount, "");
  assert.equal(rechargeHarness.page.data.note, "");
  assert.equal(rechargeHarness.page.data.ready, false);

  const verificationHarness = loadPage("pages/verification/index.js");
  verificationHarness.page.onLoad({ mode: "NORMAL" });
  await selectFirstTeacherStore(verificationHarness.page, verificationHarness.calls);
  verificationHarness.page.setData({
    customer: { customerCode: "OLD" }, selectedTeacher: { teacherId: "9" }, selectedProduct: { productId: "6" },
    note: "旧门店留言", captureReady: true, faceVerified: true, faceRequestId: "old-face",
    faceEvidenceToken: "a".repeat(48), faceMessage: "旧验证", ready: true
  });
  verificationHarness.page.selectStore({ detail: { value: 2 } });
  assert.equal(verificationHarness.page.data.store.id, "84");
  assert.equal(verificationHarness.page.data.customer, null);
  assert.equal(verificationHarness.page.data.selectedTeacher.teacherId, teacherSession.teacherId);
  assert.equal(verificationHarness.page.data.selectedProduct, null);
  assert.equal(verificationHarness.page.data.note, "");
  assert.equal(verificationHarness.page.data.captureReady, false);
  assert.equal(verificationHarness.page.data.faceVerified, false);
  assert.equal(verificationHarness.page.data.faceEvidenceToken, "");
  assert.equal(verificationHarness.page.data.ready, false);
});

test("store accounts use only their bound store and never fetch the teacher business context", async () => {
  for (const [pageName, options] of [["recharge", { mode: "NEW" }], ["verification", { mode: "NORMAL" }], ["customer-create", undefined], ["product-purchase", undefined]]) {
    const { page, calls } = loadPage(`pages/${pageName}/index.js`, storeSession);
    page.onLoad(options);
    await settlePageTasks();
    assert.equal(page.data.store.id, selectedStore.id);
    assert.equal(calls.some((call) => call.action === "getTeacherBusinessContext"), false);
  }
});

test("teacher business pages embed store selection in the first normal card and never restore a standalone store step", () => {
  for (const pageName of ["customer-create", "recharge", "product-purchase", "verification"]) {
    const markup = fs.readFileSync(path.join(mini, "pages", pageName, "index.wxml"), "utf8");
    assert.match(markup, /<store-search wx:if="\{\{session\.role === 'teacher'\}\}"[^>]+bindchange="selectStore"/,
      `${pageName} must keep the teacher fuzzy store search inside a regular business card`);
    if (pageName === "customer-create") assert.match(markup, /class="business-context"/);
    else assert.doesNotMatch(markup, /class="business-context"/);
    assert.doesNotMatch(markup, /store-picker-card|第一步：\s*选择办理门店/,
      `${pageName} must not render a standalone store-selection step`);
    assert.doesNotMatch(markup, /<view wx:if="\{\{store\.id\}\}" class="(?:create-workspace|workflow-grid)"/,
      `${pageName} must render the complete workflow before a store is selected`);
  }
});

const sevenEntries = [
  ["客户建立", "customer-create", {}], ["办卡充值", "recharge", { mode: "NEW" }],
  ["产品购买", "product-purchase", {}], ["退费申请", "recharge", { mode: "REFUND" }],
  ...["NORMAL", "SUPPLEMENT", "EXPERIENCE"].map(mode => [mode, "verification", { mode }])
];
test("all mini-program teacher-roster callers are covered by the teacher/store business-entry matrix", () => {
  const callers = [];
  for (const directory of fs.readdirSync(path.join(mini, "pages"))) {
    const file = path.join(mini, "pages", directory, "index.js");
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8").includes('callFace("listActiveTeachers"')) callers.push(directory);
  }
  assert.deepEqual(callers, []);
  for (const directory of ["product-purchase", "recharge", "verification", "customer-create"]) {
    const source = fs.readFileSync(path.join(mini, "pages", directory, "index.js"), "utf8");
    assert.doesNotMatch(source, /当前老师不在该门店|可办理老师名单/);
  }
});
for (const [label, name, options] of sevenEntries) {
  test(`${label}: independent teacher uses confirmed self and can choose either active store without a roster read`, async () => {
    const { page, calls } = loadPage(`pages/${name}/index.js`, teacherSession, {}, action => {
      assert.notEqual(action, "listActiveTeachers");
      return responseFor(action);
    });
    page.onLoad(options);
    await selectFirstTeacherStore(page, calls);
    page.selectStore({ detail: { value: 2 } });
    await settlePageTasks();
    assert.equal(page.data.store.id, "84");
    if (name !== "customer-create") assert.equal(page.data.selectedTeacher.teacherId, teacherSession.teacherId);
    assert.doesNotMatch(page.data.message, /老师.*名单/);
  });

  for (const failure of ["missing", "mismatch", "ARCHIVED", "UNAUTHENTICATED", "NETWORK"]) {
    test(`${label}: ${failure} teacher context never exposes stores or enables business`, async () => {
      const { page } = loadPage(`pages/${name}/index.js`, teacherSession, {}, action => {
        assert.equal(action, "getTeacherBusinessContext");
        if (!["missing", "mismatch"].includes(failure)) throw Object.assign(Error(failure), { code: failure });
        return { ...responseFor(action), teacher: failure === "missing" ? undefined : { teacherId: "other-person" } };
      });
      page.onLoad(options);
      await settlePageTasks();
      assert.equal(page.data.stores.length, 0);
      assert.equal(page.data.store.id, undefined);
      assert.equal(page.data.error, true);
      assert.notEqual(page.data.ready, true);
      assert.doesNotMatch(page.data.message, /老师.*名单/);
    });
  }

  for (const isPrimary of [true, false]) {
    test(`${label}: store ${isPrimary ? "primary" : "subaccount"} remains fixed to its bound store`, async () => {
      const { page, calls } = loadPage(`pages/${name}/index.js`, { ...storeSession, canManageStoreSubaccounts: isPrimary });
      page.onLoad(options);
      await settlePageTasks();
      if (options.mode === "EXPERIENCE") {
        assert.equal(calls.length, 0, "store EXPERIENCE entry remains forbidden");
        return;
      }
      const before = calls.length;
      page.selectStore({ detail: { value: 2 } });
      assert.equal(page.data.store.id, selectedStore.id);
      assert.equal(calls.length, before);
      assert.equal(calls.some(call => call.action === "getTeacherBusinessContext"), false);
      for (const call of calls) assert.equal(call.payload?.storeId, selectedStore.id);
    });
  }

  if (name !== "customer-create" && options.mode !== "EXPERIENCE") {
    test(`${label}: store has no roster request or teacher picker and can continue unassigned`, async () => {
      const { page, calls } = loadPage(`pages/${name}/index.js`, storeSession, {}, action => {
        if (action === "listActiveTeachers") throw Error("示例网络中断");
        return responseFor(action);
      });
      page.onLoad(options);
      await settlePageTasks();
      assert.equal(page.data.store.id, selectedStore.id);
      assert.equal(page.data.teacherOptionsReady, true);
      assert.equal(page.data.selectedTeacher, null);
      assert.equal(page.selectTeacher, undefined);
      assert.equal(calls.some(call => call.action === "listActiveTeachers"), false);
      assert.doesNotMatch(page.data.message, /老师.*名单|禁止核销|禁止提交/);
      assert.equal(calls.some(call => call.action === "getTeacherBusinessContext"), false);
    });
  }
}
test("supplement recovery read failure keeps lock and hides technical database details", async () => {
  let clears = 0;
  const { page } = loadPage("pages/verification/index.js", teacherSession, {
    read: () => ({ clientRequestId: "same-request" }),
    recover: async () => { throw Error("column usage.id does not exist (SQLSTATE 42703)"); },
    clear() { clears++; }
  });
  page.setData({ session: teacherSession, supplement: true, locked: true, store: selectedStore });
  await page.recoverSupplementPending();
  assert.equal(page.data.locked, true); assert.equal(page.data.recovering, false); assert.equal(clears, 0);
  assert.doesNotMatch(page.data.message, /SQLSTATE|usage\.id/);
  assert.match(page.data.message, /继续锁定/);
});
for (const [label, name, options] of sevenEntries) {
  test(`${label}: editing the selected store clears dependent state and does not fetch unscoped data`, async () => {
    const { page, calls, persistedStores } = loadPage(`pages/${name}/index.js`);
    page.onLoad(options);
    await selectFirstTeacherStore(page, calls);
    page.setData({ customer: { customerCode: "OLD" }, selectedProduct: { id: "old" },
      name: "旧资料", birthDate: "2000-01-01", notes: "旧备注", note: "旧备注", unitCount: "3",
      captureReady: true, consent: true, ready: true, faceVerified: true, faceEvidenceToken: "old-token" });
    const before = calls.length;
    page.selectStore({ detail: { value: 0 } });
    await settlePageTasks();
    assert.equal(page.data.store.id, "");
    assert.equal(persistedStores.at(-1).id, "");
    assert.equal(calls.length, before, "clearing selection must not start requests without a store");
    if (name === "customer-create") {
      assert.equal(page.data.name, ""); assert.equal(page.data.birthDate, "");
      assert.equal(page.data.consent, false); assert.equal(page.data.captureReady, false);
    } else {
      assert.equal(page.data.customer, null); assert.equal(page.data.selectedProduct, null);
      assert.equal(page.data.unitCount, ""); assert.equal(page.data.note, ""); assert.equal(page.data.ready, false);
    }
    if (name === "verification") { assert.equal(page.data.faceVerified, false); assert.equal(page.data.faceEvidenceToken, ""); }
    page.selectStore({ detail: { value: 2 } });
    await settlePageTasks();
    assert.equal(page.data.store.id, "84", "filtered results must use the original store index");
    page.selectStore({ detail: { value: 2.5 } });
    page.selectStore({ detail: { value: 999 } });
    assert.equal(page.data.store.id, "84");
    page.setData({ busy: true }); page.selectStore({ detail: { value: 0 } });
    assert.equal(page.data.store.id, "84");
    page.setData({ busy: false });
    for (const flag of name === "verification" ? ["locked", "verifying", "bleRunning"] : name === "customer-create" ? [] : ["locked"]) {
      page.setData({ [flag]: true }); page.selectStore({ detail: { value: 0 } });
      assert.equal(page.data.store.id, "84", `${flag} must prevent clearing the original store`);
      page.setData({ [flag]: false });
    }
    if (name === "verification") {
      page.setData({ qualificationActive: true, bleAuthorizationSent: true }); page.selectStore({ detail: { value: 1 } });
      assert.equal(page.data.store.id, "84", "issued device authorization cannot switch store");
      page.setData({ qualificationActive: false, bleAuthorizationSent: false });
    }
    page.setData({ busy: false, session: storeSession }); page.selectStore({ detail: { value: 1 } });
    assert.equal(page.data.store.id, "84", "store account cannot invoke teacher store switching");
  });
}

test("store-scoped controls stay disabled until the embedded store and customer flow is ready", () => {
  const recharge = fs.readFileSync(path.join(mini, "pages", "recharge", "index.wxml"), "utf8");
  const purchase = fs.readFileSync(path.join(mini, "pages", "product-purchase", "index.wxml"), "utf8");
  const verification = fs.readFileSync(path.join(mini, "pages", "verification", "index.wxml"), "utf8");

  for (const form of [recharge, purchase, verification]) {
    assert.match(form, /<view wx:if="\{\{session\.role === 'store'\}\}" class="field">\s*<text class="field-label">业务老师<\/text>\s*<view class="readonly-field">未指定<\/view>/);
    assert.doesNotMatch(form, /bindchange="selectTeacher"/);
  }
  assert.match(recharge, /<input[^>]*bindinput="inputCount"[^>]*disabled="\{\{!customer \|\| busy\}\}"/,
    "recharge unit entry must be disabled before a customer is confirmed");
  assert.match(recharge, /<textarea[^>]*disabled="\{\{!customer\}\}"[^>]*placeholder="\{\{customer \?/,
    "recharge notes must be disabled before a customer is confirmed");

  assert.match(purchase, /<input[^>]*disabled="\{\{!customer\}\}"[^>]*placeholder="\{\{customer \?/,
    "product-purchase units must be disabled before a customer is confirmed");
  assert.match(purchase, /<textarea[^>]*disabled="\{\{!customer\}\}"[^>]*placeholder="\{\{customer \?/,
    "product-purchase notes must be disabled before a customer is confirmed");

  assert.match(verification, /<camera-capture wx:elif="\{\{customer && selectedProduct && teacherReady && unitCountValid && !qualificationActive\}\}"/,
    "verification camera access must wait for the complete scoped selection while allowing a store to omit the teacher");
  assert.match(verification, /<textarea[^>]*disabled="\{\{qualificationActive \|\| !customer\}\}"[^>]*placeholder="\{\{customer \?/,
    "verification notes must be disabled before a customer is confirmed");
});

test("teacher home business entries navigate directly and never require a homepage store selection", () => {
  const source = fs.readFileSync(path.join(mini, "pages", "home", "index.js"), "utf8");
  assert.match(source, /ensureBusinessStore\(\)\s*\{\s*if \(this\.data\.session\.role === "teacher"\) return true;/,
    "teacher business entry must never be blocked by a homepage store picker");
  for (const route of ["customer-create/index", "recharge/index", "product-purchase/index", "verification/index"]) {
    assert.ok(source.includes(`/pages/${route}`), `teacher home must navigate directly to ${route}`);
  }
  assert.doesNotMatch(source, /pages\/(?:customer-create|recharge|product-purchase|verification)\/index[^`"']*storeId=/,
    "the homepage must not preselect or pass a store before the business page opens");
});

for (const frozenCount of [0, 8, 10]) {
  test(`refund form respects ${frozenCount} frozen units without subtracting twice`, async () => {
    const usableCount = 10 - frozenCount;
    const {page} = loadPage("pages/recharge/index.js", {role:"store"}, {}, action =>
      action === "getCustomerProductBalances"
        ? {balances:[{productId:"6",productName:"示例",purchasedCount:25,bookRemainingCount:10,remainingCount:usableCount,usableCount,frozenCount}]}
        : responseFor(action));
    page.onLoad({mode:"REFUND"});
    await settlePageTasks();
    await page.customerConfirmed({detail:{customer:{customerCode:"C1",customerName:"示例"}}});
    page.selectProduct({detail:{value:0}});
    assert.equal(page.data.selectedProduct.remainingCount,10);
    assert.equal(page.data.selectedProduct.frozenCount,frozenCount);
    assert.equal(page.data.selectedProduct.usableCount,usableCount);
    for (const count of [0,1,2,3,10,11,25]) {
      page.inputCount({detail:{value:String(count)}});
      assert.equal(page.data.ready,count>0 && count<=usableCount);
    }
  });
}

for (const mode of ["NORMAL", "SUPPLEMENT"]) {
  for (const identity of ["primary", "child", "teacher"]) {
    test(identity + " " + mode + " keeps the trusted teacher in both pending intent and request", async () => {
      const session = identity === "teacher" ? teacherSession : { ...storeSession, uid: "qa-" + identity };
      const intents = [];
      const { page, calls } = loadPage("pages/verification/index.js", session, {
        begin(type, payload) { intents.push({ type, payload }); return { clientRequestId: "qa-intent" }; }
      }, () => { throw Error("stop at API boundary"); });
      page.setData({
        session, store: selectedStore, customer: { customerCode: "QA-C" },
        selectedTeacher: { teacherId: "9" }, selectedProduct: { productId: "5" },
        unitCount: "2", unitCountMax: 4, teacherOptionsReady: true, ready: true,
        faceRequestId: "qa-verified", faceEvidenceToken: "a".repeat(48), supplement: mode === "SUPPLEMENT"
      });
      await page.submit();
      assert.equal(intents.length, 1);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].action, mode === "NORMAL" ? "createVerificationBleQualification" : "createSupplementVerificationApplication");
      const { payload } = calls[0];
      assert.equal(payload.teacherId, identity === "teacher" ? "9" : "");
      assert.equal(intents[0].payload.teacherId, payload.teacherId);
      assert.equal(payload.unitCount, 2);
      assert.equal(payload.storeId, selectedStore.id);
      assert.equal(payload.clientRequestId, "qa-intent");
      if (mode === "NORMAL") {
        assert.equal(payload.faceRequestId, page.data.faceRequestId);
        assert.equal(payload.faceEvidenceToken, "a".repeat(48));
      }
    });
  }
}
