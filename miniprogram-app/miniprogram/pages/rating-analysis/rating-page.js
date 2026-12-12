const { requireTeamAccess } = require("../../services/teacher-team");
const { callRating } = require("../../services/api");
const { requireSession, readSession } = require("../../services/session");
const {
  EXPORT_BATCH_SIZE,
  EXPORT_MAX_ROWS,
  createGroupedWorkbook,
  openWorkbook
} = require("../../services/grouped-table-export");
const { PDF_EXPORT_MAX_ROWS, createGroupedPdf, loadCjkFontBytes, openPdf } = require("../../services/grouped-table-pdf");
const query = require("../../services/query-tools");

const PAGE_SIZE = 10;
const SCORE_COLORS = Object.freeze(["#b9aea0", "#a9554b", "#c87348", "#c39945", "#82905e", "#47745e"]);
const EMPTY_SUMMARY = Object.freeze({ total: 0, rated: 0, unrated: 0, scoreCounts: [0, 0, 0, 0, 0, 0] });

function labels(options) { return options.map((item) => item.label); }
function values(options) { return options.map((item) => item.value); }
function percentage(count, total) { return total > 0 ? `${(Number(count || 0) * 100 / total).toFixed(1)}%` : "0.0%"; }
function statusSuffix(status) { return String(status || "").toUpperCase() === "ARCHIVED" ? "（已封存）" : ""; }

function pieSlices(items = []) {
  const segments = items.filter((item) => Number(item.count || 0) > 0);
  const total = segments.reduce((sum, item) => sum + Number(item.count || 0), 0);
  if (!total) return [];
  const slices = [];
  let cursor = -90;
  segments.forEach((item, itemIndex) => {
    let sweep = Number(item.count || 0) * 360 / total;
    while (sweep > 0.0001) {
      // The half-circle mask is supported by older iPad WebViews that do not
      // paint conic-gradient. Split larger sectors into <= 180 degree pieces.
      const piece = Math.min(180, sweep);
      slices.push({
        key: `${itemIndex}-${slices.length}`,
        sliceStyle: `transform: rotate(${cursor.toFixed(4)}deg);`,
        fillStyle: `background: ${item.color}; transform: rotate(${piece.toFixed(4)}deg);`
      });
      cursor += piece;
      sweep -= piece;
    }
  });
  return slices;
}

function scoreOptions(selected = []) {
  const chosen = new Set(selected.map(Number));
  return [0, 1, 2, 3, 4, 5].map((score) => ({
    score,
    label: score === 0 ? "0 未评价" : `${score} 分`,
    selected: chosen.has(score)
  }));
}

function normalizeSummary(source = {}) {
  const counts = Array.from({ length: 6 }, (_, score) => Number(source.scoreCounts?.[score] || 0));
  const total = Number(source.total || 0);
  const rated = Number(source.rated || 0);
  const unrated = Number(source.unrated ?? Math.max(0, total - rated));
  const ratedCounts = counts.slice(1);
  const scoreLegend = ratedCounts.map((count, index) => ({
    score: index + 1,
    label: `${index + 1} 分`,
    count,
    percentage: percentage(count, rated),
    color: SCORE_COLORS[index + 1]
  }));
  const coverageLegend = [
    { label: "已评价", count: rated, percentage: percentage(rated, total), color: "#9b7335" },
    { label: "未评价", count: unrated, percentage: percentage(unrated, total), color: "#d8cbb8" }
  ];
  return {
    total, rated, unrated, scoreCounts: counts,
    coveragePercent: percentage(rated, total),
    scoreLegend,
    coverageLegend,
    scoreSlices: pieSlices(scoreLegend),
    coverageSlices: pieSlices(coverageLegend)
  };
}

function normalizeOrders(rows = []) {
  return rows.map((row) => {
    const score = Number(row.effectiveScore || 0);
    const rated = score > 0;
    const teacherName = String(row.teacherName || "");
    return {
      ...row,
      rowKey: String(row.id || row.recordCode || ""),
      id: String(row.id || ""),
      recordCode: String(row.recordCode || "—"),
      customerCode: String(row.customerCode || ""),
      customerName: String(row.customerName || "—"),
      storeName: String(row.storeName || "—"),
      productName: String(row.productName || "—"),
      teacherName: teacherName || "未指定",
      serviceTime: String(row.serviceTime || "—"),
      verificationType: String(row.verificationType || "NORMAL").toUpperCase() === "EXPERIENCE" ? "EXPERIENCE" : "NORMAL",
      effectiveScore: score,
      effectiveScoreLabel: rated ? `${score} 分` : "未评价",
      storeScoreLabel: rated ? `${Number(row.storeEnvironmentScore || 0)} 分` : "—",
      teacherScoreLabel: rated && teacherName ? `${Number(row.teacherServiceScore || 0)} 分` : "—",
      overallScoreLabel: rated ? `${Number(row.overallExperienceScore || 0)} 分` : "—"
    };
  });
}

