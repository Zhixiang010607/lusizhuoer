const { readSaveResult } = require("../../services/save-result");
const { callFace } = require("../../services/api");
const { requireSession } = require("../../services/session");
function accessError(error) {
  return !error.submissionUncertain && !error.transportUncertain &&
    ["CUSTOMER_INACTIVE", "CUSTOMER_NOT_FOUND", "ARCHIVED", "FORBIDDEN", "UNAUTHENTICATED", "STAFF_PROFILE_MISSING"].includes(error.code);
}
Page({
  data: { loading: true, profileLoaded: false, busy: false, customerCode: "", customerName: "", hasProfilePhoto: false,
    accessBlocked: false, picking: false, captureReady: false, consent: false, pending: false, message: "", error: false },
  async onLoad(options = {}) {
    const session = requireSession(["hq", "store", "teacher"]);
    if (!session) return;
    this._owner = session.uid || session.authUid || session.id;
    this.setData({ customerCode: decodeURIComponent(options.customerCode || "") });
    this._storageKey = `customerFacePending:${this._owner}:${this.data.customerCode}`;
    this._requestId = wx.getStorageSync(this._storageKey) || "";
    this.setData({ pending: Boolean(this._requestId) });
    await this.load();
  },
  onShow() {
    this._pollAttempts = 0;
    if (this._requestId && !this._loading && !this.data.busy) return this.load();
  },
  onUnload() { this._unloaded = true; if (this._pollTimer) clearTimeout(this._pollTimer); },
  sameOwner() {
    const s = requireSession(["hq", "store", "teacher"]);
    return Boolean(s && (s.uid || s.authUid || s.id) === this._owner);
  },
  async load() {
    if (this._unloaded || this.data.busy || this.data.picking || this._loading || !this.sameOwner()) return;
    this._loading = true;
    this.setData({ loading: true, message: "", error: false });
    try {
      const clientRequestId = this._requestId || "";
      const current = () => !this._unloaded && this.sameOwner() && this._requestId === clientRequestId;
      const read = async () => {
        const profile = await callFace("getCustomerFaceProfile", { customerCode: this.data.customerCode, clientRequestId });
        if (profile?.customerCode !== this.data.customerCode || !profile.faceVersion) throw new Error("客户档案读取失败");
        if (current()) this.setData({ accessBlocked: false });
        return profile;
      };
      const result = clientRequestId ? await readSaveResult(read, current, r => r.requestCompleted === true, accessError) : await read();
      if (this._unloaded || !this.sameOwner()) return;
      if (!current()) return;
      if (!result) {
        this.setData({ message: "暂时无法完成，请稍后再试", error: false });
        this.scheduleRead();
        return;
      }
      if (clientRequestId) {
        if (this._pollTimer) clearTimeout(this._pollTimer);
        this._pollAttempts = 0;
        wx.removeStorageSync(this._storageKey); this._requestId = "";
        this.resetDraft();
        this.markProfileRefresh();
      }
      if (this.data.captureReady && this._faceVersion !== result.faceVersion) this.resetDraft();
      this._faceVersion = result.faceVersion;
      this.setData({ profileLoaded: true, customerName: result.customerName, hasProfilePhoto: result.hasProfilePhoto === true,
        pending: Boolean(this._requestId),
        message: result.requestCompleted ? "照片已保存" : "", error: false });
    } catch (error) {
      if (!this._unloaded && this.sameOwner()) {
        if (accessError(error)) this.blockAccess(error);
        else this.setData({ message: error.message || "客户照片档案读取失败", error: true });
      }
    }
    finally { this._loading = false; if (!this._unloaded) this.setData({ loading: false }); }
  },
  blockAccess(error) {
    if (this._pollTimer) clearTimeout(this._pollTimer);
    this._pollTimer = null;
    this._faceVersion = "";
    this.resetDraft();
    // Keep the unknown request ID so restoring access cannot submit the same operation twice.
    this.setData({ accessBlocked: true, profileLoaded: false, customerName: "", hasProfilePhoto: false,
      message: error.code === "CUSTOMER_INACTIVE" || error.code === "ARCHIVED" ? "非活跃状态，无法修改" : error.message || "当前无权修改客户照片", error: true });
  },
  scheduleRead() {
    if (this._pollTimer) clearTimeout(this._pollTimer);
    const delays = [3000, 8000, 15000, 30000];
    const delay = delays[this._pollAttempts || 0];
    if (!delay || this.data.accessBlocked || this._unloaded || !this._requestId || !this.sameOwner()) return;
    this._pollAttempts = (this._pollAttempts || 0) + 1;
    this._pollTimer = setTimeout(() => {
      this._pollTimer = null;
      if (!this._unloaded && this._requestId && this.sameOwner()) this.load();
    }, delay);
  },
  resetDraft() {
    this.selectComponent("#customerFaceCamera")?.reset();
    this.setData({ captureReady: false, consent: false });
  },
  choosing(event) { this.setData({ picking: event.detail.busy }); },
  captureChanged(event) {
    if (this.data.busy || this.data.pending || this.data.loading) return;
    this.setData({ captureReady: event.detail.ready === true, consent: false, message: "", error: false });
  },
  consentChanged(event) {
    if (this.data.captureReady && !this.data.busy && !this.data.picking && !this.data.loading && !this.data.pending) {
      this.setData({ consent: (event.detail.value || []).includes("consent") });
    }
  },
  markProfileRefresh() { const pages = getCurrentPages(); const previous = pages[pages.length - 2]; if (previous) previous._photoNeedsRefresh = true; },
  async save() {
    if (this._unloaded || this.data.accessBlocked || this.data.busy || this.data.loading || this.data.picking || !this.data.captureReady || !this._faceVersion || !this.sameOwner()) return;
    if (this._requestId || this.data.pending) return;
    if (!this.data.consent) return this.setData({ message: "请先取得客户明确授权", error: true });
    const camera = this.selectComponent("#customerFaceCamera"), capture = camera?.getCapture();
    if (!capture?.imageBase64) return this.setData({ message: "请先拍摄或选择这位客户的正脸照片", error: true });
    this.setData({ busy: true, message: "正在处理并保存照片…", error: false });
    try {
      this._pollAttempts = 0;
      const clientRequestId = `customer_face_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      wx.setStorageSync(this._storageKey, clientRequestId);
      this._requestId = clientRequestId;
      this.setData({ pending: true });
      const result = await callFace("saveCustomerFacePhoto", { customerCode: this.data.customerCode,
        clientRequestId, expectedFaceVersion: this._faceVersion, consent: true, imageBase64: capture.imageBase64 });
      if (this._unloaded || !this.sameOwner()) return;
      if (result?.completed === true && result.customerCode === this.data.customerCode) {
        wx.removeStorageSync(this._storageKey);
        this._requestId = "";
        this.markProfileRefresh();
        this.resetDraft();
        this.setData({ pending: false, busy: false, hasProfilePhoto: true, profileLoaded: false });
        await this.load();
        if (!this._unloaded && this.sameOwner()) this.setData({ message: this.data.profileLoaded ? "照片已保存" : "照片已保存，请返回客户主页查看", error: false });
        return;
      }
    } catch (error) {
      if (this._unloaded || !this.sameOwner()) return;
      if (error.code === "FACE_PROFILE_CHANGED" && !error.submissionUncertain && !error.transportUncertain) {
        wx.removeStorageSync(this._storageKey);
        this._requestId = "";
        this.resetDraft();
        this.markProfileRefresh();
        this.setData({ busy: false, pending: false, profileLoaded: false });
        await this.load();
        if (!this._unloaded && this.sameOwner() && this.data.profileLoaded) this.setData({ message: error.message || "保存未完成，请稍后再试", error: true });
        return;
      }
      const definite = error.code && !error.submissionUncertain && !error.transportUncertain &&
        !/UNCERTAIN|TIMEOUT|FUNCTION_INVOCATION_FAILED|BUSINESS_REQUEST_FAILED/.test(error.code);
      if (!this._requestId || definite) {
        if (this._requestId) wx.removeStorageSync(this._storageKey);
        this._requestId = "";
        if (accessError(error)) { this.blockAccess(error); return; }
        this.setData({ pending: false, message: definite ? (error.message || "照片保存失败") : "照片保存失败", error: true });
        return;
      }
    } finally {
      if (!this._unloaded) this.setData({ busy: false });
    }
    if (!this._unloaded && this.sameOwner()) {
      this.markProfileRefresh();
      await this.load();
    }
  },
  back() { if (!this.data.busy) wx.navigateBack(); }
});
