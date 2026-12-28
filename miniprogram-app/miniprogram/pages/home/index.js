const { callFace, callStaff } = require("../../services/api");
const { waitForStartupSession, requireSession, getSelectedStore, signOut } = require("../../services/session");
const dashboard = require("../../services/home-dashboard");
const hqReport = require("../../services/hq-dashboard-report");
const reviewNotifications = require("../../services/review-notifications");

const ROLE_META = Object.freeze({
  hq: { title: "总部数据看板", subtitle: "真实数据库统计 · 默认显示今天" },
  distributor: { title: "品牌商数据看板", subtitle: "" },
  store: { title: "门店全局视图", subtitle: "业务汇总与门店资料" },
  teacher: { title: "我的工作台", subtitle: "查看本人有效业务、项目汇总与体验项目剩余次数" }
});
const DIMENSIONS = Object.freeze([
  { value: "store", label: "门店" },
  { value: "teacher", label: "老师" }
]);
const RANKING_METRICS = Object.freeze([
  { value: "recharge", label: "充值" },
  { value: "verification", label: "核销" },
  { value: "experience", label: "体验" },
  { value: "refund", label: "退费" }
]);
const PAGE_SIZE = 10;
const RANKING_PAGE_SIZE = 10;
const PRODUCT_SUMMARY_BATCH_SIZE = 500;
const REPORT_EXPORT_PAGE_SIZE = 500;
const REPORT_EXPORT_MAX_ROWS = 10000;

function readyRangeOptions(active) {
  return dashboard.RANGE_OPTIONS.map((item) => ({ ...item, active: item.value === active }));
}
function readyTabs(totals, active) { return dashboard.tabs(totals, active); }
function summaryRows(products) { return dashboard.products(products); }
function pageView(page) {
  const value = dashboard.pageState(page);
  return { ...value, previousDisabled: value.page <= 1, nextDisabled: value.page >= value.totalPages };
}
function quotaRows(items = []) {
  return (Array.isArray(items) ? items : []).map((item) => ({
    ...item,
    monthlyAllowance: dashboard.count(item.monthlyAllowance),
    usedCount: dashboard.count(item.usedCount),
    availableCount: dashboard.count(item.availableCount)
  }));
}
function customerView(group) {
  const rows = Array.isArray(group?.rows) ? group.rows : [];
  const visibleRows = Math.min(10, Math.max(1, rows.length));
  const page = pageView(group);
  return {
    ...group, ...page,
    pageInput: String(page.page),
    viewportHeight: 64 + visibleRows * 72,
    tabletVisibleRows: Math.min(10, rows.length),
    scrollable: rows.length > 10
  };
}
function businessRecordsView(items, type) {
  const businessRecords = dashboard.records(items, type, true);
  const visibleRows = Math.min(10, businessRecords.length);
  return {
    businessRecords,
    businessViewportHeight: 64 + (visibleRows ? visibleRows * 72 : 104),
    businessTabletVisibleRows: visibleRows,
    businessScrollable: businessRecords.length > 10
  };
}
function rankingView(items = []) {
  const rows = (Array.isArray(items) ? items : []).map((row) => ({
    ...row,
    // Detail routes use master codes, not staff IDs.
    profileRef: /^[1-9]\d*$/.test(String(row.entityId || "")) ? String(row.entityCode || "").trim() : ""
  }));
  const visibleRows = Math.min(10, rows.length);
  return {
    hqRanking: rows,
    hqRankingVisibleRows: visibleRows,
    hqRankingViewportHeight: 64 + (visibleRows ? visibleRows * 72 : 104),
    hqRankingScrollable: rows.length > 10
  };
}
function rejectedMessage(results, fallback) {
  const failed = results.find((item) => item.status === "rejected");
  return failed ? failed.reason?.message || fallback : "";
}
function clockText(date = new Date()) {
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map((value) => String(value).padStart(2, "0")).join(":");
}
function hqChart(source, dimension, title, badge, rankingMetric = "recharge") {
  const chart = dashboard.hqChart(source, dimension);
  const maximum = Math.max(1, ...chart.rows.map((row) => dashboard.count(row[rankingMetric])));
  const rows = chart.rows.map((row, index) => {
    const rankValue = dashboard.count(row[rankingMetric]);
    return { ...row, rank: index + 1, rankValue, barWidth: `${Math.max(rankValue ? 4 : 0, rankValue / maximum * 100).toFixed(1)}%` };
  });
  return { dimension, title, badge, rankingMetric, rows, axis: chart.axis };
}
function canonicalProductIds(ids = []) {
  return [...new Set(ids.map(String))].sort((a, b) => Number(a) - Number(b));
}
function hqSelectedProductIds(data) {
  return canonicalProductIds(data.hqProductIds?.length ? data.hqProductIds : (data.hqProductId ? [data.hqProductId] : []));
}
function hqRankingMatches(ranking, dimension, rankingMetric, productId, productIds = productId ? [productId] : []) {
  if (String(ranking?.dimension || "") !== dimension || String(ranking?.rankingMetric || "") !== rankingMetric) return false;
  if (Array.isArray(ranking.productIds)) return JSON.stringify(canonicalProductIds(ranking.productIds)) === JSON.stringify(productIds);
  return productIds.length <= 1 && String(ranking?.productId || "") === String(productId || "");
}
function hqProjectSelection(products, ids) {
  const labels = ids.map(id => products.find(p => p.id === id)?.label || `项目 ${id}`);
  return {
    hqProductIds: ids, hqProductId: ids.length === 1 ? ids[0] : "",
    hqProductIndex: ids.length === 1 ? Math.max(0, products.findIndex(p => p.id === ids[0])) : 0,
    hqProductLabel: ids.length > 1 ? `已选 ${ids.length} 个项目` : (labels[0] || "全部项目"),
    hqProductScopeLabel: labels.slice(0, 3).join("、") + (labels.length > 3 ? `等共 ${labels.length} 个项目` : "") || "全部项目",
    hqProductScopeFullLabel: labels.join("、") || "全部项目"
  };
}

function hqProductSummaryRows(items = []) {
  return (Array.isArray(items) ? items : []).map((row) => ({
    productId: String(row.entityId || row.entity_id || row.productId || ""),
    productName: String(row.entityName || row.entity_name || row.productName || "未命名项目"),
    recharge: dashboard.count(row.recharge !== undefined ? row.recharge : row.recharge_count),
    verification: dashboard.count(row.verification !== undefined ? row.verification : row.verification_count),
    experience: dashboard.count(row.experience !== undefined ? row.experience : row.experience_count),
    refund: dashboard.count(row.refund !== undefined ? row.refund : row.refund_count)
  }));
}
function hqProductSummaryView(payload = {}) {
  const summary = payload.productSummary;
  if (!summary || !Array.isArray(summary.rows)) throw new Error("总部项目汇总服务版本过旧，请先部署 staffAccount v76");
  return {
    rows: hqProductSummaryRows(summary.rows),
    page: pageView({
      total: summary.total,
      page: summary.pageNumber,
      pageSize: summary.pageSize,
      totalPages: summary.totalPages
    })
  };
}
function wxCall(invoke) { return new Promise((resolve, reject) => invoke(resolve, reject)); }
function openPdfDocument(filePath) {
  if (typeof wx.openDocument !== "function") return Promise.reject(new Error("当前微信版本无法打开 PDF，请升级微信后重试"));
  return wxCall((resolve, reject) => wx.openDocument({ filePath, fileType: "pdf", showMenu: true, success: resolve, fail: reject }));
}
function reportTimestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
function hqRangePayload(period, range) {
  return period === "ALL"
    ? { allTime: true }
    : { startDate: range.startDate, endDate: range.endDate };
}

