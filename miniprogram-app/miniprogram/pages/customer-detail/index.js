const { callFace } = require("../../services/api");
const { requireSession } = require("../../services/session");
const query = require("../../services/query-tools");

const HISTORY_LIMIT = 10;
const MESSAGE_LIMIT = 20;
const CUSTOMER_TABS = [
  { key: "home", title: "客户主页" }, { key: "messages", title: "客户留言" },
  { key: "notes", title: "客户备注" }, { key: "carePlan", title: "调理方案" },
  { key: "operationSteps", title: "操作流程" }
];
function sectionState(section, profile) {
  const text = String(profile[section.key] ?? "");
  return { section: section.key, sectionTitle: section.title, notes: text, originalNotes: text,
    notesChanged: false, notesEditing: false, notesMessage: "", notesError: false, noteScrollTop: 0 };
}
const HISTORY_FIELDS = Object.freeze({
  RECHARGE: "recharges",
  REFUND: "refunds",
  VERIFICATION: "verifications",
  EXPERIENCE: "experiences",
  PRODUCT_PURCHASE: "productPurchases"
});

function clean(value) { return String(value ?? "").trim(); }
function freshHistoryState() {
  return Object.fromEntries(Object.keys(HISTORY_FIELDS).map(type => [type,
    { page: 1, total: 0, totalPages: 1, hasMore: false, loading: false, message: "", error: false }
  ]));
}
function historyMetadata(page = {}) {
  if (Number(page.pageSize) !== HISTORY_LIMIT) throw new Error("客户业务记录服务需要更新，请更新云函数后重试");
  return { page: Number(page.pageNumber || 1), total: Number(page.total || 0),
    totalPages: Math.max(1, Number(page.totalPages || 1)), hasMore: page.hasMore === true };
}
function messageRole(value) {
  return ({ hq: "总部", store: "门店", teacher: "老师" })[clean(value).toLowerCase()] || "账号";
}
function businessTeacher(row = {}) {
  const name = clean(row.teacherName);
  return name || "未指定";
}
function orderStatus(row = {}, type = "RECHARGE") {
  const status = clean(row.recordStatus).toUpperCase();
  if (!["RECHARGE", "REFUND"].includes(type)) {
    if (status === "VOIDED") return "历史已作废";
    const verificationType = clean(row.verificationType).toUpperCase();
    if (["NORMAL", "SUPPLEMENT", "EXPERIENCE"].includes(verificationType) && status === "APPROVED") return "已完成";
    return ({ PENDING: "待审核", APPROVED: "审核通过", REJECTED: "已驳回" })[status] || "未记录";
  }
  const voidStatus = clean(row.voidRequestStatus || "NONE").toUpperCase();
  if (status === "VOIDED" || voidStatus === "APPROVED") return "已作废";
  const base = ({ PENDING: "待审核", APPROVED: "审核通过", REJECTED: "已驳回" })[status] || "未记录";
  if (status === "APPROVED" && voidStatus === "PENDING") return `${base} · 作废待审核`;
  if (status === "APPROVED" && voidStatus === "REJECTED") return `${base} · 作废已驳回`;
  return base;
}
function mapHistoryRow(row = {}, type = "RECHARGE") {
  const rechargeHistory = ["RECHARGE", "REFUND"].includes(type);
  const productPurchase = type === "PRODUCT_PURCHASE";
  const storedOriginalType = clean(row.rechargeType || row.verificationType).toUpperCase();
  const recordStatus = clean(row.recordStatus).toUpperCase();
  const originalType = !rechargeHistory
    && storedOriginalType === "SUPPLEMENT"
    && recordStatus === "APPROVED"
    ? "NORMAL"
    : storedOriginalType;
  const units = Math.abs(Number(row.unitCount || (rechargeHistory || productPurchase ? 0 : 1)));
  const negative = rechargeHistory && ["REFUND", "VOID"].includes(originalType);
  return {
    ...row,
    id: clean(row.id),
    recordCode: clean(row.rechargeCode || row.verificationCode || row.purchaseCode || row.id) || "—",
    originalType,
    productName: clean(row.productName) || "—",
    ...(rechargeHistory ? { rechargeLabel: query.rechargeLabel(row) } : {}),
    teacherLabel: businessTeacher(row),
    unitLabel: productPurchase ? `${units} 件` : `${rechargeHistory ? (negative ? "−" : "+") : ""}${units} 次`,
    submittedAtLabel: query.displayDateTimeAny(
      row.submittedAt, row.submitted_at, row.applicationTime, row.application_time,
      row.originalSubmittedAt, row.original_submitted_at, row.createdAt, row.created_at
    ),
    statusLabel: orderStatus(row, type)
  };
}
function mapHistory(rows, type) {
  return (Array.isArray(rows) ? rows : []).map((row) => mapHistoryRow(row, type));
}
function mapProfile(value = {}) {
  return {
    ...value,
    customerCode: clean(value.customerCode),
    customerName: clean(value.customerName) || "—",
    birthDateLabel: query.displayDateAny(value.birthDate, value.birth_date),
    storeLabel: clean(value.storeName) || "—",
    latestRechargeLabel: query.displayDateAny(value.latestRechargeAt, value.latest_recharge_at),
    latestVerificationLabel: query.displayDateAny(value.latestVerificationAt, value.latest_verification_at),
    createdAtLabel: query.displayDateAny(value.createdAt, value.created_at),
    customerStatus: clean(value.customerStatus).toUpperCase(),
    totalRechargeCount: Number(value.totalRechargeCount || 0),
    totalRefundCount: Number(value.totalRefundCount || 0),
    totalVerificationCount: Number(value.totalVerificationCount || 0),
    totalExperienceCount: Number(value.totalExperienceCount || 0)
  };
}
function mapBalances(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    ...row,
    productName: clean(row.productName) || "—",
    productCode: clean(row.productCode),
    totalRechargeCount: Number(row.totalRechargeCount || 0),
    totalRefundCount: Number(row.totalRefundCount || 0),
    totalVerificationCount: Number(row.totalVerificationCount || 0),
    frozenCount: Number(row.frozenCount || 0),
    usableCount: Math.max(0, Number(row.remainingCount || 0) - Number(row.frozenCount || 0)),
    remainingCount: Number(row.remainingCount || 0)
  }));
}
function mapRetailProductSummary(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    productId: clean(row.productId), productName: clean(row.productName) || "—",
    purchasedCount: Number(row.purchasedCount || 0), giftedCount: Number(row.giftedCount || 0)
  }));
}
function retailSummaryView(rows) {
  const retailProductSummary = mapRetailProductSummary(rows);
  const visibleRows = Math.min(5, retailProductSummary.length);
  return {
    retailProductSummary,
    retailSummaryScrollable: retailProductSummary.length > 5,
    retailSummaryViewportHeight: 68 + visibleRows * 76
  };
}
function mapMessages(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    ...row,
    id: clean(row.id),
    authorLabel: clean(row.authorName) || "未命名账号",
    roleLabel: messageRole(row.authorRole),
    createdAtLabel: query.displayDateTimeAny(
      row.createdAt, row.created_at, row.messageTime, row.message_time, row.submittedAt, row.submitted_at
    ),
    content: String(row.content || "")
  }));
}

