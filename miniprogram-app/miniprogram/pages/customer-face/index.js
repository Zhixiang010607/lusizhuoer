const { callFace } = require("../../services/api");
const { requireSession } = require("../../services/session");
// A definite rejection before enrollment leaves no write to reconcile.
const REJECTED_PHOTOS = new Set(["FACE_NOT_FOUND", "MULTIPLE_FACES", "FACE_TOO_SMALL", "FACE_QUALITY_LOW",
  "FACE_MASKED", "EYES_CLOSED", "FACE_POSE_INVALID", "LIVENESS_FAILED"]);
Page({
  data: { loading: true, profileLoaded: false, busy: false, customerCode: "", customerName: "", hasProfilePhoto: false,
    picking: false, captureReady: false, consent: false, pending: false, message: "", error: false },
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
  onUnload() { this._unloaded = true; },
  sameOwner() {
    const s = requireSession(["hq", "store", "teacher"]);
    return Boolean(s && (s.uid || s.authUid || s.id) === this._owner);
  },
  async load() {
    if (this.data.busy || this.data.picking || this._loading || !this.sameOwner()) return;
    this._loading = true;
    this.setData({ loading: true, message: "", error: false });
    try {
      const result = await callFace("getCustomerFaceProfile", { customerCode: this.data.customerCode, clientRequestId: this._requestId || "" });
      if (this._unloaded || !this.sameOwner()) return;
      if (result.customerCode !== this.data.customerCode || !result.faceVersion) throw new Error("客户档案读取不完整，请重新读取");
      if (result.requestCompleted) {
        wx.removeStorageSync(this._storageKey); this._requestId = "";
        this.resetDraft();
        this.markProfileRefresh();
      }
      if (this.data.captureReady && this._faceVersion !== result.faceVersion) this.resetDraft();
      this._faceVersion = result.faceVersion;
      this.setData({ profileLoaded: true, customerName: result.customerName, hasProfilePhoto: result.hasProfilePhoto === true,
        pending: Boolean(this._requestId),
        message: result.requestCompleted ? "照片已保存，可返回客户主页" : this._requestId ? "上次保存尚未确认，请重新核对" : "" });
    } catch (error) { if (!this._unloaded) this.setData({ message: error.message || "客户照片档案读取失败", error: true }); }
    finally { this._loading = false; if (!this._unloaded) this.setData({ loading: false }); }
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
    if (this.data.captureReady && !this.data.busy && !this.data.picking && !this.data.loading) {
      this.setData({ consent: (event.detail.value || []).includes("consent") });
    }
  },
  markProfileRefresh() { const pages = getCurrentPages(); const previous = pages[pages.length - 2]; if (previous) previous._photoNeedsRefresh = true; },
  async save() {
    if (this.data.busy || this.data.loading || this.data.picking || !this.data.captureReady || !this._faceVersion || !this.sameOwner()) return;
    const retry = Boolean(this._requestId);
    if (retry && !this._expectedVersion) return;
    if (!this.data.consent) return this.setData({ message: "请先取得客户明确授权", error: true });
    const camera = this.selectComponent("#customerFaceCamera"), capture = camera?.getCapture();
    if (!capture?.imageBase64) return this.setData({ message: "请先拍摄或选择这位客户的正脸照片", error: true });
    this.setData({ busy: true, message: "正在处理并保存照片…", error: false });
    try {
      if (!this._requestId) {
        this._requestId = `customer_face_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
        this._expectedVersion = this._faceVersion;
        wx.setStorageSync(this._storageKey, this._requestId);
      }
      this.setData({ pending: true });
      const result = await callFace("saveCustomerFacePhoto", { customerCode: this.data.customerCode,
        clientRequestId: this._requestId, expectedFaceVersion: this._expectedVersion,
        consent: true, imageBase64: capture.imageBase64 });
      if (result.completed !== true || result.customerCode !== this.data.customerCode) throw new Error("照片保存结果需要核对");
      wx.removeStorageSync(this._storageKey); this._requestId = "";
      this.markProfileRefresh();
      if (this._unloaded || !this.sameOwner()) return;
      this.resetDraft();
      this.setData({ pending: false });
      this.setData({ busy: false }); await this.load();
      if (!this.data.error) this.setData({ message: "照片已保存，可返回客户主页", error: false });
    } catch (error) {
      if (!retry && !error.submissionUncertain && !error.transportUncertain && REJECTED_PHOTOS.has(error.code)) {
        wx.removeStorageSync(this._storageKey);
        this._requestId = "";
      }
      if (this._unloaded || !this.sameOwner()) return;
      const message = error.submissionUncertain ? "保存结果尚未确认，请先重新核对" : error.message || "照片保存失败，请重新核对";
      this.setData({ pending: Boolean(this._requestId), message, error: true });
    } finally { if (!this._unloaded) this.setData({ busy: false }); }
  },
  async restart() {
    if (this.data.busy || this.data.loading || !this.data.pending) return;
    await this.load(); if (!this.data.pending || this.data.error || !this.sameOwner()) return;
    const confirm = await new Promise(resolve => wx.showModal({ title: "重新选择照片", content: "已保存照片会继续保留，新的照片保存成功后才会替换。", success: r => resolve(r.confirm), fail: () => resolve(false) }));
    if (!confirm || !this.sameOwner()) return;
    wx.removeStorageSync(this._storageKey); this._requestId = "";
    this.resetDraft();
    this.setData({ pending: false, message: "", error: false });
  },
  back() { if (!this.data.busy) wx.navigateBack(); }
});
