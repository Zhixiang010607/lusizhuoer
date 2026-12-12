"use strict";

const assert = require("node:assert/strict");
const fs = require("./helpers/presentation-source");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const mini = path.join(root, "miniprogram-app", "miniprogram");
const read = (...parts) => fs.readFileSync(path.join(mini, ...parts), "utf8");
const dashboard = require(path.join(mini, "services", "home-dashboard.js"));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function loadHome(callStaff, navigateTo = () => {}, callFace = async () => ({})) {
  let definition;
  vm.runInNewContext(read("pages", "home", "index.js"), {
    Page(value) { definition = value; },
    require(id) {
      if (id === "../../services/review-notifications") return { subscribe: () => () => {} };
      if (id === "../../services/api") return { callFace, callStaff };
      if (id === "../../services/session") {
        return { requireSession: () => null, getSelectedStore: () => null, setSelectedStore() {}, signOut: async () => {} };
      }
      if (id === "../../services/home-dashboard") return dashboard;
      if (id === "../../services/hq-dashboard-report") return { createReportPdf: () => ({ bytes: new Uint8Array(), pages: 1 }), safeFilename: () => "report" };
      throw new Error(`unexpected home dependency ${id}`);
    },
    wx: { navigateTo, reLaunch() {}, getFileSystemManager: () => ({}) },
    console, Date, Math, Promise, String, Number, Boolean, Object, encodeURIComponent
  }, { filename: "pages/home/index.js" });
  assert.ok(definition);
  return Object.assign({}, definition, {
    data: clone(definition.data),
    setData(patch, complete) {
      Object.assign(this.data, patch);
      if (typeof complete === "function") complete.call(this);
    }
  });
}

test("HQ time periods exactly reuse the store and teacher range menu", () => {
  const originalNow = Date.now;
  Date.now = () => Date.parse("2026-08-25T03:00:00.000Z");
  try {
    assert.deepEqual(dashboard.HQ_PERIOD_OPTIONS, dashboard.RANGE_OPTIONS);
    assert.deepEqual(dashboard.hqRange("QUARTER"), { startDate: "2026-07-01", endDate: "2026-08-25" });
    assert.deepEqual(dashboard.hqRange("ALL"), { startDate: "", endDate: "" });
  } finally {
    Date.now = originalNow;
  }
});

test("HQ overview and ranking clear stale scope data before requests and keep it clear after failure", async () => {
  const overview = deferred();
  const ranking = deferred();
  const page = loadHome(async (action, payload) => {
    assert.equal(action, "getHqDashboard");
    return payload.mode === "overview" ? overview.promise : ranking.promise;
  });
  Object.assign(page.data, {
    session: { role: "hq" }, hqPeriod: "MONTH", hqDimension: "store",
    hqMetrics: [{ label: "旧指标" }], hqCharts: [{ title: "旧图表" }], hqLoadedAt: "12:34:56",
    hqScopeDetailText: "旧范围", hqRanking: [{ entityId: "OLD" }],
    hqRankingPage: { page: 9, total: 900, totalPages: 9 }, hqRankingInput: "9", hqRankingScrollLeft: 640
  });

  const loading = page.loadHqHome(1);
  assert.equal(page.data.hqMetrics.length, 0);
  assert.equal(page.data.hqCharts.length, 0);
  assert.equal(page.data.hqRanking.length, 0);
  assert.equal(page.data.hqRankingPage.total, 0);
  assert.equal(page.data.hqRankingInput, "1");
  assert.equal(page.data.hqRankingScrollLeft, 0);
  assert.equal(page.data.hqLoadedAt, "—");

  overview.reject(new Error("overview failed"));
  ranking.reject(new Error("ranking failed"));
  await loading;
  assert.equal(page.data.hqMetrics.length, 0);
  assert.equal(page.data.hqCharts.length, 0);
  assert.equal(page.data.hqRanking.length, 0);
  assert.equal(page.data.hqRankingPage.total, 0);
  assert.equal(page.data.hqRankingError, "ranking failed");
  assert.equal(page.data.message, "overview failed");
});

