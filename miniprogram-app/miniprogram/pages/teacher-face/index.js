const { callTeacherCreate } = require("../../services/api");
const { requireSession, waitForStartupSession } = require("../../services/session");
const { displayDateTimeAny } = require("../../services/query-tools");
function pendingKey(session) { return `teacherOwnFacePending:${session.uid || session.authUid || session.id}`; }
Page({
  data: { loading: true, saving: false, picking: false, enrolled: false, photoUrl: "", updatedAt: "", editing: false,
    captureReady: false, consent: false, pending: false, message: "", error: false },
  async onLoad() {
    await waitForStartupSession();
    const session = requireSession(["teacher"]);
    if (!session) return;
    this._session = session;
    this._key = pendingKey(session);
    this._requestId = wx.getStorageSync(this._key) || "";
    this.setData({ pending: Boolean(this._requestId) });
    await this.load();
  },
  sameOwner() {
    const session = requireSession(["teacher"]);
    if (session && session.uid === this._session?.uid) return true;
    this.setData({ photoUrl: "", editing: false, enrolled: false });
    return false;
  },
  onHide() { this._hidden = true; this._epoch = (this._epoch || 0) + 1; this.setData({ photoUrl: "" }); },
  onShow() {
    this._hidden = false;
    // Returning from the native picker must not destroy the editor or its draft.
    if (this._key && !this.data.saving && this.sameOwner() && (!this.data.editing || this.data.pending)) this.load();
  },
  onUnload() { this._unloaded = true; this._epoch = (this._epoch || 0) + 1; },
  async load() {
    if (this.data.picking || !this.sameOwner()) return;
    const epoch = this._epoch = (this._epoch || 0) + 1;
    this.setData({ loading: true, photoUrl: "", message: "", error: false });
    try {
      const result = await callTeacherCreate({ action: "getTeacherFaceProfile", clientRequestId: this._requestId || "" });
      if (this._unloaded || this._hidden || epoch !== this._epoch || !this.sameOwner()) return;
      if (result.requestCompleted) { wx.removeStorageSync(this._key); this._requestId = ""; }
      this.setData({ enrolled: result.enrolled, photoUrl: result.photoUrl || "", updatedAt: displayDateTimeAny(result.updatedAt, ""),
        pending: Boolean(this._requestId), editing: !result.enrolled && !this._requestId,
        message: this._requestId ? "本次录入尚未确认，请重新核对；已保存的档案保持可用。" : "" });
    } catch (error) { if (!this._unloaded && epoch === this._epoch) this.setData({ message: error.message || "人脸档案读取失败，请重试。", error: true }); }
    finally { if (!this._unloaded && epoch === this._epoch) this.setData({ loading: false }); }
  },
  async restartAfterReview() {
    if (this.data.loading || this.data.saving || !this.data.pending || !this.sameOwner()) return;
    await this.load();
    if (this.data.error || !this.data.pending || !this.sameOwner()) return;
    const confirm = await new Promise(resolve => wx.showModal({ title: "重新选择本人照片",
      content: "请先核对上方当前档案。新照片保存成功前，原档案继续有效。",
      confirmText: "重新选图", success: r => resolve(r.confirm), fail: () => resolve(false) }));
    if (!confirm || !this.sameOwner()) return;
    wx.removeStorageSync(this._key); this._requestId = "";
    this.setData({ pending: false, editing: true, consent: false, captureReady: false, message: "", error: false });
  },
  edit() { if (!this.data.saving && !this.data.pending) this.setData({ editing: true, consent: false, captureReady: false, message: "", error: false }); },
  cancel() {
    if (this.data.saving || this.data.picking || !this.data.enrolled) return;
    this.selectComponent("#own-face-camera")?.reset();
    this.setData({ editing: false, consent: false, captureReady: false });
    if (!this.data.photoUrl) this.load();
  },
  choosing(event) { this.setData({ picking: event.detail.busy }); },
  captureChanged(event) { if (!this.data.saving) this.setData({ captureReady: event.detail.ready === true, consent: false, message: "", error: false }); },
  consentChanged(event) { this.setData({ consent: (event.detail.value || []).includes("consent") }); },
  photoError() { this.setData({ photoUrl: "", message: "照片链接已失效，请重新读取。", error: true }); },
  async save() {
    if (this.data.saving || this.data.picking || this.data.loading || this.data.pending || !this.data.editing || !this.sameOwner()) return;
    if (!this.data.consent) return this.setData({ message: "请先同意保存本人照片及人脸档案。", error: true });
    const camera = this.selectComponent("#own-face-camera"), capture = camera?.getCapture();
    if (!capture?.imageBase64) return this.setData({ message: "请先拍摄或选择本人正脸照片。", error: true });
    const key = `self_face_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    this._requestId = key;
    wx.setStorageSync(this._key, key);
    this.setData({ saving: true, message: "正在检测照片并保存人脸档案…", error: false });
    try {
      const result = await callTeacherCreate({ action: "saveOwnTeacherFace", clientRequestId: key, consent: true, imageBase64: capture.imageBase64 });
      if (result.attendanceFaceEnrolled !== true) throw Object.assign(new Error("保存结果需要核对。"), { submissionUncertain: true });
      wx.removeStorageSync(this._key); this._requestId = "";
      if (this._unloaded || !this.sameOwner()) return;
      camera.reset();
      this.setData({ editing: false, captureReady: false, consent: false });
      if (this._hidden) return;
      await this.load();
      this.setData({ message: "人脸档案已保存，可以返回打卡。", error: false });
    } catch (error) {
      const uncertain = error.submissionUncertain || /UNCERTAIN|TIMEOUT/.test(error.code || "");
      if (!uncertain) { wx.removeStorageSync(this._key); this._requestId = ""; }
      this.setData({ pending: Boolean(uncertain), message: error.message || "录入失败，请重试。", error: true });
    } finally { if (!this._unloaded) this.setData({ saving: false }); }
  },
  back() { if (!this.data.saving) wx.navigateBack(); }
});
