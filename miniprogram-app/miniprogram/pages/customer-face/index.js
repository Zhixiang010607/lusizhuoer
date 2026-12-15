const { readSaveResult } = require("../../services/save-result");
const { callFace } = require("../../services/api");
const { requireSession } = require("../../services/session");
// A definite rejection before enrollment leaves no write to reconcile.
const REJECTED_PHOTOS = new Set(["FACE_NOT_FOUND", "MULTIPLE_FACES", "FACE_TOO_SMALL", "FACE_QUALITY_LOW",
  "FACE_MASKED", "EYES_CLOSED", "FACE_POSE_INVALID", "LIVENESS_FAILED", "FACE_ENROLLMENT_INCOMPLETE",
  "CUSTOMER_INACTIVE", "CUSTOMER_NOT_FOUND", "CONSENT_REQUIRED"]);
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
  onShow() {
    if (this._requestId && !this._loading && !this.data.busy) return this.load();
  },
  onUnload() { this._unloaded = true; },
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
        return profile;
      };
      const result = clientRequestId ? await readSaveResult(read, current, r => r.requestCompleted === true) : await read();
      if (this._unloaded || !this.sameOwner()) return;
      if (!result) throw new Error("暂时无法获取保存结果，再次进入时会自动更新");
      if (clientRequestId) {
        wx.removeStorageSync(this._storageKey); this._requestId = "";
        this.resetDraft();
        this.markProfileRefresh();
      }
      if (this.data.captureReady && this._faceVersion !== result.faceVersion) this.resetDraft();
      this._faceVersion = result.faceVersion;
      this.setData({ profileLoaded: true, customerName: result.customerName, hasProfilePhoto: result.hasProfilePhoto === true,
        pending: Boolean(this._requestId),
        message: result.requestCompleted ? "照片已保存" : clientRequestId ? "暂未查到本次保存记录，已刷新档案" : "",
        error: Boolean(clientRequestId && !result.requestCompleted) });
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
    if (this.data.captureReady && !this.data.busy && !this.data.picking && !this.data.loading && !this.data.pending) {
      this.setData({ consent: (event.detail.value || []).includes("consent") });
    }
  },
  markProfileRefresh() { const pages = getCurrentPages(); const previous = pages[pages.length - 2]; if (previous) previous._photoNeedsRefresh = true; },
  async save() {
    if (this.data.busy || this.data.loading || this.data.picking || !this.data.captureReady || !this._faceVersion || !this.sameOwner()) return;
    if (this._requestId || this.data.pending) return;
    if (!this.data.consent) return this.setData({ message: "请先取得客户明确授权", error: true });
    const camera = this.selectComponent("#customerFaceCamera"), capture = camera?.getCapture();
    if (!capture?.imageBase64) return this.setData({ message: "请先拍摄或选择这位客户的正脸照片", error: true });
    this.setData({ busy: true, message: "正在处理并保存照片…", error: false });
    try {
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
        if (!this._unloaded && this.sameOwner() && this.data.profileLoaded) this.setData({ message: "保存失败，客户照片已变更，请重新选图", error: true });
        return;
      }
      if (!this._requestId || (!error.submissionUncertain && !error.transportUncertain && REJECTED_PHOTOS.has(error.code))) {
        if (this._requestId) wx.removeStorageSync(this._storageKey);
        this._requestId = "";
        if (["CUSTOMER_INACTIVE", "CUSTOMER_NOT_FOUND"].includes(error.code)) {
          this.resetDraft();
          this._faceVersion = "";
          this.setData({ profileLoaded: false });
        }
        this.setData({ pending: false, message: REJECTED_PHOTOS.has(error.code) ? error.message : "照片保存失败", error: true });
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