test("HQ ranking resets horizontal position for page and retry requests and rejects out-of-range jumps", async () => {
  const calls = [];
  let active = deferred();
  const page = loadHome(async (action, payload) => {
    calls.push({ action, payload });
    return active.promise;
  });
  Object.assign(page.data, {
    session: { role: "hq" }, hqPeriod: "MONTH", hqDimension: "store",
    hqRanking: [{ entityId: "OLD" }], hqRankingPage: { page: 1, total: 300, totalPages: 3 },
    hqRankingInput: "4", hqRankingScrollLeft: 0
  });

  page.rememberHqRankingScroll({ detail: { scrollLeft: 480 } });
  const secondPage = page.loadHqRanking(2);
  assert.equal(page.data.hqRankingScrollLeft, 0);
  assert.equal(page.data.hqRanking.length, 0);
  assert.equal(page.data.hqRankingPage.total, 0);
  active.reject(new Error("page failed"));
  await secondPage;
  assert.equal(page.data.hqRanking.length, 0);
  assert.equal(page.data.hqRankingPage.page, 1);

  page.data.hqRankingPage = { page: 1, total: 300, totalPages: 3 };
  page.data.hqRankingInput = "4";
  const callCount = calls.length;
  page.jumpHqPage();
  assert.equal(calls.length, callCount);
  assert.equal(page.data.message, "请输入 1 至 3 之间的页码");

  active = deferred();
  page.rememberHqRankingScroll({ detail: { scrollLeft: 320 } });
  const retry = page.retryHqRanking();
  assert.equal(page.data.hqRankingScrollLeft, 0);
  assert.equal(calls.at(-1).payload.pageNumber, 2);
  active.resolve({ ranking: { rows: [], total: 0, pageNumber: 1, pageSize: 100, totalPages: 1, businessTotal: 0 } });
  await retry;
});

test("HQ ranking keeps uniform columns and scrolls only inside its table", () => {
  const wxml = read("pages", "home", "index.wxml");
  const wxss = read("pages", "home", "index.wxss");
  assert.match(wxml, /class="hq-ranking-scroll"[^>]*scroll-x="true"/);
  assert.match(wxml, /class="hq-ranking-list"/);
  assert.match(wxml, /class="hq-ranking-row hq-ranking-table-head"/);
  const ranking = wxml.slice(wxml.indexOf('<view class="hq-ranking-list">'), wxml.indexOf('<view wx:else class="hq-ranking-notice">'));
  assert.doesNotMatch(ranking, /list-row-number|序号|index \+ 1/);
  assert.match(ranking, /hq-ranking-rank">\{\{item.rank\}\}/);
  assert.match(ranking, /wx:if="\{\{item.profileRef\}\}"[^>]*hq-ranking-link[^>]*role="link"[^>]*data-id="\{\{item.entityId\}\}"[^>]*data-dimension="\{\{hqDimension\}\}"[^>]*bindtap="openHqRankedProfile"/);
  assert.match(ranking, /wx:else class="hq-ranking-name"/);
  assert.match(wxss, /\.hq-ranking-card > \.hq-ranking-link\s*\{[^}]*text-decoration:\s*underline/);
  assert.match(wxss, /\.hq-ranking-list\s*\{[^}]*width:\s*auto;[^}]*min-width:\s*100%;[^}]*display:\s*inline-table;[^}]*table-layout:\s*auto;[^}]*overflow:\s*visible;[^}]*border:[^}]*border-radius:/s);
  assert.match(wxss, /\.hq-ranking-row\s*\{[^}]*display:\s*table-row;/s);
  assert.match(wxss, /\.hq-ranking-row > text\s*\{[^}]*display:\s*table-cell;[^}]*white-space:\s*nowrap;/s);
});

