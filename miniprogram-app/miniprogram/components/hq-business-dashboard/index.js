const { callFace, callStaff, callDistributor } = require("../../services/api");
const { requireSession } = require("../../services/session");
const dashboard = require("../../services/home-dashboard");

const PAGE_SIZE = 10;
const SUMMARY_BATCH_SIZE = 500;
const rangeOptions = active => dashboard.RANGE_OPTIONS.map(item => ({ ...item, active: item.value === active }));
function pageView(value = {}) {
  const page = dashboard.pageState(value);
  return { ...page, previousDisabled: page.page <= 1, nextDisabled: page.page >= page.totalPages };
}
function recordView(items, type, showTeacher = false) {
  const records = dashboard.records(items, type);
  if (showTeacher) records.forEach((row, i) => {
    const name = String(items[i].teacherName || items[i].teacher_name || "").trim();
    row.teacherName = name || "未指定";
    row.teacherId = name ? String(items[i].teacherId || items[i].teacher_id || "") : "";
  });
  const visibleRows = Math.min(PAGE_SIZE, records.length);
  return { showTeacher, businessRecords: records, businessTabletVisibleRows: visibleRows,
    businessViewportHeight: 64 + (visibleRows ? visibleRows * 72 : 104) };
}
function summaryPayload(scope) {
  return scope.period === "ALL" ? { allTime: true } : dashboard.payload(scope.startDate, scope.endDate);
}