Page({
  data: {
    storeSection: "profile",
    reviewNoticeReady: false, reviewNoticeTotal: 0, reviewNoticeCounts: { purchase: 0, recharge: 0, refund: 0, verification: 0 },
    session: {}, roleTitle: "", roleSubtitle: "", loading: true, message: "", error: false, isTeamLeader:false,
    reportReader: false,
    overviewMenuOpen: false, businessMenuOpen: false, learningMenuOpen: false, learningPopoverStyle: "", queryMenuOpen: false, coreMetricsMenuOpen: false, managementMenuOpen: false, reviewMenuOpen: false,
    rangePreset: "TODAY", rangeOptions: readyRangeOptions("TODAY"),
    rangeMoreOptions: dashboard.RANGE_OPTIONS.slice(3), rangeMoreIndex: 0, rangeMoreLabel: "更多", rangeStart: "", rangeEnd: "",
    rangeLabel: "今天", customRangeVisible: false,
    profileFacts: [], assignedLeaderName: "", storeHero: {}, experienceBalances: [], summaryRows: [],
    totals: { ...dashboard.EMPTY_TOTALS }, businessType: "VERIFICATION",
    businessTabs: readyTabs(dashboard.EMPTY_TOTALS, "VERIFICATION"), ...businessRecordsView([], "VERIFICATION"),
    businessPage: pageView({}), businessPageInput: "1", businessScrollLeft: 0, summaryScrollLeft: 0, businessLoading: false,
    activeCustomers: customerView(dashboard.customerGroup()), archivedCustomers: customerView(dashboard.customerGroup()),
    activeCustomerScrollLeft: 0, archivedCustomerScrollLeft: 0, customerStatus: "ACTIVE",
    hqDashboardTab: "business",
    hqPeriodOptions: dashboard.HQ_PERIOD_OPTIONS, hqPeriodLabels: dashboard.HQ_PERIOD_OPTIONS.map((item) => item.label),
    hqPeriod: "TODAY", hqPeriodIndex: 0, hqStart: "", hqEnd: "",
    hqMetrics: [], hqCharts: [], hqDimensions: DIMENSIONS,
    hqProjectSummaryRows: [], hqProjectSummaryPage: pageView({ pageSize: PRODUCT_SUMMARY_BATCH_SIZE }),
    hqProjectSummaryTotals: { ...dashboard.EMPTY_TOTALS }, hqProjectSummaryTotalsReady: false, hqProjectSummaryLoading: true, hqProjectSummaryError: "",
    hqDimensionLabels: DIMENSIONS.map((item) => item.label), hqDimension: "store", hqDimensionIndex: 0,
    hqRankingMetrics: RANKING_METRICS, hqRankingMetricLabels: RANKING_METRICS.map((item) => item.label),
    hqRankingMetric: "recharge", hqRankingMetricIndex: 0,
    hqProducts: [{ id: "", label: "全部项目" }], hqProductLabels: ["全部项目"], hqProductId: "", hqProductIndex: 0, hqProductIds: [], hqProductLabel: "全部项目", hqProductScopeLabel: "全部项目", hqProductScopeFullLabel: "",
    hqProductPickerOpen: false, hqProductDraftIds: [], hqProductDraftAll: true, hqProductDraftOptions: [], hqProductDraftError: "",
    ...rankingView([]), hqRankingPage: pageView({ pageSize: RANKING_PAGE_SIZE }), hqRankingInput: "1", hqRankingScrollLeft: 0,
    hqRankingLoading: false, hqRankingError: "", hqExporting: false, hqLoadedAt: "—"
  },

  onReviewNotificationUpdate(event) {
    const ready = event.detail.ready === true && this.data.session.role === "hq";
    this.setData({ reviewNoticeReady: ready, reviewNoticeTotal: ready ? event.detail.total : 0,
      reviewNoticeCounts: ready ? event.detail.counts : { purchase: 0, recharge: 0, refund: 0, verification: 0 } });
  },

  openDistributorStores() {
    if (this.data.session.role === "distributor") { this.closeMenus(); wx.navigateTo({url:"/pages/distributors/index?view=stores"}); }
  },
  async onShow() {
    const startupEpoch = Number(this._startupEpoch || 0) + 1;
    this._startupEpoch = startupEpoch;
    await waitForStartupSession();
    if (startupEpoch !== this._startupEpoch) return;
    const session = requireSession();
    if (!session) return;
    const meta = ROLE_META[session.role] || { title: "工作台", subtitle: "" };
    this.setData({ session, roleTitle: meta.title, roleSubtitle: meta.subtitle, message: "", error: false, reportReader: ["hq", "distributor"].includes(session.role) });
    if (this._reviewUnsubscribe) this._reviewUnsubscribe();
    this._reviewUnsubscribe = session.role === "hq"
      ? reviewNotifications.subscribe(state => this.onReviewNotificationUpdate({ detail: state })) : null;
    if (this._pendingRange) {
      this.setData(this._pendingRange);
      this._pendingRange = null;
    }
    if (session.role === "teacher") { this.loadTeamAccess(startupEpoch); this.loadTeacherHome(); }
    else if (session.role === "store") this.loadStoreHome();
    else if (this.data.hqDashboardTab === "ranking") {
      this._hqBusinessRefreshPending = true;
      this.loadHqHome();
    }
    else {
      this.setData({ loading: false });
      this.selectComponent("#hqBusinessDashboard")?.refresh();
    }
  },

  onUnload() {
    if (this._reviewUnsubscribe) { this._reviewUnsubscribe(); this._reviewUnsubscribe = null; }
    this._menuPlacementEpoch = Number(this._menuPlacementEpoch || 0) + 1;
    this._startupEpoch = Number(this._startupEpoch || 0) + 1;
    this.invalidateHomeReads();
  },
  invalidateHomeReads() {
    for (const key of [
      "_teacherHomeRequestEpoch", "_storeHomeRequestEpoch", "_businessRequestEpoch",
      "_customerRequestEpoch", "_hqHomeRequestEpoch", "_hqRankingRequestEpoch",
      "_hqProductSummaryRequestEpoch"
    ]) this[key] = Number(this[key] || 0) + 1;
    this.invalidateCustomerPages();
  },
  clearHomeResults() {
    if (this.data.businessRecords) this.setData({
      summaryRows: [], businessRecords: [], profileFacts: [], storeHero: {}, experienceBalances: [],
      totals: { ...dashboard.EMPTY_TOTALS }, businessTabs: readyTabs({}, this.data.businessType),
      activeCustomers: { ...this.data.activeCustomers, rows: [] }, archivedCustomers: { ...this.data.archivedCustomers, rows: [] },
      assignedLeaderName: "", isTeamLeader: false, hqProjectSummaryRows: [], hqProjectSummaryTotalsReady: false,
      ...rankingView([]), hqMetrics: [], hqCharts: []
    });
  },
  invalidateCustomerPages() {
    const customerPageRequestEpochs = this._customerPageRequestEpochs || {};
    this._customerPageRequestEpochs = {
      ACTIVE: Number(customerPageRequestEpochs.ACTIVE || 0) + 1,
      ARCHIVED: Number(customerPageRequestEpochs.ARCHIVED || 0) + 1
    };
  },

  async loadTeamAccess(epoch) {
    this.setData({isTeamLeader:false});
    try {const value=await callStaff("getTeamAccess");if(epoch===this._startupEpoch)this.setData({isTeamLeader:value.isTeamLeader===true});}
    catch (_) {if(epoch===this._startupEpoch)this.setData({isTeamLeader:false});}
  },
  openTeamOperations(){if(this.data.session.role==="teacher"&&this.data.isTeamLeader){this.closeMenus();wx.navigateTo({url:"/pages/team-operations/index"});}},

  async loadTeacherHome() {
    const requestEpoch = (this._teacherHomeRequestEpoch || 0) + 1;
    this._teacherHomeRequestEpoch = requestEpoch;
    this._businessRequestEpoch = (this._businessRequestEpoch || 0) + 1;
    this._customerRequestEpoch = (this._customerRequestEpoch || 0) + 1;
    const businessRequestEpoch = this._businessRequestEpoch;
    const businessType = this.data.businessType;
    const businessPage = this.data.businessPage.page;
    const preset = this.data.rangePreset;
    const range = this._appliedRange = dashboard.scopedRange(preset, { startDate: this.data.rangeStart, endDate: this.data.rangeEnd });
    this.setData({
      loading: true,
      rangeStart: range.startDate, rangeEnd: range.endDate,
      profileFacts: [], assignedLeaderName: "", experienceBalances: [], summaryRows: [], totals: { ...dashboard.EMPTY_TOTALS },
      businessLoading: false, businessTabs: readyTabs(dashboard.EMPTY_TOTALS, businessType), ...businessRecordsView([], businessType),
      businessPage: pageView({}), businessPageInput: "1", businessScrollLeft: 0, summaryScrollLeft: 0,
      activeCustomers: customerView(dashboard.customerGroup()), archivedCustomers: customerView(dashboard.customerGroup()),
      activeCustomerScrollLeft: 0, archivedCustomerScrollLeft: 0
    });
    const [workspaceResult] = await Promise.allSettled([
      callFace("getTeacherWorkspace", {
        recordType: businessType, page: businessPage, pageSize: PAGE_SIZE,
        includeOverview: true, ...dashboard.payload(range.startDate, range.endDate)
      })
    ]);
    if (requestEpoch !== this._teacherHomeRequestEpoch) return;
    const changes = { loading: false, message: "", error: false };
    if (workspaceResult.status === "fulfilled") {
      const value = workspaceResult.value;
      const totals = dashboard.totals(value.summary?.totals);
      Object.assign(changes, {
        profileFacts: dashboard.teacherFacts(value.profile, this.data.session),
        assignedLeaderName: String(value.profile?.assignedLeaderName || ""),
        experienceBalances: quotaRows(value.experienceBalances), totals,
        summaryRows: summaryRows(value.summary?.products, totals),
        businessTabs: readyTabs(totals, this.data.businessType),
        rangeLabel: dashboard.periodLabel(preset, range.startDate, range.endDate)
      });
      if (businessRequestEpoch === this._businessRequestEpoch && this.data.businessType === businessType) {
        Object.assign(changes, {
          ...businessRecordsView(value.page?.records, businessType),
          businessPage: pageView(value.page), businessPageInput: String(pageView(value.page).page), businessScrollLeft: 0
        });
      }
    }
    const message = rejectedMessage([workspaceResult], "老师工作台读取失败");
    if (message) Object.assign(changes, { message, error: true });
    this.setData(changes);
  },

  async loadStoreHome() {
    const requestEpoch = Number(this._storeHomeRequestEpoch || 0) + 1;
    this._storeHomeRequestEpoch = requestEpoch;
    this._businessRequestEpoch = Number(this._businessRequestEpoch || 0) + 1;
    this._customerRequestEpoch = Number(this._customerRequestEpoch || 0) + 1;
    const businessRequestEpoch = this._businessRequestEpoch;
    this.invalidateCustomerPages();
    const customerRequestEpoch = this._customerRequestEpoch;
    const customerPages = this._customerPageRequestEpochs;
    const businessType = this.data.businessType;
    const activeCustomerPage = this.data.activeCustomers.page;
    const archivedCustomerPage = this.data.archivedCustomers.page;
    const businessPage = this.data.businessPage.page;
    const preset = this.data.rangePreset;
    const range = this._appliedRange = dashboard.scopedRange(preset, { startDate: this.data.rangeStart, endDate: this.data.rangeEnd });
    const config = dashboard.TYPE_CONFIG[businessType];
    const rangeData = dashboard.payload(range.startDate, range.endDate);
    this.setData({
      loading: true, rangeStart: range.startDate, rangeEnd: range.endDate, message: "", error: false,
      storeHero: {}, profileFacts: [], assignedLeaderName: "", summaryRows: [], totals: { ...dashboard.EMPTY_TOTALS },
      businessLoading: false, businessTabs: readyTabs(dashboard.EMPTY_TOTALS, businessType), ...businessRecordsView([], businessType),
      businessPage: pageView({}), businessPageInput: "1", businessScrollLeft: 0, summaryScrollLeft: 0,
      activeCustomers: customerView(dashboard.customerGroup()), archivedCustomers: customerView(dashboard.customerGroup()),
      activeCustomerScrollLeft: 0, archivedCustomerScrollLeft: 0
    });
    const [storeResult, analyticsResult, recordsResult] = await Promise.allSettled([
      callFace("getStoreDashboard", {
        activeCustomerPage, archivedCustomerPage, customerPageSize: PAGE_SIZE
      }),
      callFace("getStoreBusinessAnalytics", { ...rangeData, allTime: !range.startDate }),
      callFace("queryStoreBusinessRecords", {
        mode: "browse", statusCategory: "APPROVED", recordType: config.recordType,
        verificationType: config.verificationType, rechargeType: config.rechargeType,
        page: businessPage, pageSize: PAGE_SIZE, ...rangeData
      })
    ]);
    if (requestEpoch !== this._storeHomeRequestEpoch) return;
    const changes = { loading: false, message: "", error: false };
    if (storeResult.status === "fulfilled") {
      const store = storeResult.value.store || {};
      const groups = dashboard.storeCustomerGroups(store);
      Object.assign(changes, {
        storeHero: {
          name: String(store.store_name || this.data.session.storeName || "门店"),
          code: String(store.store_code || this.data.session.storeCode || "—"),
          account: String(store.auth_uid || store.store_code || "未绑定登录账号"),
          status: String(store.store_status || "").toUpperCase() === "ARCHIVED" ? "封存" : "活跃"
        },
        profileFacts: dashboard.storeFacts(store)
      });
      if (customerRequestEpoch === this._customerRequestEpoch) {
        if (customerPages.ACTIVE === this._customerPageRequestEpochs.ACTIVE) changes.activeCustomers = customerView(groups.active);
        if (customerPages.ARCHIVED === this._customerPageRequestEpochs.ARCHIVED) changes.archivedCustomers = customerView(groups.archived);
      }
    }
    if (analyticsResult.status === "fulfilled") {
      const value = analyticsResult.value;
      const totals = dashboard.totals(value.totals);
      Object.assign(changes, {
        totals, summaryRows: summaryRows(value.products, totals),
        businessTabs: readyTabs(totals, this.data.businessType),
        rangeLabel: dashboard.periodLabel(preset, range.startDate, range.endDate)
      });
    }
    if (recordsResult.status === "fulfilled"
        && businessRequestEpoch === this._businessRequestEpoch
        && this.data.businessType === businessType) {
      const value = recordsResult.value;
      Object.assign(changes, businessRecordsView(value.records, businessType));
      changes.businessPage = pageView(value);
      changes.businessPageInput = String(changes.businessPage.page);
      changes.businessScrollLeft = 0;
    }
    const message = rejectedMessage([storeResult, analyticsResult, recordsResult], "门店首页读取失败");
    if (message) Object.assign(changes, { message, error: true });
    this.setData(changes);
  },

  async loadBusinessType(page = 1, includeOverview = false) {
    const range = this._appliedRange || { startDate: this.data.rangeStart, endDate: this.data.rangeEnd };
    const rangeData = dashboard.payload(range.startDate, range.endDate);
    const type = this.data.businessType;
    const requestEpoch = (this._businessRequestEpoch || 0) + 1;
    this._businessRequestEpoch = requestEpoch;
    this.setData({
      businessLoading: true, ...businessRecordsView([], type), businessPage: pageView({}), businessPageInput: "1",
      businessScrollLeft: 0, message: "", error: false,
      ...(includeOverview ? {
        totals: { ...dashboard.EMPTY_TOTALS }, summaryRows: [], experienceBalances: [],
        businessTabs: readyTabs(dashboard.EMPTY_TOTALS, type), summaryScrollLeft: 0
      } : {})
    });
    try {
      let value;
      if (this.data.session.role === "teacher") {
        value = await callFace("getTeacherWorkspace", {
          recordType: type, page, pageSize: PAGE_SIZE, includeOverview, ...rangeData
        });
        const changes = {
          ...businessRecordsView(value.page?.records, type), businessPage: pageView(value.page),
          businessPageInput: String(pageView(value.page).page), businessScrollLeft: 0
        };
        if (includeOverview) {
          const totals = dashboard.totals(value.summary?.totals);
          Object.assign(changes, {
            totals, summaryRows: summaryRows(value.summary?.products, totals),
            experienceBalances: quotaRows(value.experienceBalances), businessTabs: readyTabs(totals, type)
          });
        }
        if (requestEpoch !== this._businessRequestEpoch || this.data.businessType !== type) return;
        this.setData(changes);
      } else {
        const config = dashboard.TYPE_CONFIG[type];
        value = await callFace("queryStoreBusinessRecords", {
          mode: "browse", statusCategory: "APPROVED", recordType: config.recordType,
          verificationType: config.verificationType, rechargeType: config.rechargeType,
          page, pageSize: PAGE_SIZE, ...rangeData
        });
        if (requestEpoch !== this._businessRequestEpoch || this.data.businessType !== type) return;
        const businessPage = pageView(value);
        this.setData({
          ...businessRecordsView(value.records, type), businessPage,
          businessPageInput: String(businessPage.page), businessScrollLeft: 0
        });
      }
    } catch (error) {
      if (requestEpoch === this._businessRequestEpoch && this.data.businessType === type) {
        this.setData({
          ...businessRecordsView([], type), businessPage: pageView({}), businessPageInput: "1", businessScrollLeft: 0,
          message: error.message || "业务明细读取失败", error: true
        });
      }
    } finally {
      if (requestEpoch === this._businessRequestEpoch && this.data.businessType === type) this.setData({ businessLoading: false });
    }
  },

  async loadCustomerPage(status, page) {
    const customerPageRequestEpochs = this._customerPageRequestEpochs || {};
    const requestEpoch = Number(customerPageRequestEpochs[status] || 0) + 1;
    this._customerPageRequestEpochs = { ...customerPageRequestEpochs, [status]: requestEpoch };
    const activePage = status === "ACTIVE" ? page : this.data.activeCustomers.page;
    const archivedPage = status === "ARCHIVED" ? page : this.data.archivedCustomers.page;
    const targetChanges = status === "ARCHIVED"
      ? { archivedCustomers: customerView(dashboard.customerGroup()), archivedCustomerScrollLeft: 0 }
      : { activeCustomers: customerView(dashboard.customerGroup()), activeCustomerScrollLeft: 0 };
    this.setData({ ...targetChanges, message: "", error: false });
    try {
      if (this.data.session.role === "teacher") {
        const value = await callFace("getTeacherBusinessCustomers", { activePage, archivedPage, customerPageSize: PAGE_SIZE });
        if (requestEpoch !== this._customerPageRequestEpochs[status]) return;
        const group = status === "ARCHIVED" ? value.archived : value.active;
        this.setData(status === "ARCHIVED"
          ? { archivedCustomers: customerView(dashboard.customerGroup(group)) }
          : { activeCustomers: customerView(dashboard.customerGroup(group)) });
      } else {
        const value = await callFace("getStoreDashboard", { activeCustomerPage: activePage, archivedCustomerPage: archivedPage, customerPageSize: PAGE_SIZE });
        const groups = dashboard.storeCustomerGroups(value.store);
        if (requestEpoch !== this._customerPageRequestEpochs[status]) return;
        this.setData(status === "ARCHIVED"
          ? { archivedCustomers: customerView(groups.archived) }
          : { activeCustomers: customerView(groups.active) });
      }
    } catch (error) {
      if (requestEpoch === this._customerPageRequestEpochs[status]) {
        this.setData({ ...targetChanges, message: error.message || "客户列表读取失败", error: true });
      }
    }
  },

  async loadHqHome(pageNumber = 1) {
    const requestEpoch = Number(this._hqHomeRequestEpoch || 0) + 1;
    this._hqHomeRequestEpoch = requestEpoch;
    const rankingRequestEpoch = Number(this._hqRankingRequestEpoch || 0) + 1;
    this._hqRankingRequestEpoch = rankingRequestEpoch;
    const productSummaryRequestEpoch = Number(this._hqProductSummaryRequestEpoch || 0) + 1;
    this._hqProductSummaryRequestEpoch = productSummaryRequestEpoch;
    this._hqRankingRetryPage = pageNumber;
    const dimension = this.data.hqDimension;
    const rankingMetric = this.data.hqRankingMetric;
    const productIds = hqSelectedProductIds(this.data);
    const productId = productIds.length === 1 ? productIds[0] : "";
    const range = dashboard.hqRange(this.data.hqPeriod, { startDate: this.data.hqStart, endDate: this.data.hqEnd });
    const summaryRange = hqRangePayload(this.data.hqPeriod, range);
    this.setData({
      loading: true, hqRankingLoading: true, hqProjectSummaryLoading: true, hqStart: range.startDate, hqEnd: range.endDate,
      hqMetrics: [], hqCharts: [], hqLoadedAt: "—",
      hqProjectSummaryRows: [], hqProjectSummaryPage: pageView({ pageSize: PRODUCT_SUMMARY_BATCH_SIZE }),
      hqProjectSummaryTotals: { ...dashboard.EMPTY_TOTALS }, hqProjectSummaryTotalsReady: false, hqProjectSummaryError: "",
      ...rankingView([]), hqRankingPage: pageView({ pageSize: RANKING_PAGE_SIZE }), hqRankingInput: "1",
      hqRankingScrollLeft: 0, hqRankingError: "", message: "", error: false
    });
    const [overviewResult, rankingResult, productResult, productSummaryResult] = await Promise.allSettled([
      callStaff("getHqDashboard", { mode: "overview", ...hqRangePayload(this.data.hqPeriod, range) }),
      callStaff("getHqDashboard", {
        mode: "ranking", dimension, rankingMetric, productId, productIds, pageNumber, pageSize: RANKING_PAGE_SIZE,
        ...hqRangePayload(this.data.hqPeriod, range)
      }),
      callStaff("listProducts"),
      dashboard.readAllProjectSummaryPages((summaryPage) => callStaff("getHqDashboard", {
        mode: "product-summary", pageNumber: summaryPage, pageSize: PRODUCT_SUMMARY_BATCH_SIZE,
        ...summaryRange
      }), () => productSummaryRequestEpoch === this._hqProductSummaryRequestEpoch)
    ]);
    if (requestEpoch !== this._hqHomeRequestEpoch) return;
    const changes = { loading: false, message: "", error: false };
    if (overviewResult.status === "fulfilled") {
      const value = overviewResult.value;
      const totals = value.totals || {};
      changes.hqMetrics = [
        ["有效充值次数", totals.recharge, "recharge"], ["有效核销次数", totals.verification, "verification"],
        ["有效体验次数", totals.experience, "experience"], ["有效退费次数", totals.refund, "refund"],
        ["已纳入门店", totals.stores, ""], ["已纳入老师", totals.teachers, ""]
      ].map(([label, valueText, drill], index) => ({ label, value: dashboard.count(valueText), drill, neutral: index > 3 }));
      changes.hqProjectSummaryTotals = dashboard.totals(totals);
      changes.hqProjectSummaryTotalsReady = true;
      changes.hqLoadedAt = clockText();
    }
    if (productSummaryRequestEpoch === this._hqProductSummaryRequestEpoch) {
      changes.hqProjectSummaryLoading = false;
      if (productSummaryResult.status === "fulfilled") {
        try {
          const summary = hqProductSummaryView(productSummaryResult.value);
          changes.hqProjectSummaryRows = summary.rows;
          changes.hqProjectSummaryPage = summary.page;
          changes.hqProjectSummaryError = "";
        } catch (summaryError) {
          changes.hqProjectSummaryRows = [];
          changes.hqProjectSummaryError = summaryError.message || "总部项目汇总返回格式无效";
        }
      } else {
        changes.hqProjectSummaryRows = [];
        changes.hqProjectSummaryError = productSummaryResult.reason?.message || "总部项目汇总读取失败";
      }
    }
    if (productResult.status === "fulfilled") {
      const products = [{ id: "", label: "全部项目" }, ...(productResult.value.products || []).map((item) => ({
        id: String(item.id || ""),
        label: `${String(item.product_name || item.productName || "未命名项目")}${String(item.product_status || "").toUpperCase() === "ARCHIVED" ? "（已封存）" : ""}`
      })).filter((item) => item.id)];
      changes.hqProducts = products;
      changes.hqProductLabels = products.map((item) => item.label);
      Object.assign(changes, hqProjectSelection(products, productIds));
    }
    const currentRankingRequest = rankingRequestEpoch === this._hqRankingRequestEpoch
      && dimension === this.data.hqDimension && rankingMetric === this.data.hqRankingMetric && JSON.stringify(productIds) === JSON.stringify(hqSelectedProductIds(this.data));
    if (currentRankingRequest) changes.hqRankingLoading = false;
    if (currentRankingRequest && rankingResult.status === "fulfilled"
      && hqRankingMatches(rankingResult.value.ranking, dimension, rankingMetric, productId, productIds)) {
      const ranking = rankingResult.value.ranking || {};
      const rows = dashboard.hqRows(ranking.rows, dimension);
      Object.assign(changes, rankingView(rows.map((row, index) => ({
        ...row,
        rank: (dashboard.count(ranking.pageNumber) - 1) * RANKING_PAGE_SIZE + index + 1
      }))));
      changes.hqCharts = [hqChart(ranking.rows, dimension, `按${DIMENSIONS[this.data.hqDimensionIndex]?.label || "分类"}统计`, DIMENSIONS[this.data.hqDimensionIndex]?.label || "分类", rankingMetric)];
      changes.hqRankingPage = pageView({
        total: ranking.total, page: ranking.pageNumber, pageSize: ranking.pageSize, totalPages: ranking.totalPages
      });
      this._hqRankingRetryPage = changes.hqRankingPage.page;
      changes.hqRankingInput = String(changes.hqRankingPage.page);
      changes.hqRankingError = "";
    } else if (currentRankingRequest) {
      changes.hqRankingError = rankingResult.status === "rejected"
        ? rankingResult.reason?.message || "总部排名读取失败，请单独重试"
        : "排名项目范围未确认，请更新服务后重新读取";
    }
    const message = overviewResult.status === "rejected"
      ? overviewResult.reason?.message || "总部首页读取失败"
      : "";
    if (message) Object.assign(changes, { message, error: true });
    this.setData(changes);
  },

  selectHqDashboardTab(event) {
    const tab = String(event.currentTarget.dataset.tab || "");
    if (!["hq", "distributor"].includes(this.data.session.role) || !["business", "ranking"].includes(tab)
      || tab === this.data.hqDashboardTab || this.data.hqExporting) return;
    this.closeMenus({ hqDashboardTab: tab, message: "", error: false });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    if (tab === "ranking" && !this._hqRankingOpened) {
      this._hqRankingOpened = true;
      return this.loadHqHome();
    }
    if (tab === "business") this.selectComponent("#hqBusinessDashboard")?.reveal?.();
    if (tab === "business" && this._hqBusinessRefreshPending) {
      this._hqBusinessRefreshPending = false;
      return this.selectComponent("#hqBusinessDashboard")?.refresh();
    }
  },

  async loadHqRanking(pageNumber = 1) {
    const requestEpoch = Number(this._hqRankingRequestEpoch || 0) + 1;
    this._hqRankingRequestEpoch = requestEpoch;
    this._hqRankingRetryPage = pageNumber;
    const dimension = this.data.hqDimension;
    const rankingMetric = this.data.hqRankingMetric;
    const productIds = hqSelectedProductIds(this.data);
    const productId = productIds.length === 1 ? productIds[0] : "";
    const range = dashboard.hqRange(this.data.hqPeriod, { startDate: this.data.hqStart, endDate: this.data.hqEnd });
    if (this.data.hqPeriod !== "ALL"
      && (!range.startDate || !range.endDate || range.startDate > range.endDate || dashboard.rangeDays(range.startDate, range.endDate) > 366)) {
      this.setData({
        ...rankingView([]), hqRankingPage: pageView({ pageSize: RANKING_PAGE_SIZE }), hqRankingInput: "1",
        hqRankingScrollLeft: 0, hqRankingLoading: false, hqRankingError: "请选择不超过 366 天的有效日期范围",
        message: "请选择不超过 366 天的有效日期范围", error: true
      });
      return;
    }
    this.setData({
      ...rankingView([]), hqRankingPage: pageView({ pageSize: RANKING_PAGE_SIZE }), hqRankingInput: "1",
      hqRankingScrollLeft: 0, hqRankingLoading: true, hqRankingError: "", message: "", error: false
    });
    try {
      const value = await callStaff("getHqDashboard", {
        mode: "ranking", dimension, rankingMetric, productId, productIds, pageNumber, pageSize: RANKING_PAGE_SIZE,
        ...hqRangePayload(this.data.hqPeriod, range)
      });
      if (requestEpoch !== this._hqRankingRequestEpoch || dimension !== this.data.hqDimension
        || rankingMetric !== this.data.hqRankingMetric || JSON.stringify(productIds) !== JSON.stringify(hqSelectedProductIds(this.data))) return;
      const ranking = value.ranking || {};
      if (!hqRankingMatches(ranking, dimension, rankingMetric, productId, productIds)) {
        throw new Error("排名项目范围未确认，请更新服务后重新读取");
      }
      const rows = dashboard.hqRows(ranking.rows, dimension);
      const page = pageView({ total: ranking.total, page: ranking.pageNumber, pageSize: ranking.pageSize, totalPages: ranking.totalPages });
      this._hqRankingRetryPage = page.page;
      this.setData({
        ...rankingView(rows.map((row, index) => ({
          ...row,
          rank: (page.page - 1) * RANKING_PAGE_SIZE + index + 1
        }))),
        hqRankingPage: page, hqRankingInput: String(page.page)
      });
      if (page.page === 1) this.setData({ hqCharts: [hqChart(ranking.rows, dimension, "分类统计", DIMENSIONS[this.data.hqDimensionIndex]?.label || "分类", rankingMetric)] });
    } catch (error) {
      if (requestEpoch === this._hqRankingRequestEpoch && dimension === this.data.hqDimension
        && rankingMetric === this.data.hqRankingMetric && JSON.stringify(productIds) === JSON.stringify(hqSelectedProductIds(this.data))) {
        this.setData({ hqRankingError: error.message || "总部排名读取失败，请单独重试" });
      }
    } finally {
      if (requestEpoch === this._hqRankingRequestEpoch && dimension === this.data.hqDimension
        && rankingMetric === this.data.hqRankingMetric && JSON.stringify(productIds) === JSON.stringify(hqSelectedProductIds(this.data))) {
        this.setData({ hqRankingLoading: false });
      }
    }
  },

  closeMenus(changes = {}) {
    this._menuPlacementEpoch = Number(this._menuPlacementEpoch || 0) + 1;
    this.setData({ overviewMenuOpen: false, businessMenuOpen: false, learningMenuOpen: false, queryMenuOpen: false, coreMetricsMenuOpen: false, managementMenuOpen: false, reviewMenuOpen: false, ...changes });
  },
  toggleOverviewMenu() {
    if (this.data.session.role === "teacher") this.closeMenus({ overviewMenuOpen: !this.data.overviewMenuOpen });
  },
  openTeacherOverview() { this.closeMenus(); wx.pageScrollTo({ scrollTop: 0, duration: 220 }); },
  openTeacherCustomerQuery() {
    if (this.data.session.role !== "teacher") return;
    this.closeMenus();
    wx.navigateTo({ url: "/pages/teacher-customer-query/index" });
  },
  openTeacherCustomers() {
    if (this.data.session.role !== "teacher") return;
    this.closeMenus();
    wx.navigateTo({ url: "/pages/teacher-customers/index" });
  },
  openDailyReport() {
    if (this.data.session.role !== "teacher") return;
    this.closeMenus();
    wx.navigateTo({ url: "/pages/work-calendar/index?mode=report" });
  },
  openAttendance() {
    if (this.data.session.role !== "teacher") return;
    this.closeMenus();
    wx.navigateTo({ url: "/pages/work-calendar/index?mode=attendance" });
  },
  openTrainingMaterials() {
    if (!["hq", "teacher", "store", "distributor"].includes(String(this.data.session?.role || ""))) return;
    this.closeMenus();
    wx.navigateTo({ url: "/pages/training-materials/index" });
  },
  toggleBusinessMenu() { this.closeMenus({ businessMenuOpen: !this.data.businessMenuOpen }); },
  toggleLearningMenu() {
    const session = this.data.session;
    if (!["teacher", "store", "distributor"].includes(session?.role)) return;
    const wasOpen = this.data.learningMenuOpen;
    this.closeMenus();
    if (wasOpen) return;
    const epoch = this._menuPlacementEpoch;
    this.createSelectorQuery()
      .select("#learning-menu-trigger").boundingClientRect()
      .select(".workspace-rail").boundingClientRect()
      .exec((rects) => {
        if (epoch !== this._menuPlacementEpoch || this.data.session !== session) return;
        const [trigger, rail] = rects || [];
        if (!trigger || !rail || !Number.isFinite(trigger.left) || !Number.isFinite(rail.bottom) || !(rail.width > 0)) return;
        const margin = rail.width >= 700 ? 24 : 12;
        const left = Math.max(margin, Math.min(trigger.left, rail.width - margin - 100));
        const width = Math.min(rail.width >= 700 ? 360 : rail.width * 560 / 750, rail.width - left - margin);
        this.setData({ learningMenuOpen: true, learningPopoverStyle: `left:${left}px;top:${rail.bottom}px;width:${width}px;` });
      });
  },
  onResize() { this.closeMenus(); },
  onHide() {
    this._hqRankingOpened = this.data.hqDashboardTab === "ranking";
    this.clearHomeResults();
    this.invalidateHomeReads();
    this._startupEpoch = Number(this._startupEpoch || 0) + 1;
    if (this._reviewUnsubscribe) { this._reviewUnsubscribe(); this._reviewUnsubscribe = null; }
    this.closeMenus();
  },
  toggleQueryMenu() { this.closeMenus({ queryMenuOpen: !this.data.queryMenuOpen }); },
  toggleCoreMetricsMenu() { this.closeMenus({ coreMetricsMenuOpen: !this.data.coreMetricsMenuOpen }); },
  toggleManagementMenu() { this.closeMenus({ managementMenuOpen: !this.data.managementMenuOpen }); },
  toggleReviewMenu() {
    const opening = !this.data.reviewMenuOpen;
    this.closeMenus({ reviewMenuOpen: opening });
    if (opening && this.data.session.role === "hq" && this._reviewUnsubscribe) void reviewNotifications.invalidate();
  },
  selectStoreSection(event) {
    const section = event.currentTarget.dataset.section;
    if (["profile", "business", "customers"].includes(section) && this.data.storeSection !== section) {
      this.setData({ storeSection: section });
    }
  },
  chooseMoreRange(event) {
    const option = this.data.rangeMoreOptions[Number(event.detail.value)];
    if (option) this.chooseRange({ currentTarget: { dataset: { preset: option.value } } });
  },
  chooseRange(event) {
    const preset = event.currentTarget.dataset.preset;
    if (!dashboard.RANGE_OPTIONS.some((item) => item.value === preset)) return;
    if (preset === "CUSTOM") this.rememberAppliedRange();
    else this._pendingRange = null;
    const moreIndex = this.data.rangeMoreOptions.findIndex((item) => item.value === preset);
    this.setData({ rangeMoreIndex: Math.max(0, moreIndex), rangeMoreLabel: moreIndex < 0 ? "更多" : this.data.rangeMoreOptions[moreIndex].label });
    if (preset === "CUSTOM") {
      const fallback = dashboard.scopedRange("TODAY");
      this.setData({ rangePreset: preset, rangeOptions: readyRangeOptions(preset), customRangeVisible: true,
        rangeStart: this.data.rangeStart || fallback.startDate, rangeEnd: this.data.rangeEnd || fallback.endDate });
      return;
    }
    const range = dashboard.scopedRange(preset);
    this.setData({ rangePreset: preset, rangeOptions: readyRangeOptions(preset), customRangeVisible: false,
      rangeStart: range.startDate, rangeEnd: range.endDate, businessPage: pageView({}) }, () => {
      if (this.data.session.role === "teacher") this.loadTeacherHome(); else this.loadStoreHome();
    });
  },
  rememberAppliedRange() {
    if (this._pendingRange) return;
    const { rangePreset, rangeStart, rangeEnd, rangeMoreIndex, rangeMoreLabel, rangeOptions, customRangeVisible } = this.data;
    this._pendingRange = { rangePreset, rangeStart, rangeEnd, rangeMoreIndex, rangeMoreLabel, rangeOptions, customRangeVisible };
  },
  changeRangeStart(event) { this.rememberAppliedRange(); this.setData({ rangeStart: event.detail.value }); },
  changeRangeEnd(event) { this.rememberAppliedRange(); this.setData({ rangeEnd: event.detail.value }); },
  applyCustomRange() {
    const { rangeStart, rangeEnd } = this.data;
    if (!rangeStart || !rangeEnd || rangeStart > rangeEnd || dashboard.rangeDays(rangeStart, rangeEnd) > 366) {
      this.setData({ message: "请选择不超过 366 天的有效日期范围", error: true }); return;
    }
    this._pendingRange = null;
    this.setData({ businessPage: pageView({}) }, () => {
      if (this.data.session.role === "teacher") this.loadTeacherHome(); else this.loadStoreHome();
    });
  },
  selectBusinessType(event) {
    const type = event.currentTarget.dataset.type;
    if (!dashboard.TYPE_CONFIG[type]) return;
    this.setData({
      businessType: type, businessTabs: readyTabs(this.data.totals, type), ...businessRecordsView([], type),
      businessPage: pageView({}), businessPageInput: "1", businessScrollLeft: 0
    }, () => this.loadBusinessType(1));
  },
  previousBusinessPage() { if (!this.data.businessPage.previousDisabled) this.loadBusinessType(this.data.businessPage.page - 1); },
  nextBusinessPage() { if (!this.data.businessPage.nextDisabled) this.loadBusinessType(this.data.businessPage.page + 1); },
  inputBusinessPage(event) { this.setData({ businessPageInput: String(event.detail.value || "") }); },
  jumpBusinessPage() {
    const raw = String(this.data.businessPageInput || "").trim();
    const page = Number(raw);
    const totalPages = Math.max(1, Number(this.data.businessPage.totalPages || 1));
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(page) || page < 1 || page > totalPages) {
      this.setData({ message: `请输入 1 至 ${totalPages} 之间的页码`, error: true });
      return;
    }
    return this.loadBusinessType(page);
  },
  rememberSummaryScroll(event) {
    const value = Number(event.detail && event.detail.scrollLeft);
    if (Number.isFinite(value) && value >= 0) this.data.summaryScrollLeft = value;
  },
  rememberBusinessScroll(event) {
    const value = Number(event.detail && event.detail.scrollLeft);
    if (Number.isFinite(value) && value >= 0) this.data.businessScrollLeft = value;
  },
  rememberCustomerScroll(event) {
    const value = Number(event.detail && event.detail.scrollLeft);
    const status = String(event.currentTarget.dataset.status || "ACTIVE");
    if (!Number.isFinite(value) || value < 0) return;
    if (status === "ARCHIVED") this.data.archivedCustomerScrollLeft = value;
    else this.data.activeCustomerScrollLeft = value;
  },
  selectCustomerStatus(event) {
    const status = String(event.currentTarget.dataset.status || "");
    if (this.data.session.role !== "store" || !["ACTIVE", "ARCHIVED"].includes(status) || status === this.data.customerStatus) return;
    this.setData({ customerStatus: status });
  },
  customerPage(event) {
    const status = event.currentTarget.dataset.status;
    const direction = Number(event.currentTarget.dataset.direction);
    const group = status === "ARCHIVED" ? this.data.archivedCustomers : this.data.activeCustomers;
    const page = Math.min(group.totalPages, Math.max(1, group.page + direction));
    if (page !== group.page) this.loadCustomerPage(status, page);
  },
  inputCustomerPage(event) {
    const status = String(event.currentTarget.dataset.status || "ACTIVE");
    const key = status === "ARCHIVED" ? "archivedCustomers.pageInput" : "activeCustomers.pageInput";
    this.setData({ [key]: String(event.detail.value || "") });
  },
  jumpCustomerPage(event) {
    const status = String(event.currentTarget.dataset.status || "ACTIVE");
    const group = status === "ARCHIVED" ? this.data.archivedCustomers : this.data.activeCustomers;
    const raw = String(group.pageInput || "").trim();
    const page = Number(raw);
    const totalPages = Math.max(1, Number(group.totalPages || 1));
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(page) || page < 1 || page > totalPages) {
      this.setData({ message: `请输入 1 至 ${totalPages} 之间的页码`, error: true });
      return;
    }
    return this.loadCustomerPage(status, page);
  },
  chooseHqPeriod(event) {
    if (this.data.hqExporting) return;
    const index = Number(event.detail.value);
    const period = dashboard.HQ_PERIOD_OPTIONS[index]?.value || "TODAY";
    const range = dashboard.hqRange(period, { startDate: this.data.hqStart, endDate: this.data.hqEnd });
    this.setData({ hqPeriod: period, hqPeriodIndex: index, hqStart: range.startDate, hqEnd: range.endDate }, () => {
      if (period !== "CUSTOM") this.loadHqHome(1);
    });
  },
  changeHqStart(event) { this.setData({ hqStart: event.detail.value, hqPeriod: "CUSTOM", hqPeriodIndex: dashboard.HQ_PERIOD_OPTIONS.findIndex((item) => item.value === "CUSTOM") }, () => this.applyHqRange()); },
  changeHqEnd(event) { this.setData({ hqEnd: event.detail.value, hqPeriod: "CUSTOM", hqPeriodIndex: dashboard.HQ_PERIOD_OPTIONS.findIndex((item) => item.value === "CUSTOM") }, () => this.applyHqRange()); },
  applyHqRange() {
    if (!this.data.hqStart || !this.data.hqEnd || this.data.hqStart > this.data.hqEnd || dashboard.rangeDays(this.data.hqStart, this.data.hqEnd) > 366) {
      this._hqHomeRequestEpoch = Number(this._hqHomeRequestEpoch || 0) + 1;
      this._hqRankingRequestEpoch = Number(this._hqRankingRequestEpoch || 0) + 1;
      this._hqRankingRetryPage = 1;
      this.setData({
        loading: false, hqRankingLoading: false,
        hqMetrics: [], hqCharts: [], hqLoadedAt: "—",
        ...rankingView([]), hqRankingPage: pageView({ pageSize: RANKING_PAGE_SIZE }), hqRankingInput: "1",
        hqRankingScrollLeft: 0, hqRankingError: "请选择不超过 366 天的有效日期范围",
        message: "请选择不超过 366 天的有效日期范围", error: true
      });
      return;
    }
    this.loadHqHome(1);
  },
  resetHqRange() {
    const range = dashboard.hqRange("TODAY");
    this.setData({
      hqPeriod: "TODAY", hqPeriodIndex: 0, hqStart: range.startDate, hqEnd: range.endDate,
      hqDimension: "store", hqDimensionIndex: 0,
      ...hqProjectSelection(this.data.hqProducts, []), hqProductPickerOpen: false,
      hqRankingMetric: "recharge", hqRankingMetricIndex: 0
    }, () => this.loadHqHome(1));
  },
  retryHqProjectSummary() {
    if (this.data.hqProjectSummaryLoading) return;
    if (!this.data.hqProjectSummaryTotalsReady) return this.loadHqHome(1);
    return this.loadHqProjectSummary();
  },
  retryRoleProjectSummary() {
    if (this.data.loading) return;
    if (this.data.session.role === "teacher") return this.loadTeacherHome();
    if (this.data.session.role === "store") return this.loadStoreHome();
  },
  async loadHqProjectSummary() {
    const requestEpoch = Number(this._hqProductSummaryRequestEpoch || 0) + 1;
    this._hqProductSummaryRequestEpoch = requestEpoch;
    const range = dashboard.hqRange(this.data.hqPeriod, { startDate: this.data.hqStart, endDate: this.data.hqEnd });
    const summaryRange = hqRangePayload(this.data.hqPeriod, range);
    this.setData({
      hqProjectSummaryLoading: true,
      hqProjectSummaryRows: [],
      hqProjectSummaryError: ""
    });
    try {
      const payload = await dashboard.readAllProjectSummaryPages((summaryPage) => callStaff("getHqDashboard", {
        mode: "product-summary", pageNumber: summaryPage, pageSize: PRODUCT_SUMMARY_BATCH_SIZE,
        ...summaryRange
      }), () => requestEpoch === this._hqProductSummaryRequestEpoch);
      if (requestEpoch !== this._hqProductSummaryRequestEpoch) return;
      const summary = hqProductSummaryView(payload);
      this.setData({
        hqProjectSummaryLoading: false,
        hqProjectSummaryRows: summary.rows,
        hqProjectSummaryPage: summary.page,
        hqProjectSummaryError: ""
      });
    } catch (error) {
      if (requestEpoch !== this._hqProductSummaryRequestEpoch) return;
      this.setData({
        hqProjectSummaryLoading: false,
        hqProjectSummaryRows: [],
        hqProjectSummaryError: error.message || "总部项目汇总读取失败"
      });
    }
  },
  chooseHqDimension(event) {
    if (this.data.hqRankingLoading || this.data.hqExporting) return;
    const index = Number(event.currentTarget?.dataset?.index ?? event.detail?.value);
    const dimension = DIMENSIONS[index]?.value || "store";
    this.setData({ hqDimension: dimension, hqDimensionIndex: index }, () => this.loadHqRanking(1));
  },
  chooseHqRankingMetric(event) {
    if (this.data.hqRankingLoading || this.data.hqExporting) return;
    const index = Number(event.currentTarget.dataset.index);
    const rankingMetric = RANKING_METRICS[index]?.value || "recharge";
    this.setData({ hqRankingMetric: rankingMetric, hqRankingMetricIndex: index }, () => this.loadHqRanking(1));
  },
  chooseHqProduct(event) {
    if (this.data.hqRankingLoading || this.data.hqExporting) return;
    const index = Number(event.detail.value || 0);
    const product = this.data.hqProducts[index] || this.data.hqProducts[0] || { id: "" };
    this.setData(hqProjectSelection(this.data.hqProducts, product.id ? [product.id] : []), () => this.loadHqRanking(1));
  },
  openHqProductPicker() {
    if (!["hq", "distributor"].includes(this.data.session?.role) || this.data.loading || this.data.hqRankingLoading || this.data.hqExporting) return;
    const ids = hqSelectedProductIds(this.data);
    this.setData({ hqProductPickerOpen: true, hqProductDraftIds: ids, hqProductDraftAll: !ids.length,
      hqProductDraftOptions: this.data.hqProducts.filter(p => p.id).map(p => ({ ...p, selected: ids.includes(p.id) })), hqProductDraftError: "" });
  },
  cancelHqProductPicker() { this.setData({ hqProductPickerOpen: false, hqProductDraftError: "" }); },
  toggleHqDraftProduct(event) {
    if (!this.data.hqProductPickerOpen) return;
    const id = String(event.currentTarget.dataset.id || "");
    if (!id) {
      this.setData({ hqProductDraftAll: true, hqProductDraftIds: [], hqProductDraftError: "",
        hqProductDraftOptions: this.data.hqProductDraftOptions.map(p => ({ ...p, selected: false })) });
      return;
    }
    if (!this.data.hqProducts.some(p => p.id === id)) return;
    const ids = canonicalProductIds(this.data.hqProductDraftIds.includes(id)
      ? this.data.hqProductDraftIds.filter(x => x !== id) : [...this.data.hqProductDraftIds, id]);
    this.setData({ hqProductDraftAll: false, hqProductDraftIds: ids, hqProductDraftError: "",
      hqProductDraftOptions: this.data.hqProductDraftOptions.map(p => ({ ...p, selected: ids.includes(p.id) })) });
  },
  confirmHqProductPicker() {
    if (!this.data.hqProductPickerOpen || this.data.hqRankingLoading || this.data.hqExporting) return;
    const ids = canonicalProductIds(this.data.hqProductDraftIds);
    if (!this.data.hqProductDraftAll && !ids.length) { this.setData({ hqProductDraftError: "请选择项目或全部项目" }); return; }
    if (ids.length > 500) { this.setData({ hqProductDraftError: "单次最多选择 500 个项目" }); return; }
    const changed = JSON.stringify(ids) !== JSON.stringify(hqSelectedProductIds(this.data));
    this.setData({ ...hqProjectSelection(this.data.hqProducts, ids), hqProductPickerOpen: false, hqProductDraftError: "" });
    if (changed) return this.loadHqRanking(1);
  },
  previousHqPage() { if (!this.data.hqRankingPage.previousDisabled) this.loadHqRanking(this.data.hqRankingPage.page - 1); },
  nextHqPage() { if (!this.data.hqRankingPage.nextDisabled) this.loadHqRanking(this.data.hqRankingPage.page + 1); },
  openHqRankedProfile(event) {
    const { id, dimension } = event.currentTarget.dataset;
    if (!["hq", "distributor"].includes(this.data.session?.role) || this.data.hqRankingLoading || this.data.hqRankingError
      || !["store", "teacher"].includes(dimension) || dimension !== this.data.hqDimension) return;
    const row = this.data.hqRanking.find((item) => String(item.entityId) === String(id));
    if (dimension === "teacher" && this.data.session.role === "distributor") return;
    if (!row?.profileRef) return;
    const route = dimension === "store" ? "store-detail/index?storeRef" : "teacher-detail/index?teacherRef";
    wx.navigateTo({ url: `/pages/${route}=${encodeURIComponent(row.profileRef)}` });
  },
  rememberHqRankingScroll(event) {
    const scrollLeft = Number(event.detail && event.detail.scrollLeft);
    if (Number.isFinite(scrollLeft) && scrollLeft >= 0) this.data.hqRankingScrollLeft = scrollLeft;
  },
  inputHqPage(event) { this.setData({ hqRankingInput: String(event.detail.value || "") }); },
  jumpHqPage() {
    const raw = String(this.data.hqRankingInput || "").trim();
    const page = Number(raw);
    if (!/^\d+$/.test(raw) || page < 1 || !Number.isSafeInteger(page)) {
      this.setData({ message: "请输入有效的正整数页码", error: true }); return;
    }
    const totalPages = Math.max(1, Number(this.data.hqRankingPage.totalPages || 1));
    if (page > totalPages) {
      this.setData({ message: `请输入 1 至 ${totalPages} 之间的页码`, error: true }); return;
    }
    return this.loadHqRanking(page);
  },
  retryHqRanking() { return this.loadHqRanking(this._hqRankingRetryPage || this.data.hqRankingPage.page || 1); },
  openHqQuery(event) {
    const drill = String(event.currentTarget.dataset.drill || "").toLowerCase();
    if (!["recharge", "refund", "verification", "experience"].includes(drill)) return;
    const type = ["recharge", "refund"].includes(drill) ? "recharge" : "verification";
    wx.navigateTo({ url: `/pages/records/index?type=${type}&drill=${drill}&startDate=${encodeURIComponent(this.data.hqStart)}&endDate=${encodeURIComponent(this.data.hqEnd)}` });
  },
  noop() {},
  async exportHqRanking() {
    if (this.data.loading || this.data.hqRankingLoading || this.data.hqExporting || this.data.hqRankingError) return;
    const period = this.data.hqPeriod;
    const range = dashboard.hqRange(this.data.hqPeriod, { startDate: this.data.hqStart, endDate: this.data.hqEnd });
    if (period !== "ALL" && (!range.startDate || !range.endDate || range.startDate > range.endDate || dashboard.rangeDays(range.startDate, range.endDate) > 366)) {
      this.setData({ message: "请选择不超过 366 天的有效日期范围", error: true });
      return;
    }
    const reportRange = hqRangePayload(period, range);
    const dimension = this.data.hqDimension;
    const rankingMetric = this.data.hqRankingMetric;
    const productIds = hqSelectedProductIds(this.data);
    const productId = productIds.length === 1 ? productIds[0] : "";
    const dimensionLabel = this.data.hqDimensionLabels[this.data.hqDimensionIndex] || "分类";
    const metricLabel = this.data.hqRankingMetricLabels[this.data.hqRankingMetricIndex] || "业务";
    const selectedProjectNames = productIds.map(id => this.data.hqProducts.find(p => p.id === id)?.label || `项目 ${id}`);
    const productLabel = this.data.hqProductScopeFullLabel || this.data.hqProductScopeLabel || this.data.hqProductLabels[this.data.hqProductIndex] || "全部项目";
    this.setData({ hqExporting: true, message: "正在读取项目汇总与完整排名…", error: false });
    try {
      const overview = await callStaff("getHqDashboard", { mode: "overview", ...reportRange });
      if (!overview?.totals) throw new Error("报表业务合计读取失败，请重新导出");
      const reportTotals = dashboard.totals(overview.totals);
      const productRows = [];
      let productPageNumber = 1;
      let productTotalPages = 1;
      do {
        this.setData({ message: `正在读取项目汇总 ${productPageNumber} / ${productTotalPages}…`, error: false });
        const result = await callStaff("getHqDashboard", {
          mode: "product-summary", pageNumber: productPageNumber, pageSize: REPORT_EXPORT_PAGE_SIZE,
          ...reportRange
        });
        const summary = hqProductSummaryView(result);
        if (summary.page.total > REPORT_EXPORT_MAX_ROWS) throw new Error(`项目汇总共有 ${summary.page.total} 项，单次 PDF 最多绘制 ${REPORT_EXPORT_MAX_ROWS} 项`);
        if (productRows.length + summary.rows.length > REPORT_EXPORT_MAX_ROWS) throw new Error(`单次 PDF 最多绘制 ${REPORT_EXPORT_MAX_ROWS} 个项目`);
        productTotalPages = Math.max(1, summary.page.totalPages);
        productRows.push(...summary.rows.map((row) => ({ name: row.productName, ...row })));
        productPageNumber += 1;
      } while (productPageNumber <= productTotalPages);

      const rankingRows = [];
      let pageNumber = 1;
      let totalPages = 1;
      let rankingTotal = 0;
      do {
        this.setData({ message: `正在读取完整排名 ${pageNumber} / ${totalPages}…`, error: false });
        const result = await callStaff("getHqDashboard", {
          mode: "ranking", dimension, rankingMetric, productId, productIds,
          pageNumber, pageSize: REPORT_EXPORT_PAGE_SIZE,
          ...reportRange
        });
        const ranking = result.ranking || {};
        if (!hqRankingMatches(ranking, dimension, rankingMetric, productId, productIds)) {
          throw new Error("排名项目范围未确认，请更新服务后重新读取");
        }
        const total = dashboard.count(ranking.total);
        if (total > REPORT_EXPORT_MAX_ROWS) throw new Error(`当前${dimensionLabel}排名共有 ${total} 条；请缩小统计日期范围后再导出（单次最多 ${REPORT_EXPORT_MAX_ROWS} 条）`);
        totalPages = Math.max(1, dashboard.count(ranking.totalPages) || Math.ceil(total / REPORT_EXPORT_PAGE_SIZE));
        const rows = dashboard.hqRows(ranking.rows, dimension);
        if (rankingRows.length + rows.length > REPORT_EXPORT_MAX_ROWS) throw new Error(`单次 PDF 最多绘制 ${REPORT_EXPORT_MAX_ROWS} 条排名`);
        rankingRows.push(...rows);
        rankingTotal = dashboard.count(ranking.rankingTotal) || rankingTotal;
        pageNumber += 1;
      } while (pageNumber <= totalPages);

      this.setData({ message: "正在绘制矢量 PDF…", error: false });
      const reportStartDate = period === "ALL" ? "最早记录" : range.startDate;
      const reportEndDate = period === "ALL" ? "今天" : range.endDate;
      const cjkFontBytes = await hqReport.loadCjkFontBytes();
      const output = hqReport.createReportPdf({
        cjkFontBytes,
        startDate: reportStartDate, endDate: reportEndDate, dimensionLabel,
        metric: rankingMetric, metricLabel, productLabel, selectedProjectNames, generatedAt: reportTimestamp(),
        productRows, totals: reportTotals, rankingRows, rankingTotal
      });
      const baseName = hqReport.safeFilename(`露思卓儿总部-${period === "ALL" ? "全部时间" : `${range.startDate}至${range.endDate}`}-${dimensionLabel}-${metricLabel}排名`);
      const filePath = `${wx.env.USER_DATA_PATH}/${baseName}.pdf`;
      const bytes = output.bytes;
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      await wxCall((resolve, reject) => wx.getFileSystemManager().writeFile({ filePath, data: buffer, success: resolve, fail: reject }));
      await openPdfDocument(filePath);
      this.setData({ message: `矢量 PDF 已打开，共 ${output.pages} 页；可通过右上角菜单分享或保存。`, error: false });
    } catch (error) {
      const cancelled = /cancel/i.test(String(error && (error.errMsg || error.message) || ""));
      this.setData({ message: cancelled ? "已取消打开 PDF" : error.message || error.errMsg || "矢量 PDF 导出失败", error: !cancelled });
    } finally { this.setData({ hqExporting: false }); }
  },

  ensureBusinessStore() {
    if (this.data.session.role === "teacher") return true;
    const store = getSelectedStore(this.data.session);
    if (!store) { this.setData({ message: "当前登录门店读取失败，请重新登录后再办理业务", error: true }); return null; }
    return store;
  },
  openCustomerCreate() { this.closeMenus(); if (this.ensureBusinessStore()) wx.navigateTo({ url: "/pages/customer-create/index" }); },
  openRecharge(event) { this.closeMenus(); if (this.ensureBusinessStore()) wx.navigateTo({ url: `/pages/recharge/index?mode=${event.currentTarget.dataset.mode}` }); },
  openProductPurchase() { this.closeMenus(); if (this.ensureBusinessStore()) wx.navigateTo({ url: "/pages/product-purchase/index" }); },
  openVerification(event) { this.closeMenus(); if (this.ensureBusinessStore()) wx.navigateTo({ url: `/pages/verification/index?mode=${event.currentTarget.dataset.mode}` }); },
  editSelf() { if (this.data.session.role === "teacher") wx.navigateTo({ url: "/pages/teacher-edit/self" }); },
  openTeacherFace() { if (this.data.session.role === "teacher") wx.navigateTo({ url: "/pages/teacher-face/index" }); },
  openCustomers() { wx.navigateTo({ url: "/pages/customers/index" }); },
  openQuery(event) {
    const type = String(event.currentTarget.dataset.type || "customer");
    this.closeMenus();
    if (type === "customer") wx.navigateTo({ url: "/pages/customers/index" });
    else if (type === "inactive-customer") wx.navigateTo({ url: "/pages/inactive-customers/index" });
    else if (type === "low-balance-customer") wx.navigateTo({ url: "/pages/low-balance-customers/index" });
    else if (type === "rating-analysis") wx.navigateTo({ url: "/pages/rating-analysis/index" });
    else if (type === "daily-report-tracking" && this.data.session.role === "hq") wx.navigateTo({ url: "/pages/daily-report-tracking/index" });
    else if (type === "attendance-tracking" && this.data.session.role === "hq") wx.navigateTo({ url: "/pages/attendance-tracking/index" });
    else wx.navigateTo({ url: `/pages/records/index?type=${type}` });
  },
  editStorePassword() {
    const session = requireSession();
    if (session?.role !== "store" || session.uid !== this.data.session?.uid || session.storeId !== this.data.session?.storeId) return;
    wx.navigateTo({ url: "/pages/store-edit/self" });
  },
  manageStoreSubaccounts() { if (this.data.session?.role === "store" && this.data.session.canManageStoreSubaccounts) wx.navigateTo({ url: "/pages/store-subaccounts/index" }); },
  openManagement(event) {
    if (this.data.session.role !== "hq") return;
    const type = String(event.currentTarget.dataset.type || "project");
    this.closeMenus();
    if (type === "region") wx.navigateTo({ url: "/pages/distributors/index" });
    else if (type === "project") wx.navigateTo({ url: "/pages/product-management/index" });
    else if (type === "product") wx.navigateTo({ url: "/pages/retail-product-management/index" });
    else wx.navigateTo({ url: `/pages/hq-directory/index?type=${encodeURIComponent(type)}` });
  },
  openReview(event) {
    const type = String(event.currentTarget.dataset.type || "recharge");
    if (!["recharge", "refund", "verification", "product-purchase"].includes(type)) return;
    this.closeMenus();
    wx.navigateTo({ url: `/pages/reviews/index?type=${encodeURIComponent(type)}` });
  },
  openCustomer(event) {
    const code = String(event.currentTarget.dataset.code || "");
    if (code) wx.navigateTo({ url: `/pages/customer-detail/index?customerCode=${encodeURIComponent(code)}` });
  },
  openOrder(event) {
    const id = String(event.currentTarget.dataset.id || "");
    const code = String(event.currentTarget.dataset.code || "");
    const category = String(event.currentTarget.dataset.category || "").toUpperCase();
    const config = dashboard.TYPE_CONFIG[category];
    if (!id || !config) return;
    wx.navigateTo({
      url: `/pages/order-detail/index?type=${config.recordType.toLowerCase()}&category=${category}&recordId=${encodeURIComponent(id)}&recordCode=${encodeURIComponent(code)}`
    });
  },
  async logout() {
    try { await signOut(); }
    finally { wx.reLaunch({ url: "/pages/login/index" }); }
  }
});