test("HQ ranking profile links preserve cross-page ranks, master-code identity and read-only scope", async () => {
  const navigations = [], calls = [];
  const page = loadHome(async (action, payload) => {
    calls.push({ action, payload });
    return { ranking: { dimension: payload.dimension, rankingMetric: payload.rankingMetric, productId: payload.productId,
      pageNumber: 2, pageSize: 10, totalPages: 2, total: 14,
      rows: [
        { entityId: '17', entityCode: payload.dimension === 'store' ? 'STR/QA' : 'TCH/QA', entityName: '合成名称', recharge: 20 },
        { entityId: '0', entityCode: 'UNASSIGNED', entityName: '未指定老师', recharge: 5 },
        { entityId: '18', entityCode: '', entityName: '缺少主档代码', recharge: 1 }
      ] } };
  }, value => navigations.push(value.url));
  Object.assign(page.data, { session: { role: 'hq' }, hqPeriod: 'ALL' });
  const tap = (id, dimension) => page.openHqRankedProfile({ currentTarget: { dataset: { id, dimension, ref: 'forged' } } });
  for (const dimension of ['store', 'teacher']) {
    page.data.hqDimension = dimension;
    await page.loadHqRanking(2);
    assert.equal(page.data.hqRanking[0].rank, 11);
    assert.equal(page.data.hqRanking[1].rank, 12);
    assert.equal(page.data.hqRanking[1].profileRef, '');
    assert.equal(page.data.hqRanking[2].profileRef, '');
    const before = clone(page.data), reads = calls.length;
    tap('17', dimension);
    assert.equal(navigations.at(-1), dimension === 'store'
      ? '/pages/store-detail/index?storeRef=STR%2FQA' : '/pages/teacher-detail/index?teacherRef=TCH%2FQA');
    assert.deepEqual(clone(page.data), before);
    const count = navigations.length;
    for (const invalid of ['0', '18', '999', '17?teacherRef=1']) tap(invalid, dimension);
    tap('17', dimension === 'store' ? 'teacher' : 'store');
    tap('17', 'project');
    page.data.hqRankingLoading = true; tap('17', dimension); page.data.hqRankingLoading = false;
    page.data.hqRankingError = '读取失败'; tap('17', dimension); page.data.hqRankingError = '';
    for (const role of ['teacher', 'store', '']) { page.data.session.role = role; tap('17', dimension); }
    page.data.session.role = 'hq';
    assert.equal(navigations.length, count);
    assert.equal(calls.length, reads);
  }
  assert(calls.every(call => call.action === 'getHqDashboard' && call.payload.mode === 'ranking' && call.payload.pageSize === 10));
  const config = JSON.parse(read('app.json'));
  const routes = [...config.pages, ...config.subPackages.flatMap(pack => pack.pages.map(p => pack.root + '/' + p))];
  assert(routes.includes('pages/teacher-detail/index'));
  assert(routes.includes('pages/store-detail/index'));
});

test("HQ invalid custom range cancels pending work and clears the previous scope", () => {
  const page = loadHome(async () => ({}));
  Object.assign(page.data, {
    hqStart: "2026-08-30", hqEnd: "2026-08-25",
    hqMetrics: [{ label: "旧指标" }], hqCharts: [{ title: "旧图表" }],
    hqRanking: [{ entityId: "OLD" }], hqRankingPage: { page: 4, total: 400, totalPages: 4 },
    hqRankingInput: "4", hqRankingScrollLeft: 520
  });
  page._hqHomeRequestEpoch = 7;
  page._hqRankingRequestEpoch = 9;

  page.applyHqRange();

  assert.equal(page._hqHomeRequestEpoch, 8);
  assert.equal(page._hqRankingRequestEpoch, 10);
  assert.equal(page.data.hqMetrics.length, 0);
  assert.equal(page.data.hqCharts.length, 0);
  assert.equal(page.data.hqRanking.length, 0);
  assert.equal(page.data.hqRankingPage.total, 0);
  assert.equal(page.data.hqRankingScrollLeft, 0);
  assert.equal(page.data.error, true);
});

test("HQ overview failure does not present default totals as confirmed zero", async () => {
  const page = loadHome(async (action, input) => {
    if (action === "listProducts") return { products: [] };
    if (input.mode === "overview") throw new Error("overview unavailable");
    if (input.mode === "product-summary") return { productSummary: { rows: [{ productId: "1", productName: "示例项目" }], total: 1, pageNumber: 1, pageSize: 10, totalPages: 1 } };
    return { ranking: { rows: [], dimension: "store", rankingMetric: "recharge", productId: "", total: 0 } };
  });
  await page.loadHqHome();
  assert.equal(page.data.hqProjectSummaryRows.length, 1);
  assert.equal(page.data.hqProjectSummaryTotalsReady, false);
  let retries = 0;
  page.loadHqHome = async () => { retries++; };
  await page.retryHqProjectSummary();
  assert.equal(retries, 1, "retry must restore the unavailable totals as well as the row page");
});

