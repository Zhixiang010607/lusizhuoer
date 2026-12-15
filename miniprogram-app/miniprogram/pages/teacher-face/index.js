const { readSaveResult } = require("../../services/save-result");
const { callTeacherCreate } = require("../../services/api");
const { requireSession, waitForStartupSession } = require("../../services/session");
const { displayDateTimeAny } = require("../../services/query-tools");
function pendingKey(session) { return `teacherOwnFacePending:${session.uid || session.authUid || session.id}`; }
Page({
  data: { loading: true, saving: false, picking: false, profileKnown: false, enrolled: false, photoUrl: "", updatedAt: "", editing: false,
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
    if (session && pendingKey(session) === this._key) return true;
    this.setData({ photoUrl: "", editing: false, profileKnown: false, enrolled: false });
    return false;
  },
  onHide() { this._hidden = true; this._epoch = (this._epoch || 0) + 1; this.setData({ photoUrl: "" }); },
  onShow() {
    this._hidden = false;
    // Returning from the native picker must not destroy the editor or its draft.
    if (this._key && !this.data.saving && this.sameOwner() && (!this.data.editing || this.data.pending)) return this.load();
  },
  onUnload() { this._unloaded = true; this._epoch = (this._epoch || 0) + 1; },
  async load() {
    if (this._unloaded || this.data.picking || !this.sameOwner()) return;
    const epoch = this._epoch = (this._epoch || 0) + 1;
    this.setData({ loading: true, photoUrl: "", message: "", error: false });
    try {
      const clientRequestId = this._requestId || "";
      const current = () => !this._unloaded && !this._hidden && epoch === this._epoch && this.sameOwner();
      const read = async () => {
        const profile = await callTeacherCreate({ action: "getTeacherFaceProfile", clientRequestId });
        if (typeof profile?.enrolled !== "boolean") throw new Error("人脸档案读取失败");
        return profile;
      };
      const result = clientRequestId ? await readSaveResult(read, current, r => r.requestCompleted === true, false) : await read();
      if (this._unloaded || this._hidden || epoch !== this._epoch || !this.sameOwner()) return;
      if (!result) throw new Error("暂时无法获取保存结果，再次进入时会自动更新");
      if (clientRequestId) {
        wx.removeStorageSync(this._key);
        this._requestId = "";
        this.setData({ captureReady: false, consent: false });
      }
      this.setData({ profileKnown: true, enrolled: result.enrolled, photoUrl: result.photoUrl || "", updatedAt: displayDateTimeAny(result.updatedAt, ""),
        pending: Boolean(this._requestId), editing: !result.enrolled && !this._requestId,
        message: result.requestCompleted ? "照片已保存" : clientRequestId ? "暂未查到本次保存记录，已刷新档案" : "",
        error: Boolean(clientRequestId && !result.requestCompleted) });
    } catch (error) { if (!this._unloaded && epoch === this._epoch) this.setData({ profileKnown: false, message: error.message || "人脸档案读取失败，请重试。", error: true }); }
    finally { if (!this._unloaded && epoch === this._epoch) this.setData({ loading: false }); }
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

    this.setData({ saving: true, message: "正在检测照片并保存人脸档案…", error: false });
    try {
      wx.setStorageSync(this._key, key);
      this._requestId = key;
      const result = await callTeacherCreate({ action: "saveOwnTeacherFace", clientRequestId: key, consent: true, imageBase64: capture.imageBase64 });
      if (this._unloaded || !this.sameOwner()) return;
      if (result?.attendanceFaceEnrolled !== true) throw Object.assign(new Error(), { submissionUncertain: true });
      wx.removeStorageSync(this._key); this._requestId = "";
      if (this._unloaded || !this.sameOwner()) return;
      camera.reset();
      this.setData({ editing: false, captureReady: false, consent: false });
      if (this._hidden) return;
      await this.load();
      if (!this._unloaded && !this._hidden && this.sameOwner()) this.setData({ message: "照片已保存", error: false, profileKnown: true, enrolled: true });
    } catch (error) {
      if (this._unloaded || !this.sameOwner()) return;
      const uncertain = this._requestId && (error.submissionUncertain || error.transportUncertain ||
        /UNCERTAIN|TIMEOUT|BUSINESS_REQUEST_FAILED/.test(error.code || ""));
      if (uncertain) {
        this.setData({ pending: true, editing: false, message: "正在保存…", error: false });
        if (!this._hidden) await this.load();
      } else {
        wx.removeStorageSync(this._key);
        this._requestId = "";
        this.setData({ pending: false, message: error.code ? error.message : "照片保存失败", error: true });
      }
    } finally { if (!this._unloaded) this.setData({ saving: false }); }
  },
  back() { if (!this.data.saving) wx.navigateBack(); }
});