Page({
  data: {
    customerTabs: CUSTOMER_TABS, section: "home", sectionTitle: "客户主页", noteScrollTop: 0,
    session: {}, canManageStatus: false, canUpdatePhoto: false, canEditNotes: false, canSendMessages: false, lookupMode: false,
    customerCode: "", profile: null, balances: [], retailProductSummary: [],
    retailSummaryScrollable: false, retailSummaryViewportHeight: 68,
    recharges: [], refunds: [], verifications: [], experiences: [], productPurchases: [],
    previousOrder: null, historyType: "RECHARGE", visibleHistory: [], historyPage: 1, historyTotal: 0, historyTotalPages: 1, historyPageInput: "1", historyHasMore: false, historyScrollLeft: 0,
    historyLoading: false, historyMessage: "", historyError: false,
    messages: [], messageTotal: 0, messageHasMore: false,
    messagesLoading: false, messageSubmitting: false, messageText: "", messageLength: 0,
    messageMessage: "", messageError: false,
    notes: "", originalNotes: "", notesEditing: false, notesChanged: false,
    savingNotes: false, notesMessage: "", notesError: false,
    canCorrectInfo: false, correction: null, correctionError: "", savingInfo: false,
    transfer: null, transferOpen: false, transferTarget: null, transferring: false, transferError: "",
    statusUpdating: false, statusMessage: "", statusError: false,
    photoUrl: "", photoLoading: false, photoMessage: "", photoError: false,
    loading: false, message: "", error: false
  },

  onLoad(options = {}) {
    const session = requireSession(["hq", "store", "teacher", "distributor"]);
    if (!session) return;
    this._teacherLookup = null;
    if (options.teacherLookup) {
      try { this._teacherLookup = JSON.parse(decodeURIComponent(options.teacherLookup)); }
      catch (_) { this.setData({ message: "客户查询参数无效，请重新查询", error: true }); return; }
    }
    this._historyState = freshHistoryState();
    this._messageCursor = null;
    this._profileEpoch = 0;
    this._photoEpoch = 0;
    this._messageEpoch = 0;
    this.setData({
      session,
      canManageStatus: session.role === "hq" || session.role === "store",
      canEditNotes: false, canSendMessages: false, lookupMode: Boolean(this._teacherLookup),
      customerCode: decodeURIComponent(options.customerCode || "")
    });
    void this.load();
  },
  onShow() { if (this._photoNeedsRefresh || (this._orderNeedsRefresh && !this.data.correction && !this.data.notesChanged && !this.data.savingInfo && !this.data.savingNotes && !this.data.messageSubmitting)) { this._photoNeedsRefresh = false; this._orderNeedsRefresh = false; return this.load(); } },
  allowEdit() {
    if (this.data.profile?.customerStatus === "ACTIVE") return true;
    wx.showToast({ title: "非活跃状态，无法修改", icon: "none" });
    return false;
  },
  updatePhoto() {
    if (!this.data.canUpdatePhoto || !this.allowEdit() || this.data.correction) return;
    wx.navigateTo({ url: `/pages/customer-face/index?customerCode=${encodeURIComponent(this.data.customerCode)}` });
  },
  editInfo() {
    const { profile, canCorrectInfo, statusUpdating, transferring, correction } = this.data;
    if (!canCorrectInfo || !this.allowEdit() || statusUpdating || transferring || correction) return;
    const birthDate = profile.birthDateLabel === "—" ? "" : profile.birthDateLabel;
    this.setData({
      correction: { name: profile.customerName, birthDate, today: query.businessToday() },
      correctionError: "", transferOpen: false, transferTarget: null
    });
  },
  changeInfo(event) {
    if (!this.data.correction || this.data.savingInfo) return;
    const field = event.currentTarget.dataset.field;
    if (field !== "name" && field !== "birthDate") return;
    this.setData({ correction: { ...this.data.correction, [field]: event.detail.value }, correctionError: "" });
  },
  cancelInfo() {
    if (!this.data.savingInfo) this.setData({ correction: null, correctionError: "" });
  },
  async saveInfo() {
    const { profile, correction, canCorrectInfo, savingInfo } = this.data;
    if (!correction || !canCorrectInfo || savingInfo || !this.allowEdit()) return;
    const customerName = correction.name.trim();
    const birthDate = correction.birthDate;
    if (!customerName || !birthDate || birthDate > query.businessToday()) {
      this.setData({ correctionError: "请填写客户姓名和有效生日" });
      return;
    }
    if (profile.customerName === customerName && profile.birthDateLabel === birthDate) return this.cancelInfo();
    const epoch = this._profileEpoch;
    this.setData({ savingInfo: true, correctionError: "" });
    try {
      const result = await callFace("correctCustomerInfo", {
        customerCode: profile.customerCode, expectedStoreId: profile.storeId,
        expectedName: profile.customerName, expectedBirthDate: profile.birthDateLabel === "—" ? "" : profile.birthDateLabel,
        customerName, birthDate
      });
      if (epoch !== this._profileEpoch) return;
      if (result.customerCode !== profile.customerCode || result.customerName !== customerName || result.birthDate !== birthDate) {
        throw new Error("保存结果未确认，请刷新后核对");
      }
      if (this._teacherLookup) this._teacherLookup.customerName = customerName;
      this.setData({ profile: { ...profile, customerName, birthDate, birthDateLabel: birthDate }, correction: null });
      wx.showToast({ title: "信息已修正" });
    } catch (error) {
      if (epoch === this._profileEpoch) this.setData({ correctionError: error.message || "保存失败，请刷新后核对" });
    } finally {
      if (epoch === this._profileEpoch) this.setData({ savingInfo: false });
    }
  },
  readPayload(payload) { return this._teacherLookup ? { ...payload, teacherLookup: this._teacherLookup } : payload; },
  lookupSuffix() { return this._teacherLookup ? `&teacherLookup=${encodeURIComponent(JSON.stringify(this._teacherLookup))}` : ""; },
  onUnload() {
    this._profileEpoch = Number(this._profileEpoch || 0) + 1;
    this._photoEpoch = Number(this._photoEpoch || 0) + 1;
    this._messageEpoch = Number(this._messageEpoch || 0) + 1;
  },
  rememberNoteScroll(event) { this._lastScroll = event.detail.scrollTop; },
  async selectSection(event) {
    const next = CUSTOMER_TABS.find(tab => tab.key === event.currentTarget.dataset.key);
    if (this.data.correction || !next || !this.data.profile || next.key === this.data.section || this.data.savingNotes) return;
    if (this.data.notesChanged && !await this.discardDraft()) return;
    if (this.data.savingNotes || !this.data.profile) return;
    if (this._lastScroll) this.setData({ noteScrollTop: this._lastScroll });
    this._lastScroll = 0;
    this.setData(sectionState(next, this.data.profile));
  },
  discardDraft() {
    return new Promise(resolve => wx.showModal({
      title: "放弃修改？", content: this.data.sectionTitle + "尚未保存。", confirmText: "放弃修改",
      cancelText: "继续编辑", success: r => resolve(r.confirm), fail: () => resolve(false)
    }));
  },
  async onPullDownRefresh() {
    try {
      if (this.data.savingInfo || this.data.savingNotes || this.data.messageSubmitting || this.data.transferring) return;
      if ((this.data.correction || this.data.notesChanged) && !await this.discardDraft()) return;
      await this.load();
    } finally { wx.stopPullDownRefresh(); }
  },

  async load() {
    if (!this.data.customerCode) {
      this.setData({ message: "缺少客户编号", error: true });
      return;
    }
    const epoch = Number(this._profileEpoch || 0) + 1;
    this._profileEpoch = epoch;
    this._historyState = freshHistoryState();
    this.setData({
      transfer: null, transferOpen: false, transferTarget: null, transferError: "",
      canCorrectInfo: false, correction: null, correctionError: "", savingInfo: false,
      loading: true, message: "", error: false, canUpdatePhoto: false, canEditNotes: false, canSendMessages: false,
      profile: null, balances: [], retailProductSummary: [], retailSummaryScrollable: false, retailSummaryViewportHeight: 68,
      recharges: [], refunds: [], verifications: [], experiences: [], productPurchases: [],
      previousOrder: null, visibleHistory: [], historyPage: 1, historyTotal: 0, historyTotalPages: 1, historyPageInput: "1", historyHasMore: false, historyLoading: false, historyScrollLeft: 0,
      historyMessage: "", historyError: false,
      notesEditing: false, notesChanged: false, notesMessage: "", notesError: false,
      statusMessage: "", statusError: false
    });
    try {
      const result = await callFace("getCustomerProfile", this.readPayload({
        customerCode: this.data.customerCode,
        historyPage: 1, historyPageSize: HISTORY_LIMIT
      }));
      if (epoch !== this._profileEpoch) return;
      const profile = mapProfile(result.customer || {});
      if (!profile.customerCode || profile.customerCode !== this.data.customerCode) {
        throw new Error("服务端返回的客户档案与当前客户不一致");
      }
      const nextHistory = freshHistoryState();
      for (const [type, field] of Object.entries(HISTORY_FIELDS)) {
        const page = result.history?.[field] || {};
        Object.assign(nextHistory[type], historyMetadata(page));
      }
      this._historyState = nextHistory;
      const section = CUSTOMER_TABS.find(tab => tab.key === this.data.section) || CUSTOMER_TABS[0];
      this.setData({
        profile,
        canCorrectInfo: result.permissions?.canCorrectInfo === true,
        canUpdatePhoto: result.permissions?.canUpdatePhoto === true,
        canEditNotes: result.permissions?.canEditNotes === true,
        canSendMessages: result.permissions?.canSendMessages === true,
        balances: mapBalances(result.balances),
        ...retailSummaryView(result.retailProductSummary),
        recharges: mapHistory(result.recharges, "RECHARGE"),
        refunds: mapHistory(result.refunds, "REFUND"),
        verifications: mapHistory(result.verifications, "VERIFICATION"),
        experiences: mapHistory(result.experiences, "EXPERIENCE"),
        productPurchases: mapHistory(result.productPurchases, "PRODUCT_PURCHASE"),
        ...sectionState(section, profile)
      });
      if (profile.hasProfilePhoto === false) {
        this._photoEpoch = Number(this._photoEpoch || 0) + 1;
        this.setData({ photoUrl: "", photoLoading: false, photoMessage: "", photoError: false });
      } else { void this.loadPhoto(); }
      this.syncHistory();
      void this.loadTransfer(epoch);
      void this.loadMessages({ reset: true });
    } catch (error) {
      if (epoch === this._profileEpoch) {
        this.setData({ message: error.message || "客户主页读取失败", error: true });
      }
    } finally {
      if (epoch === this._profileEpoch) this.setData({ loading: false });
    }
  },

  async loadPhoto() {
    if (!this.data.customerCode) return;
    const epoch = Number(this._photoEpoch || 0) + 1;
    this._photoEpoch = epoch;
    this.setData({ photoLoading: true, photoUrl: "", photoMessage: "正在读取客户照片…", photoError: false });
    try {
      const result = await callFace("getCustomerPhotoUrl", this.readPayload({ customerCode: this.data.customerCode }));
      if (epoch !== this._photoEpoch) return;
      if (!/^https:\/\//i.test(String(result.photoUrl || ""))) throw new Error("服务端未返回有效的照片临时地址");
      this.setData({ photoUrl: result.photoUrl, photoMessage: "", photoError: false });
    } catch (error) {
      if (epoch === this._photoEpoch) {
        this.setData({ photoUrl: "", photoMessage: error.message || "客户照片暂时无法显示", photoError: true });
      }
    } finally {
      if (epoch === this._photoEpoch) this.setData({ photoLoading: false });
    }
  },
  photoFailed() {
    this.setData({
      photoUrl: "",
      photoMessage: "客户照片暂时无法显示，请稍后重新进入客户主页。",
      photoError: true
    });
  },
  previewPhoto() {
    if (this.data.photoUrl) wx.previewImage({ current: this.data.photoUrl, urls: [this.data.photoUrl] });
  },

  startEditNotes() {
    if (!this.data.canEditNotes || !this.allowEdit() || this.data.savingNotes || !["notes", "carePlan", "operationSteps"].includes(this.data.section)) return;
    this.setData({
      notes: this.data.originalNotes, notesEditing: true, notesChanged: false,
      notesMessage: "", notesError: false
    });
  },
  inputNotes(event) {
    const notes = String(event.detail.value || "");
    this.setData({ notes, notesChanged: notes !== this.data.originalNotes, notesMessage: "", notesError: false });
  },
  cancelEditNotes() {
    if (this.data.savingNotes) return;
    this.setData({
      notes: this.data.originalNotes, notesEditing: false, notesChanged: false,
      notesMessage: "", notesError: false
    });
  },
  async saveNotes() {
    if (!this.data.canEditNotes || !this.allowEdit() || !this.data.notesEditing || this.data.savingNotes) return;
    const notes = String(this.data.notes || "").replace(/\r\n?/g, "\n").trim();
    const { section, sectionTitle, customerCode, originalNotes } = this.data;
    if (!["notes", "carePlan", "operationSteps"].includes(section)) return;
    if (notes.length > 5000) {
      this.setData({ notesMessage: sectionTitle + "不能超过 5000 个字符", notesError: true });
      return;
    }
    this.setData({ savingNotes: true, notesMessage: "正在保存…", notesError: false });
    try {
      const result = section === "notes"
        ? await callFace("updateCustomerNotes", { customerCode, expectedNotes: originalNotes, notes })
        : await callFace("updateCustomerDocument", { customerCode, field: section, expected: originalNotes, value: notes });
      const saved = section === "notes" ? result.customer?.notes : result.value;
      if (saved !== notes || (section !== "notes" && (result.field !== section || result.customerCode !== customerCode))) {
        throw new Error("未收到保存结果，请刷新核对");
      }
      this.setData({
        profile: { ...this.data.profile, [section]: saved },
        notes: saved, originalNotes: saved, notesEditing: false, notesChanged: false,
        notesMessage: sectionTitle + "已保存", notesError: false
      });
    } catch (error) {
      this.setData({ notesMessage: error.message || sectionTitle + "保存失败", notesError: true });
    } finally { this.setData({ savingNotes: false }); }
  },

  changeHistory(event) {
    const type = clean(event.currentTarget.dataset.type).toUpperCase();
    if (!HISTORY_FIELDS[type]) return;
    this.setData({ historyType: type, historyScrollLeft: 0 });
    this.syncHistory();
  },
  rememberHistoryScroll(event) {
    const scrollLeft = Number(event.detail && event.detail.scrollLeft);
    if (Number.isFinite(scrollLeft) && scrollLeft >= 0) this.data.historyScrollLeft = scrollLeft;
  },
  syncHistory() {
    const type = this.data.historyType;
    const field = HISTORY_FIELDS[type] || HISTORY_FIELDS.RECHARGE;
    const state = this._historyState?.[type] || freshHistoryState()[type];
    this.setData({
      visibleHistory: this.data[field] || [],
      historyPage: Number(state.page || 1),
      historyTotal: Number(state.total || 0),
      historyTotalPages: Math.max(1, Number(state.totalPages || 1)),
      historyPageInput: String(state.page || 1),
      historyHasMore: state.hasMore === true,
      historyLoading: state.loading === true,
      historyMessage: state.message || "",
      historyError: state.error === true
    });
  },
  async loadHistoryPage(targetPage) {
    const type = this.data.historyType;
    const field = HISTORY_FIELDS[type];
    const state = this._historyState?.[type];
    const nextPage = Number(targetPage);
    if (!field || !state || state.loading || !Number.isInteger(nextPage) || nextPage === state.page) return;
    if (nextPage < 1 || nextPage > state.totalPages) return;
    const profileEpoch = this._profileEpoch;
    state.loading = true;
    state.message = `正在读取第 ${nextPage} 页…`;
    state.error = false;
    this.syncHistory();
    try {
      const payload = {
        customerCode: this.data.customerCode, historyType: type,
        historyPage: nextPage, historyPageSize: HISTORY_LIMIT
      };
      const result = await callFace("getCustomerProfile", this.readPayload(payload));
      if (profileEpoch !== this._profileEpoch) return;
      const incoming = mapHistory(result[field], type);
      const page = result.history?.[field] || {};
      Object.assign(state, historyMetadata(page));
      state.message = "";
      state.error = false;
      this.setData({ [field]: incoming, historyScrollLeft: 0 });
    } catch (error) {
      state.message = error.message || "业务记录翻页失败，请重试";
      state.error = true;
    } finally {
      state.loading = false;
      this.syncHistory();
    }
  },
  previousHistoryPage() { void this.loadHistoryPage(Number(this.data.historyPage || 1) - 1); },
  nextHistoryPage() { void this.loadHistoryPage(Number(this.data.historyPage || 1) + 1); },
  inputHistoryPage(event) { this.setData({ historyPageInput: String(event.detail.value || "") }); },
  jumpHistoryPage() {
    const value = clean(this.data.historyPageInput);
    const page = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(page) || page < 1 || page > this.data.historyTotalPages) {
      this.setData({ historyMessage: `请输入 1 至 ${this.data.historyTotalPages} 的页码`, historyError: true });
      return;
    }
    void this.loadHistoryPage(page);
  },
  closePreviousOrder() { this.setData({ previousOrder: null }); },
  openOrder(event) {
    const id = clean(event.currentTarget.dataset.id);
    if (!id) return;
    const code = clean(event.currentTarget.dataset.code);
    const item = this.data.visibleHistory.find(row => row.id === id && row.recordCode === code);
    if (this.data.session.role === "store" && item?.orderStoreId && item.orderStoreId !== String(this.data.session.storeId)) {
      if (item.rechargeLabel) {
        this.setData({ previousOrder: {
          recordCode: item.recordCode, statusLabel: item.statusLabel, rechargeLabel: item.rechargeLabel,
          origin: item.orderStoreName + " · 门店编号 " + (item.orderStoreCode || "—"),
          unitLabel: item.unitLabel, submittedAtLabel: item.submittedAtLabel
        } });
        return;
      }
      wx.showModal({
        title: "转店前的工单", showCancel: false,
        content: [item.recordCode, item.orderStoreName, "门店编号 " + (item.orderStoreCode || "—"),
          item.productName + " · " + item.unitLabel, item.statusLabel, item.submittedAtLabel].join("\n")
      });
      return;
    }
    const historyType = clean(this.data.historyType || "RECHARGE").toUpperCase();
    if (historyType === "PRODUCT_PURCHASE") {
      if (!["hq", "distributor"].includes(this.data.session.role) && !this._teacherLookup) return;
      this._orderNeedsRefresh = true;
      wx.navigateTo({ url: `/pages/product-purchase-detail/index?recordId=${encodeURIComponent(id)}&recordCode=${encodeURIComponent(code)}${this.lookupSuffix()}` });
      return;
    }
    const originalType = clean(event.currentTarget.dataset.originalType).toUpperCase();
    const category = ["RECHARGE", "REFUND"].includes(historyType)
      ? (originalType === "REFUND" ? "REFUND" : originalType === "VOID" ? "VOID" : "RECHARGE")
      : (originalType === "EXPERIENCE" ? "EXPERIENCE" : originalType === "SUPPLEMENT" ? "SUPPLEMENT" : "VERIFICATION");
    const baseType = ["RECHARGE", "REFUND", "VOID"].includes(category) ? "recharge" : "verification";
    this._orderNeedsRefresh = true;
    wx.navigateTo({
      url: `/pages/order-detail/index?type=${baseType}&category=${category}&recordId=${encodeURIComponent(id)}&recordCode=${encodeURIComponent(code)}${this.lookupSuffix()}`
    });
  },

  async loadMessages({ reset = false } = {}) {
    if (!this.data.customerCode || (this.data.messagesLoading && !reset)) return;
    if (!reset && (!this.data.messageHasMore || !this._messageCursor)) return;
    const epoch = Number(this._messageEpoch || 0) + 1;
    this._messageEpoch = epoch;
    const cursor = reset ? null : this._messageCursor;
    if (reset) this._messageCursor = null;
    this.setData({
      messagesLoading: true,
      messages: reset ? [] : this.data.messages,
      messageTotal: reset ? 0 : this.data.messageTotal,
      messageHasMore: reset ? false : this.data.messageHasMore,
      messageMessage: reset ? "正在读取留言…" : "正在读取更早留言…",
      messageError: false
    });
    try {
      const payload = { customerCode: this.data.customerCode, messageLimit: MESSAGE_LIMIT };
      if (cursor) {
        payload.cursorCreatedAt = cursor.createdAt;
        payload.cursorMessageId = cursor.id;
      }
      const result = await callFace("listCustomerMessages", this.readPayload(payload));
      if (epoch !== this._messageEpoch) return;
      const incoming = mapMessages(result.messages);
      const currentMessages = reset ? [] : this.data.messages;
      const known = new Set(currentMessages.map((item) => item.id));
      const messages = [...currentMessages, ...incoming.filter((item) => !known.has(item.id))];
      this._messageCursor = result.page?.nextCursor || null;
      this.setData({
        messages,
        messageTotal: Number(result.totalCount || 0),
        messageHasMore: result.page?.hasMore === true,
        messageMessage: "", messageError: false
      });
    } catch (error) {
      if (epoch === this._messageEpoch) {
        this.setData({ messageMessage: error.message || "客户留言读取失败，请重试", messageError: true });
      }
    } finally {
      if (epoch === this._messageEpoch) this.setData({ messagesLoading: false });
    }
  },
  loadMoreMessages() { void this.loadMessages(); },
  retryMessages() { void this.loadMessages({ reset: true }); },
  inputMessage(event) {
    const parts = Array.from(String(event.detail.value || ""));
    const messageText = parts.slice(0, 100).join("");
    this.setData({
      messageText, messageLength: Array.from(messageText).length,
      messageMessage: "", messageError: false
    });
    return messageText;
  },
  async submitMessage() {
    if (!this.data.canSendMessages || !this.allowEdit() || this.data.messageSubmitting) return;
    const content = String(this.data.messageText || "").replace(/\r\n?/g, "\n").trim();
    const length = Array.from(content).length;
    if (!length || length > 100) {
      this.setData({
        messageMessage: length ? "单条留言不能超过 100 字" : "请输入留言内容",
        messageError: true
      });
      return;
    }
    this.setData({ messageSubmitting: true, messageMessage: "正在提交留言…", messageError: false });
    try {
      const result = await callFace("addCustomerMessage", { customerCode: this.data.customerCode, content });
      const saved = mapMessages(result.message ? [result.message] : []);
      const known = new Set(this.data.messages.map((item) => item.id));
      const messages = saved.length && !known.has(saved[0].id)
        ? [saved[0], ...this.data.messages]
        : this.data.messages;
      this.setData({
        messages,
        messageTotal: Number(result.totalCount || messages.length),
        messageText: "", messageLength: 0,
        messageMessage: "留言已保存", messageError: false
      });
    } catch (error) {
      this.setData({ messageMessage: error.message || "客户留言提交失败，请重试", messageError: true });
    } finally { this.setData({ messageSubmitting: false }); }
  },

  async loadTransfer(epoch) {
    try {
      const transfer = await callFace("getCustomerTransferContext", this.readPayload({ customerCode: this.data.customerCode }));
      if (epoch !== this._profileEpoch || !this.data.profile) return;
      if (String(transfer.fromStoreId) !== String(this.data.profile.storeId)) {
        this.setData({ transferError: "客户所属门店已变化，请下拉刷新" });
        return;
      }
      this.setData({ transfer, transferError: "" });
    } catch (_) {
      if (epoch === this._profileEpoch) this.setData({ transferError: "门店变更信息暂不可用，请下拉刷新" });
    }
  },
  toggleTransfer() {
    if (this.data.correction || (!this.data.transfer?.brandId && !this.data.transfer?.history?.length) || this.data.transferring || this.data.statusUpdating) return;
    this.setData({ transferOpen: !this.data.transferOpen, transferTarget: null, transferError: "" });
  },
  selectTransferStore(event) {
    if (this.data.transferring || !this.data.transferOpen) return;
    const target = this.data.transfer.stores[Number(event.detail.value) - 1];
    this.setData({ transferTarget: target || null, transferError: "" });
  },
  confirmTransfer() {
    const { transfer, transferTarget: target, profile, transferring, transferOpen } = this.data;
    if (!transferOpen || profile?.customerStatus !== "ACTIVE" || !transfer?.brandId || !target || transferring || this.data.statusUpdating) return;
    const payload = { customerCode: profile.customerCode, fromStoreId: transfer.fromStoreId,
      toStoreId: target.id, brandId: transfer.brandId, revision: transfer.revision,
      requestId: "move_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 12) };
    this.setData({ transferring: true, transferError: "" });
    wx.showModal({
      title: "确认变更门店",
      content: `将${profile.customerName}从「${profile.storeLabel}」转至「${target.name}」？剩余次数随客户转入，已提交的工单仍归原门店。`,
      confirmText: "确认变更",
      fail: () => this.setData({ transferring: false }),
      success: async result => {
        if (!result.confirm) return this.setData({ transferring: false });
        try {
          const saved = await callFace("transferCustomerStore", payload);
          if (saved.completed !== true) throw new Error("请下拉刷新，核对所属门店");
          this._profileEpoch++;
          this._photoEpoch++;
          this._messageEpoch++;
          this.setData({ profile: null, transfer: null, transferOpen: false, photoUrl: "", messages: [] });
          wx.showToast({ title: "门店已变更", icon: "success" });
          if (this.data.session.role === "store") wx.reLaunch({ url: "/pages/home/index" });
          else await this.load();
        } catch (error) {
          this.setData({ transferError: error.submissionUncertain ? "结果待核对，请下拉刷新查看所属门店" : error.message || "变更失败，请刷新后重试" });
        } finally { this.setData({ transferring: false }); }
      }
    });
  },
  toggleCustomerStatus() {
    if (this.data.correction || !this.data.canManageStatus || !this.data.profile || this.data.statusUpdating || this.data.transferring) return;
    const currentStatus = this.data.profile.customerStatus;
    const restoring = currentStatus === "ARCHIVED";
    const targetStatus = restoring ? "ACTIVE" : "ARCHIVED";
    const customerName = this.data.profile.customerName;
    wx.showModal({
      title: restoring ? "恢复为活跃" : "封存客户",
      content: restoring
        ? `确认将客户 ${customerName} 恢复为活跃？`
        : `确认封存客户 ${customerName}？历史记录会继续保留。`,
      confirmText: restoring ? "确认恢复" : "确认封存",
      confirmColor: restoring ? "#607c6a" : "#99574b",
      success: async (modal) => {
        if (!modal.confirm) return;
        this.setData({
          statusUpdating: true,
          statusMessage: `正在${restoring ? "恢复" : "封存"}客户…`,
          statusError: false
        });
        try {
          const result = await callFace("updateCustomerStatus", {
            customerCode: this.data.customerCode,
            expectedStatus: currentStatus,
            targetStatus
          });
          const savedStatus = clean(result.customer?.customerStatus).toUpperCase();
          if (savedStatus !== targetStatus) throw new Error("客户状态更新后回读不一致，请刷新重试");
          this.setData({
            transfer: null, transferOpen: false, transferTarget: null,
            profile: { ...this.data.profile, customerStatus: savedStatus },
            statusMessage: restoring ? "客户已恢复为活跃" : "客户已封存",
            statusError: false
          });
          void this.loadTransfer(this._profileEpoch);
        } catch (error) {
          this.setData({ statusMessage: error.message || "客户状态更新失败", statusError: true });
        } finally { this.setData({ statusUpdating: false }); }
      }
    });
  }
});