test("HQ summary reads beyond ten projects, preserves global totals and retries the complete table", async () => {
  const reads = [], projects = Array.from({ length: 15 }, (_, i) => ({ entityId: String(i + 1), entityName: `项目${i + 1}`, recharge: i }));
  let failSecond = false;
  const page = loadHome(async (action, input) => {
    if (action === "listProducts") return { products: [] };
    if (input.mode === "overview") return { totals: { recharge: 987, verification: 654 } };
    if (input.mode === "ranking") return { ranking: { dimension: "store", rankingMetric: "recharge", productId: "", rows: [], total: 0 } };
    reads.push(input);
    if (input.pageNumber === 2 && failSecond) throw new Error("第二批读取失败");
    return { productSummary: { rows: projects.slice((input.pageNumber - 1) * 10, input.pageNumber * 10), total: 15, pageNumber: input.pageNumber, pageSize: 10, totalPages: 2 } };
  });
  page.data.session = { role: "hq" };
  await page.loadHqHome();
  assert.deepEqual(reads.map(r => r.pageNumber), [1, 2]);
  assert(reads.every(r => r.pageSize === 500));
  assert.equal(page.data.hqProjectSummaryRows.length, 15);
  assert.equal(page.data.hqProjectSummaryRows[14].productName, "项目15");
  assert.equal(page.data.hqProjectSummaryTotals.recharge, 987);
  assert.equal(page.data.hqProjectSummaryTotals.verification, 654);
  assert.equal(page.data.hqProjectSummaryPage.totalPages, 1);
  failSecond = true;
  await page.retryHqProjectSummary();
  assert.equal(page.data.hqProjectSummaryRows.length, 0, "a failed later batch must not leave a ten-row partial summary");
  assert.equal(page.data.hqProjectSummaryError, "第二批读取失败");
  failSecond = false;
  await page.retryHqProjectSummary();
  assert.equal(page.data.hqProjectSummaryRows.length, 15);
  assert.equal(page.data.hqProjectSummaryError, "");
  assert.equal(page.data.hqProjectSummaryTotals.recharge, 987);
});

test("store and teacher homes retain every project without slicing the summary to business-page size", async () => {
  const products = Array.from({ length: 23 }, (_, i) => ({ productId: String(i + 1), productName: `完整项目${i + 1}`, recharge: i }));
  const totals = { recharge: 200, verification: 100, experience: 50, refund: 3 };
  for (const role of ["store", "teacher"]) {
    const page = loadHome(async () => ({}), () => {}, async action => {
      if (action === "getTeacherWorkspace") return { profile: {}, summary: { products, totals }, experienceBalances: [], page: { records: [], total: 0 } };
      if (action === "getStoreBusinessAnalytics") return { products, totals };
      if (action === "getStoreDashboard") return { store: {} };
      return { records: [], total: 0 };
    });
    page.data.session = { role };
    await (role === "store" ? page.loadStoreHome() : page.loadTeacherHome());
    assert.equal(page.data.summaryRows.length, 23);
    assert.equal(page.data.summaryRows[22].productName, "完整项目23");
    assert.equal(page.data.totals.recharge, 200);
    assert.equal(page.data.businessPage.pageSize, 10, "business-record pagination must remain unchanged");
  }
});

test("complete summary rejects missing, repeated or changing batches and stops stale reads", async () => {
  const response = (pageNumber, total = 3, rows) => ({ productSummary: { pageNumber, total, pageSize: 2, totalPages: Math.ceil(total / 2), rows: rows || (pageNumber === 1 ? [{entityId:"1"},{entityId:"2"}] : [{entityId:"3"}]) } });
  for (const second of [response(2, 3, []), response(2, 3, [{entityId:"2"}]), response(2, 4, [{entityId:"3"},{entityId:"4"}])]) {
    await assert.rejects(dashboard.readAllProjectSummaryPages(async page => page === 1 ? response(1) : second), /重新读取/);
  }
  const pending = deferred(); let current = true, calls = 0;
  const reading = dashboard.readAllProjectSummaryPages(async () => { calls++; return pending.promise; }, () => current);
  current = false; pending.resolve(response(1));
  assert.equal(await reading, null);
  assert.equal(calls, 1, "changing the date scope must not continue fetching stale batches");
  const empty = await dashboard.readAllProjectSummaryPages(async () => ({productSummary:{rows:[],total:0,pageNumber:1,pageSize:500,totalPages:1}}));
  assert.equal(empty.productSummary.rows.length, 0);
});