function createRatingPage({ chartsOnly = false } = {}) {
return {
  data: {
    teamScope: false, rulesExpanded: false, chartsOnly,
    session: {}, loading: false, exporting: false, searched: false, message: "", error: false, tableScrollLeft: 0,
    stores: [], storeLabels: ["全部门店"], storeIndex: 0,
    products: [], productLabels: ["全部项目"], productIndex: 0,
    teachers: [], teacherLabels: ["全部老师", "未指定老师"], teacherValues: ["", "NONE"], teacherIndex: 0,
    timeLabels: labels(query.TIME_OPTIONS), timeValues: values(query.TIME_OPTIONS), ...query.defaultTimeFilter(),
    today: query.businessToday(), scoreOptions: scoreOptions(), selectedScores: [],
    orders: [], summary: normalizeSummary(EMPTY_SUMMARY),
    page: 1, pageSize: PAGE_SIZE, total: 0, totalPages: 1, pageJump: "1"
  },

  openRatingPage(event) {
    if (this.data.loading || this.data.exporting) return;
    const charts = event.currentTarget.dataset.view === "charts";
    if (charts === this.data.chartsOnly) return;
    wx.redirectTo({ url: `/pages/rating-analysis/${charts ? "charts" : "index"}${this.data.teamScope ? "?scope=TEAM" : ""}` });
  },

  toggleRules() { this.setData({ rulesExpanded: !this.data.rulesExpanded }); },

  async onLoad(options = {}) {
    let session;
    if (options.scope === "TEAM") {
      this.setData({ teamScope: true });
      try { session = await requireTeamAccess(); }
      catch (error) { this.setData({ message: error.message, error: true }); return; }
    } else session = requireSession(["hq", "store", "distributor"]);
    if (!session) return;
    this.setData({ session });
    wx.setNavigationBarTitle({ title: "露思卓儿" });
    await this.loadOptions();
    this._teamMounted = true;
  },

  async onShow() {
    if (!this.data.teamScope || !this._teamMounted) return;
    this.clearResults();
    try { await requireTeamAccess(); await this.loadOptions(); }
    catch (error) { this.setData({ message: error.message, error: true, stores: [], products: [], teachers: [] }); }
  },

  onPullDownRefresh() {
    if (this.data.exporting) { wx.stopPullDownRefresh(); return; }
    const action = this.loadOptions().then(() => this.data.searched ? this.load(1) : undefined);
    action.finally(() => wx.stopPullDownRefresh());
  },

  onUnload() {
    this._requestEpoch = Number(this._requestEpoch || 0) + 1;
    this._exportEpoch = Number(this._exportEpoch || 0) + 1;
    this._optionEpoch = Number(this._optionEpoch || 0) + 1;
    this._scrollResetEpoch = Number(this._scrollResetEpoch || 0) + 1;
  },

  async loadOptions() {
    const epoch = Number(this._optionEpoch || 0) + 1;
    this._optionEpoch = epoch;
    const selectedStoreId = this.data.storeIndex > 0 ? this.data.stores[this.data.storeIndex - 1]?.id : "";
    const selectedProductId = this.data.productIndex > 0 ? this.data.products[this.data.productIndex - 1]?.id : "";
    const selectedTeacherId = this.data.teacherValues[this.data.teacherIndex] || "";
    try {
      const result = await callRating(this.data.teamScope ? "getTeamRatingAnalysisOptions" : "getRatingAnalysisOptions");
      if (epoch !== this._optionEpoch) return;
      const stores = (result.stores || []).map((item) => ({
        id: String(item.id || ""), name: String(item.name || "未命名门店"),
        label: `${String(item.name || "未命名门店")}${statusSuffix(item.status)}`
      })).filter((item) => item.id);
      const products = (result.products || []).map((item) => ({
        id: String(item.id || ""), name: String(item.name || "未命名项目"),
        label: `${String(item.name || "未命名项目")}${statusSuffix(item.status)}`
      })).filter((item) => item.id);
      const teachers = (result.teachers || []).map((item) => ({
        id: String(item.id || ""), name: String(item.name || "未命名老师"),
        label: `${String(item.name || "未命名老师")}${statusSuffix(item.status)}`
      })).filter((item) => item.id);
      const teacherValues = ["", "NONE", ...teachers.map((item) => item.id)];
      this.setData({
        stores, storeLabels: ["全部门店", ...stores.map((item) => item.label)],
        storeIndex: selectedStoreId ? Math.max(0, stores.findIndex((item) => item.id === selectedStoreId) + 1) : 0,
        products, productLabels: ["全部项目", ...products.map((item) => item.label)],
        productIndex: selectedProductId ? Math.max(0, products.findIndex((item) => item.id === selectedProductId) + 1) : 0,
        teachers, teacherLabels: ["全部老师", "未指定老师", ...teachers.map((item) => item.label)], teacherValues,
        teacherIndex: Math.max(0, teacherValues.indexOf(selectedTeacherId))
      });
    } catch (error) {
      if (epoch === this._optionEpoch) {
        if (this.data.teamScope) this.clearResults({ stores: [], products: [], teachers: [], teacherLabels: ["全部老师", "未指定老师"], teacherValues: ["", "NONE"], productLabels: ["全部项目"], teacherIndex: 0, productIndex: 0 });
        this.setData({ message: error.message || "评价查询选项读取失败", error: true });
      }
    }
  },

  clearResults(changes = {}) {
    this._requestEpoch = Number(this._requestEpoch || 0) + 1;
    this._exportEpoch = Number(this._exportEpoch || 0) + 1;
    this.setData({
      ...changes, loading: false, exporting: false, searched: false, orders: [], summary: normalizeSummary(EMPTY_SUMMARY),
      page: 1, total: 0, totalPages: 1, pageJump: "1", tableScrollLeft: 0, message: "", error: false
    });
  },

  chooseStore(event) { this.clearResults({ storeIndex: Number(event.detail.value) }); },
  chooseProduct(event) { this.clearResults({ productIndex: Number(event.detail.value) }); },
  chooseTeacher(event) { this.clearResults({ teacherIndex: Number(event.detail.value) }); },
  chooseTime(event) {
    const timeIndex = Number(event.detail.value);
    const value = this.data.timeValues[timeIndex] || "TODAY";
    const range = query.timeRange(value, { startDate: this.data.startDate, endDate: this.data.endDate });
    this.clearResults({ timeIndex, customRange: value === "CUSTOM", startDate: range.startDate, endDate: range.endDate });
  },
  changeStart(event) { this.clearResults({ startDate: event.detail.value }); },
  changeEnd(event) { this.clearResults({ endDate: event.detail.value }); },

  toggleScore(event) {
    const score = Number(event.currentTarget.dataset.score);
    if (!Number.isInteger(score) || score < 0 || score > 5) return;
    const selected = new Set(this.data.selectedScores.map(Number));
    if (selected.has(score)) {
      selected.delete(score);
    } else selected.add(score);
    const selectedScores = [...selected].sort((left, right) => left - right);
    this.clearResults({ selectedScores, scoreOptions: scoreOptions(selectedScores) });
  },

  payload(page, pageSize = PAGE_SIZE) {
    const result = { pageNumber: page, pageSize, scores: this.data.chartsOnly ? [0, 1, 2, 3, 4, 5] : this.data.selectedScores.slice() };
    if (["hq", "distributor"].includes(this.data.session.role) && this.data.storeIndex > 0) {
      result.storeId = this.data.stores[this.data.storeIndex - 1]?.id || "";
    }
    if (this.data.productIndex > 0) result.productId = this.data.products[this.data.productIndex - 1]?.id || "";
    const teacherId = this.data.teacherValues[this.data.teacherIndex] || "";
    if (teacherId) result.teacherId = teacherId;
    result.startDate = this.data.startDate || "";
    result.endDate = this.data.endDate || "";
    return result;
  },

  validRange() {
    const start = String(this.data.startDate || "");
    const end = String(this.data.endDate || "");
    if ((!start && end) || (start && !end)) return "开始日期和结束日期必须同时填写";
    if (start && start > end) return "开始日期不能晚于结束日期";
    if (start && (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000 > 366) {
      return "自定义时间范围不能超过 366 天";
    }
    return "";
  },

  search() {
    const rangeError = this.validRange();
    if (rangeError) { this.setData({ message: rangeError, error: true }); return; }
    if (!this.data.chartsOnly && !this.data.selectedScores.length) { this.setData({ message: "请至少选择一个评分", error: true }); return; }
    this.load(1);
  },

  async load(page = 1) {
    if (!this.data.chartsOnly && !this.data.selectedScores.length) { this.setData({ message: "请至少选择一个评分", error: true }); return; }
    const epoch = Number(this._requestEpoch || 0) + 1;
    this._requestEpoch = epoch;
    const targetPage = Math.max(1, Number(page) || 1);
    this.setData({ loading: true, message: "", error: false });
    try {
      const result = await callRating(this.data.teamScope ? "queryTeamRatingAnalysis" : "queryRatingAnalysis", this.payload(targetPage));
      if (epoch !== this._requestEpoch) return;
      const summary = normalizeSummary(result.summary || EMPTY_SUMMARY);
      const actualPage = Math.max(1, Number(result.pageNumber || 1));
      this.setData({
        searched: true, orders: normalizeOrders(result.orders || []), summary,
        page: actualPage, pageJump: String(actualPage), total: Number(result.total || 0),
        totalPages: Math.max(1, Number(result.totalPages || 1))
      });
      this.resetTableScroll();
    } catch (error) {
      if (epoch !== this._requestEpoch) return;
      this.setData({
        searched: true, orders: [], summary: normalizeSummary(EMPTY_SUMMARY), page: 1, pageJump: "1",
        total: 0, totalPages: 1, tableScrollLeft: 0,
        message: error.message || "评价分析读取失败", error: true
      });
    } finally {
      if (epoch === this._requestEpoch) this.setData({ loading: false });
    }
  },

  resetSearch() {
    this.clearResults({
      storeIndex: 0, productIndex: 0, teacherIndex: 0,
      ...query.defaultTimeFilter(), selectedScores: [], scoreOptions: scoreOptions()
    });
  },

  resetTableScroll() {
    const epoch = Number(this._scrollResetEpoch || 0) + 1;
    this._scrollResetEpoch = epoch;
    this.setData({ tableScrollLeft: 1 }, () => {
      if (epoch === this._scrollResetEpoch) this.setData({ tableScrollLeft: 0 });
    });
  },

  previousPage() { if (!this.data.loading && !this.data.exporting && this.data.page > 1) this.load(this.data.page - 1); },
  nextPage() { if (!this.data.loading && !this.data.exporting && this.data.page < this.data.totalPages) this.load(this.data.page + 1); },
  inputPageJump(event) { this.setData({ pageJump: String(event.detail.value || "") }); },
  jumpPage() {
    if (this.data.exporting) return;
    const page = Number(this.data.pageJump);
    if (!Number.isInteger(page) || page < 1 || page > this.data.totalPages) {
      this.setData({ message: `请输入 1 到 ${this.data.totalPages} 的有效页码`, error: true });
      return;
    }
    this.load(page);
  },

  selectedStoreName() {
    if (!["hq", "distributor"].includes(this.data.session.role)) return String(this.data.session.storeName || "本门店");
    if (this.data.storeIndex <= 0) return "全部门店";
    return String(this.data.stores[this.data.storeIndex - 1]?.name || "指定门店");
  },
  selectedProductName() {
    if (this.data.productIndex <= 0) return "全部项目";
    return String(this.data.products[this.data.productIndex - 1]?.name || "指定项目");
  },
  selectedTeacherName() {
    return String(this.data.teacherLabels[this.data.teacherIndex] || "全部老师");
  },
  exportCriteria(today, count) {
    const scoreText = this.data.selectedScores.map((score) => score === 0 ? "未评价" : `${score}分`).join("、");
    const coverage = this.data.summary.coveragePercent || "0.0%";
    const distribution = (this.data.summary.scoreLegend || []).map((item) => `${item.label}${item.count}单/${item.percentage}`).join("、");
    return `门店：${this.selectedStoreName()}｜项目：${this.selectedProductName()}｜老师：${this.selectedTeacherName()}｜时间：${this.data.startDate || "最早"} 至 ${this.data.endDate || "今天"}｜最低分：${scoreText}｜评价覆盖率：${coverage}｜1–5分分布：${distribution}｜导出日期：${today}｜共 ${count} 单`;
  },

  async collectAllOrders(expectedTotal, exportEpoch) {
    if (this.data.teamScope) throw new Error("小组评价仅支持页面查看");
    const result = await callRating("queryRatingAnalysis", { ...this.payload(1, EXPORT_BATCH_SIZE), exportAll: true });
    if (exportEpoch !== this._exportEpoch) return [];
    if (Number(result.total || 0) !== expectedTotal) throw new Error("查询结果在导出前发生变化，请重新查询后再导出");
    const rows = normalizeOrders(result.orders || []);
    if (rows.length !== expectedTotal) throw new Error("完整导出结果校验失败，请重新查询后再导出");
    const uniqueRows = new Map(rows.map((row) => [row.rowKey, row]));
    if (uniqueRows.size !== rows.length) throw new Error("完整导出出现重复工单，请重新查询后再导出");
    return [...uniqueRows.values()];
  },

  async exportAll(format = "excel") {
    if (this.data.teamScope) return;
    const expectedTotal = Number(this.data.total || 0);
    if (!this.data.searched || this.data.loading || this.data.exporting || expectedTotal <= 0) return;
    const exportLimit = format === "pdf" ? PDF_EXPORT_MAX_ROWS : EXPORT_MAX_ROWS;
    if (expectedTotal > exportLimit) {
      this.setData({ message: `当前结果有 ${expectedTotal} 单，单次最多导出 ${exportLimit} 单，请缩小查询范围`, error: true });
      return;
    }
    const exportEpoch = Number(this._exportEpoch || 0) + 1;
    this._exportEpoch = exportEpoch;
    const uid = readSession()?.uid;
    const isCurrent = () => exportEpoch === this._exportEpoch && readSession()?.uid === uid;
    this.setData({ exporting: true, message: `正在准备导出 0 / ${expectedTotal} 单…`, error: false });
    try {
      const rows = await this.collectAllOrders(expectedTotal, exportEpoch);
      if (!isCurrent()) return;
      const today = query.businessToday();
      const reportOptions = {
        title: "评价分析查询结果", sheetName: "评价分析",
        criteria: this.exportCriteria(today, rows.length), rows,
        groupKey: (row) => row.storeId || row.storeName,
        groupLabel: (row) => row.storeName,
        columns: [
          { key: "recordCode", header: "工单号", width: 22 },
          { key: "customerName", header: "客户", width: 18 },
          { key: "storeName", header: "门店", width: 18 },
          { key: "productName", header: "项目", width: 18 },
          { key: "teacherName", header: "老师", width: 16 },
          { key: "serviceTime", header: "服务时间", width: 20 },
          { key: "effectiveScoreLabel", header: "最低分", width: 11 },
          { key: "storeScoreLabel", header: "门店环境", width: 11 },
          { key: "teacherScoreLabel", header: "老师服务", width: 11 },
          { key: "overallScoreLabel", header: "整体体验", width: 11 }
        ]
      };
      if (format === "pdf") reportOptions.cjkFontBytes = await loadCjkFontBytes();
      if (!isCurrent()) return;
      const report = format === "pdf" ? createGroupedPdf(reportOptions) : createGroupedWorkbook(reportOptions);
      if (format === "pdf") await openPdf({ bytes: report.bytes, filename: `评价分析-${today}`, valid: isCurrent });
      else await openWorkbook({ bytes: report.bytes, filename: `评价分析-${today}`, valid: isCurrent });
      if (isCurrent()) this.setData({ message: `已导出 ${report.rowCount} 单的 ${format === "pdf" ? "PDF" : "Excel"}，并按 ${report.groupCount} 个门店分组`, error: false });
    } catch (error) {
      if (!isCurrent()) return;
      const cancelled = /cancel/i.test(String(error && (error.errMsg || error.message) || ""));
      this.setData({ message: cancelled ? `已取消打开 ${format === "pdf" ? "PDF" : "Excel"}` : error.message || error.errMsg || "评价分析导出失败", error: !cancelled });
    } finally {
      if (exportEpoch === this._exportEpoch) this.setData({ exporting: false });
    }
  },

  exportExcel() { return this.exportAll("excel"); },
  exportPdf() { return this.exportAll("pdf"); },

  openCustomer(event) {
    if (this.data.teamScope) return;
    const code = String(event.currentTarget.dataset.code || "");
    if (code) wx.navigateTo({ url: `/pages/customer-detail/index?customerCode=${encodeURIComponent(code)}` });
  },
  openOrder(event) {
    if (this.data.teamScope) return;
    const id = String(event.currentTarget.dataset.id || "");
    const code = String(event.currentTarget.dataset.code || "");
    const category = String(event.currentTarget.dataset.category || "NORMAL").toUpperCase();
    if (id) wx.navigateTo({ url: `/pages/order-detail/index?type=verification&category=${encodeURIComponent(category)}&recordId=${encodeURIComponent(id)}&recordCode=${encodeURIComponent(code)}` });
  }
};
}
module.exports = { createRatingPage };