Component({
  properties: { distributorId: { type: String, value: "", observer() { if (this._attached) { this._refreshPromise = null; this.refresh(); } } } },
  data: {
    rangePreset: "TODAY", rangeOptions: rangeOptions("TODAY"),
    rangeMoreOptions: dashboard.RANGE_OPTIONS.slice(3), rangeMoreIndex: 0, rangeMoreLabel: "更多",
    rangeStart: "", rangeEnd: "", rangeLabel: "今天", customRangeVisible: false,
    summaryRows: [], summaryLoading: true, summaryError: "", totals: { ...dashboard.EMPTY_TOTALS }, totalsReady: false,
    businessType: "VERIFICATION", businessTabs: dashboard.tabs(dashboard.EMPTY_TOTALS, "VERIFICATION"),
    ...recordView([], "VERIFICATION"), businessPage: pageView(), businessPageInput: "1", businessScrollLeft: 0,
    businessLoading: true, businessError: "", message: ""
  },
  lifetimes: {
    attached() {
      this._attached = true;
      this._authorized = ["hq", "distributor"].includes(requireSession(["hq", "distributor"])?.role);
      if (this._authorized) this.refresh();
    },
    detached() {
      this._attached = false;
      this._summaryEpoch = (this._summaryEpoch || 0) + 1;
      this._recordsEpoch = (this._recordsEpoch || 0) + 1;
    }
  },
  pageLifetimes: {
    hide() {
      this._refreshPromise = null;
      this._scope = null;
      this._summaryEpoch = (this._summaryEpoch || 0) + 1;
      this._recordsEpoch = (this._recordsEpoch || 0) + 1;
      this.setData({ summaryRows: [], summaryLoading: true, totalsReady: false,
        businessTabs: dashboard.tabs({}, this.data.businessType), ...recordView([], this.data.businessType), businessLoading: true });
    }
  },
  methods: {
    reportStaff(action, payload) { return this.data.distributorId ? callDistributor(action,{...payload,distributorId:this.data.distributorId}) : callStaff(action,payload); },
    reportFace(action, payload) { return this.data.distributorId ? callDistributor(action,{...payload,distributorId:this.data.distributorId}) : callFace(action,payload); },
    reveal() {
      wx.nextTick(() => { if (this._attached) this.selectComponent("#hq-project-summary")?.measureTable(); });
    },
    refresh() {
      if (!this._authorized || !this._attached) return Promise.resolve();
      if (this._refreshPromise) return this._refreshPromise;
      const pending = this.loadOverview();
      this._refreshPromise = pending;
      pending.finally(() => { if (this._refreshPromise === pending) this._refreshPromise = null; });
      return pending;
    },
    async loadOverview() {
      if (!this._authorized || !this._attached) return;
      const period = this.data.rangePreset;
      const range = dashboard.hqRange(period, { startDate: this.data.rangeStart, endDate: this.data.rangeEnd });
      if (period !== "ALL" && (!range.startDate || !range.endDate || range.startDate > range.endDate
        || dashboard.rangeDays(range.startDate, range.endDate) > 366)) {
        this._summaryEpoch = (this._summaryEpoch || 0) + 1;
        this._recordsEpoch = (this._recordsEpoch || 0) + 1;
        this._scope = null;
        const message = "请选择不超过 366 天的有效日期范围";
        this.setData({ summaryRows: [], summaryLoading: false, summaryError: message, totalsReady: false,
          ...recordView([], this.data.businessType), businessPage: pageView(), businessPageInput: "1",
          businessLoading: false, businessError: message, message });
        return;
      }
      const scope = this._scope = { period, ...range, ...(period === "ALL" ? { endDate: dashboard.today() } : {}) };
      const epoch = this._summaryEpoch = (this._summaryEpoch || 0) + 1;
      const current = () => this._attached && epoch === this._summaryEpoch && scope === this._scope;
      this.setData({ rangeStart: range.startDate, rangeEnd: range.endDate,
        rangeLabel: dashboard.periodLabel(period, range.startDate, range.endDate),
        summaryRows: [], summaryLoading: true, summaryError: "", totals: { ...dashboard.EMPTY_TOTALS }, totalsReady: false,
        businessTabs: dashboard.tabs(dashboard.EMPTY_TOTALS, this.data.businessType), message: "" });
      const recordsRead = this.loadRecords(1);
      const [overview, summary] = await Promise.allSettled([
        this.reportStaff("getHqDashboard", { mode: "overview", ...summaryPayload(scope) }),
        dashboard.readAllProjectSummaryPages(pageNumber => this.reportStaff("getHqDashboard", {
          mode: "product-summary", pageNumber, pageSize: SUMMARY_BATCH_SIZE, ...summaryPayload(scope)
        }), current)
      ]);
      if (current()) {
        const patch = { summaryLoading: false };
        if (overview.status === "fulfilled" && overview.value?.totals) {
          patch.totals = dashboard.totals(overview.value.totals);
          patch.totalsReady = true;
          patch.businessTabs = dashboard.tabs(patch.totals, this.data.businessType);
        } else {
          patch.summaryError = overview.reason?.message || "业务合计读取失败，请重新读取";
        }
        if (summary.status === "fulfilled") {
          patch.summaryRows = dashboard.hqRows(summary.value.productSummary.rows, "project").map(row => ({
            productId: row.entityId, productName: row.name,
            verification: row.verification, recharge: row.recharge, experience: row.experience, refund: row.refund
          }));
        } else {
          patch.summaryError = summary.reason?.message || "项目汇总读取失败，请重新读取";
        }
        this.setData(patch);
      }
      await recordsRead;
    },
    async loadRecords(page = 1) {
      if (!this._authorized || !this._attached || !this._scope) return;
      const scope = this._scope, type = this.data.businessType, config = dashboard.TYPE_CONFIG[type];
      const epoch = this._recordsEpoch = (this._recordsEpoch || 0) + 1;
      this._retryPage = page;
      const current = () => this._attached && epoch === this._recordsEpoch && scope === this._scope && type === this.data.businessType;
      this.setData({ businessLoading: true, businessError: "", ...recordView([], type),
        businessPage: pageView(), businessPageInput: "1", businessScrollLeft: 0, message: "" });
      try {
        const value = await this.reportFace("queryStoreBusinessRecords", {
          mode: "browse", statusCategory: "APPROVED", productId: "ALL", recordType: config.recordType,
          verificationType: config.verificationType, rechargeType: config.rechargeType,
          page, pageSize: PAGE_SIZE,
          ...(scope.period === "ALL" ? { endDate: scope.endDate } : dashboard.payload(scope.startDate, scope.endDate))
        });
        if (!current()) return;
        if (!Array.isArray(value?.records) || !Number.isFinite(Number(value.total))) throw new Error("业务明细返回不完整，请重新读取");
        const businessPage = pageView(value);
        const showTeacher = !this.data.distributorId && requireSession(["hq", "distributor"])?.role === "hq";
        this.setData({ ...recordView(value.records, type, showTeacher), businessPage,
          businessPageInput: String(businessPage.page), businessScrollLeft: 0 });
      } catch (error) {
        if (current()) this.setData({ businessError: error.message || "业务明细读取失败，请重新读取" });
      } finally {
        if (current()) this.setData({ businessLoading: false });
      }
    },
    chooseMoreRange(event) {
      const item = this.data.rangeMoreOptions[Number(event.detail.value)];
      if (item) this.chooseRange({ currentTarget: { dataset: { preset: item.value } } });
    },
    chooseRange(event) {
      const period = String(event.currentTarget.dataset.preset || "");
      if (!dashboard.RANGE_OPTIONS.some(item => item.value === period)) return;
      const more = this.data.rangeMoreOptions.findIndex(item => item.value === period);
      const range = dashboard.hqRange(period, { startDate: this.data.rangeStart, endDate: this.data.rangeEnd });
      const fallback = dashboard.hqRange("TODAY");
      this.setData({ rangePreset: period, rangeOptions: rangeOptions(period), customRangeVisible: period === "CUSTOM",
        rangeMoreIndex: Math.max(0, more), rangeMoreLabel: more < 0 ? "更多" : this.data.rangeMoreOptions[more].label,
        rangeStart: range.startDate || (period === "CUSTOM" ? fallback.startDate : ""),
        rangeEnd: range.endDate || (period === "CUSTOM" ? fallback.endDate : "") });
      if (period !== "CUSTOM") return this.loadOverview();
    },
    changeRangeStart(event) { this.setData({ rangeStart: event.detail.value }); },
    changeRangeEnd(event) { this.setData({ rangeEnd: event.detail.value }); },
    applyCustomRange() { return this.loadOverview(); },
    retrySummary() { return this.loadOverview(); },
    retryRecords() { return this.loadRecords(this._retryPage || 1); },
    selectBusinessType(event) {
      const type = String(event.currentTarget.dataset.type || "");
      if (!dashboard.TYPE_CONFIG[type]) return;
      this.setData({ businessType: type, businessTabs: dashboard.tabs(this.data.totals, type) });
      return this.loadRecords(1);
    },
    previousPage() { if (!this.data.businessLoading && !this.data.businessPage.previousDisabled) return this.loadRecords(this.data.businessPage.page - 1); },
    nextPage() { if (!this.data.businessLoading && !this.data.businessPage.nextDisabled) return this.loadRecords(this.data.businessPage.page + 1); },
    inputPage(event) { this.setData({ businessPageInput: String(event.detail.value || "") }); },
    jumpPage() {
      const raw = String(this.data.businessPageInput || "").trim(), page = Number(raw);
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(page) || page < 1 || page > this.data.businessPage.totalPages) {
        this.setData({ message: `请输入 1 至 ${this.data.businessPage.totalPages} 之间的页码` });
        return;
      }
      return this.loadRecords(page);
    },
    rememberScroll(event) {
      const value = Number(event.detail?.scrollLeft);
      if (Number.isFinite(value) && value >= 0) this.data.businessScrollLeft = value;
    },
    openTeacher(event) {
      const id = String(event.currentTarget.dataset.id || "");
      if (!this._attached || !this.data.showTeacher || this.data.distributorId || !/^[1-9]\d*$/.test(id)) return;
      if (requireSession(["hq", "distributor"])?.role === "hq" && this.data.businessRecords.some(row => row.teacherId === id)) {
        wx.navigateTo({ url: `/pages/teacher-detail/index?teacherId=${encodeURIComponent(id)}` });
      }
    },
    openCustomer(event) {
      const code = String(event.currentTarget.dataset.code || "");
      if (code && this.data.businessRecords.some(row => row.customerCode === code)) {
        wx.navigateTo({ url: `/pages/customer-detail/index?customerCode=${encodeURIComponent(code)}` });
      }
    },
    openOrder(event) {
      const id = String(event.currentTarget.dataset.id || ""), type = this.data.businessType;
      const row = this.data.businessRecords.find(item => item.id === id);
      if (!row) return;
      wx.navigateTo({ url: `/pages/order-detail/index?type=${dashboard.TYPE_CONFIG[type].recordType.toLowerCase()}&category=${type}&recordId=${encodeURIComponent(id)}&recordCode=${encodeURIComponent(row.recordCode)}` });
    }
  }
});
