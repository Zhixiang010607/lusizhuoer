"use strict";

const { callStaff } = require("../../services/api");
const { requireSession } = require("../../services/session");
const uploadQueue = require("../../services/training-material-upload-queue");
const materialCache = require("../../services/training-material-cache");

const videos = require("./video-upload");
const pdfReader = require("./pdf-reader");
const { envId } = require("../../config/env");

function withDeadline(work) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("处理超时，请重试")), 45000);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
const MAX_PDF_BYTES = 100 * 1024 * 1024;
const UPLOAD_PHASES = {
  PREPARING: "准备文件", SIGNING: "申请上传地址", TRANSFERRING: "正在上传",
  VERIFYING: "校验并发布", RECOVERING: "核对上传结果"
};

function wxCall(executor) {
  return new Promise((resolve, reject) => executor(resolve, reject));
}

function uploadRequestId() {
  return `training-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`.slice(0, 64);
}

function pendingFilePath(requestId) {
  return `${wx.env.USER_DATA_PATH}/training-${String(requestId).replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`;
}

function copyFile(sourcePath, destinationPath) {
  return new Promise((resolve, reject) => wx.getFileSystemManager().copyFile({ srcPath: sourcePath, destPath: destinationPath, success: resolve, fail: reject }));
}

function fileInfo(filePath) {
  const fs = wx.getFileSystemManager();
  return new Promise((resolve, reject) => typeof fs.stat === "function"
    ? fs.stat({ path: filePath, recursive: false, success: (result) => resolve({ size: result.stats?.size }), fail: reject })
    : fs.getFileInfo({ filePath, success: resolve, fail: reject }));
}

function unlinkFile(filePath) {
  return new Promise((resolve, reject) => wx.getFileSystemManager().unlink({ filePath, success: resolve, fail: reject }));
}

function readableBytes(value) {
  const bytes = Number(value || 0);
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

function readableDate(value) {
  const text = String(value || "");
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : "—";
}

function userFacingError(error, fallback) {
  const message = String(error?.message || error?.errMsg || "").trim();
  if (!message || /不支持的操作|unsupported|unknown action/i.test(message)) return fallback;
  return message;
}

function readingError(error, stage) {
  const code = String(error?.code || "").toUpperCase();
  const message = String(error?.message || error?.errMsg || "");
  if (["UNAUTHENTICATED", "UNASSIGNED_IDENTITY"].includes(code)) return "登录已失效，请重新登录后阅读";
  if (code === "FORBIDDEN") return "当前账号没有阅读权限";
  if (code === "NOT_FOUND") return "资料已下架或不存在，请刷新列表";
  if (/domain list|合法域名|not.*domain|url not in/i.test(message)) return "PDF 下载域名未配置，请联系总部";
  if (/timeout|timed out|超时/i.test(message)) return "PDF 读取超时，请重试";
  if (/network|connect|网络/i.test(message)) return "网络连接失败，请重试";
  if (stage === "ACCESS") return "未取得 PDF 阅读地址，请重试";
  if (stage === "DOWNLOAD") return "PDF 文件读取失败，请重试";
  if (stage === "VALIDATE") return "PDF 文件不完整，请重新读取";
  return "PDF 打开失败，请重试；仍失败请联系总部检查文件";
}

function newSettings() {
  return { teacherVisible: true, partnerVisible: true, watermarkEnabled: true };
}

function audienceLabel(settings) {
  if (settings.teacherVisible) return settings.partnerVisible ? "全部可见" : "老师可见";
  return settings.partnerVisible ? "门店及品牌商可见" : "仅总部可见";
}

function viewerName(owner) {
  return String(owner.staffName || ({ hq: "总部", teacher: "老师", store: "门店", distributor: "品牌商" })[owner.role]).trim();
}

function materialView(item = {}) {
  return {
    watermarkEnabled: item.watermarkEnabled !== false,
    ...(item.settings && Number.isInteger(item.settingsVersion) ? {
      settings: { ...item.settings }, settingsVersion: item.settingsVersion,
      audienceLabel: audienceLabel(item.settings)
    } : {}),
    kind: item.kind === "VIDEO" ? "VIDEO" : "PDF",
    id: String(item.id || ""),
    title: String(item.title || ""),
    category: String(item.category || ""),
    originalName: String(item.originalName || ""),
    bytes: Number(item.bytes || 0),
    sizeLabel: readableBytes(item.bytes),
    status: String(item.status || ""),
    statusLabel: String(item.status || "") === "PUBLISHED" ? "已发布" : "已下架",
    publishedAt: String(item.publishedAt || ""),
    createdAt: String(item.createdAt || ""),
    dateLabel: readableDate(item.publishedAt || item.createdAt),
    createdByName: String(item.createdByName || "")
  };
}

function sameReader(session) {
  try {
    const data = getApp().globalData;
    const current = data.startupReady === true ? data.session : null;
    return current && ["hq", "teacher", "store", "distributor"].includes(current.role)
      && current.staffId === session.staffId && current.uid === session.uid
      && current.role === session.role && current.loginAt === session.loginAt;
  } catch (_) { return false; }
}

Page({
  data: {
    uploadMode: false, publishSettings: newSettings(), settingsSheet: null,
    useViewerBack: false, pdfTools: false, videoTools: false,
    reader: null, pdfTop: 0, pdfLeft: 0, mark: null, videoMarkStyle: "", portraitVideo: false, expanded: false,
    kind: "PDF", covers: {}, player: null, videoTask: null, localRetry: false,
    session: {}, isHq: false, loading: true, busy: false, openingId: "", keyword: "",
    title: "", selectedFile: null, materials: [], pendingTasks: [], failedTasks: [], cancellingId: "",
    message: "", error: false
  },
  onLoad(options = {}) {
    this._unloaded = false;
    let session;
    try { session = requireSession(["hq", "teacher", "store", "distributor"]); }
    catch (_) { return wx.reLaunch({ url: "/pages/home/index" }); }
    if (!session) return;
    const uploadMode = session.role === "hq" && options.view === "upload";
    const kind = options.kind === "VIDEO" ? "VIDEO" : "PDF";
    // In a normal page stack, the native back arrow dismisses the viewer first.
    const useViewerBack = !uploadMode && typeof getCurrentPages === "function" &&
      getCurrentPages().length > 1 && wx.canIUse?.("page-container") === true;
    this.setData({ session, isHq: session.role === "hq", uploadMode, kind, loading: !uploadMode, useViewerBack });
    if (uploadMode) wx.setNavigationBarTitle?.({ title: kind === "VIDEO" ? "上传视频" : "上传文件" });
    if (session.role === "hq") {
      this._localKey = "training-local-pdf-v1-" + session.staffId;
      if (kind === "PDF") {
        // Older builds saved a ticket even if the picker was cancelled.
        // An old ticket is not proof that the user submitted a file.
        try { this._local = wx.getStorageSync(this._localKey) || null; } catch (_) {}
        if (this._local && this._local.submitted !== true) this.setData({ localRetry: true, error: true,
          message: "上次本地文件《" + this._local.title + "》发布结果未确认，请核对后重试。" });
      }
      this._stopVideo = videos.subscribe?.(session, (task, material) => {
        if (this._unloaded || !sameReader(session)) return;
        this.setData({ videoTask: task });
        if (material) this.publishRow(material);
      });
      void videos.recover?.(session);
      this.setData({ videoTask: videos.view?.(session) || null });
      this._unsubscribe = uploadQueue.subscribe((event) => this.onUploadQueueEvent(event));
      this.syncPendingTasks();
      void uploadQueue.resume({ ownerStaffId: session.staffId });
    }
    if (!uploadMode && !this._local?.submitted) this.loadMaterials({ background: !!this._local });
  },
  openUpload() {
    if (!this.data.isHq || this.data.uploadMode || !sameReader(this.data.session) ||
        this._openingUpload || this.data.busy || this.data.openingId || (this.data.kind === "PDF" && this._local) ||
        (this.data.kind === "VIDEO" && this.data.videoTask)) return;
    this._openingUpload = true;
    wx.navigateTo({
      url: "/pages/training-materials/index?view=upload&kind=" + this.data.kind,
      events: { trainingPublished: () => {
        if (!this._unloaded && sameReader(this.data.session)) this.setData({ keyword: "" });
      } },
      fail: () => { this._openingUpload = false; wx.showToast({ title: "请稍后重试", icon: "none" }); }
    });
  },
  returnToLibrary() {
    if (!this.data.uploadMode || this._unloaded || !sameReader(this.data.session) || this._leaving) return;
    this._leaving = true;
    this.getOpenerEventChannel?.()?.emit?.("trainingPublished");
    if (getCurrentPages().length > 1) wx.navigateBack({ fail: () => { this._leaving = false; } });
    else wx.redirectTo({ url: "/pages/training-materials/index?kind=" + this.data.kind });
  },
  onPullDownRefresh() {
    const work = !this.data.uploadMode && !this.data.busy && !this.data.reader && !this.data.expanded && !this.data.settingsSheet
      ? this.loadMaterials() : Promise.resolve();
    return work.finally(() => wx.stopPullDownRefresh());

  },
  onShow() {
    if (!sameReader(this.data.session)) {
      this._visible = false;
      this._picker = this._ticket = null;
      this.stopCovers();
      this.closeReader();
      this.closeVideo();
      this.setData({ isHq: false, materials: [], covers: {}, settingsSheet: null,
        pendingTasks: [], failedTasks: [], title: "", selectedFile: null, videoTask: null });
      if (this.data.session.uid) wx.reLaunch?.({ url: "/pages/home/index" });
      return;
    }
    this._openingUpload = false;
    this._visible = true;
    if (this.data.isHq) { this.syncPendingTasks(); void uploadQueue.resume({ ownerStaffId: this.data.session.staffId }); }
    // The separate upload page may have closed while its confirmation was in flight.
    if (this._refreshOnShow && this.data.isHq && !this.data.uploadMode && this.data.kind === "PDF" && !this._local) {
      try {
        const pending = wx.getStorageSync(this._localKey);
        if (pending?.submitted === true) this._local = pending;
      } catch (_) { /* A storage failure must not prevent refreshing the list. */ }
    }
    if (this._local?.submitted === true && !this.data.localRetry && this.data.isHq && this.data.kind === "PDF" && !this._localRecovering) {
      this._refreshOnShow = false;
      void this.finishLocalUpload();
      return;
    }
    if (this._refreshOnShow && !this.data.uploadMode) {
      this._refreshOnShow = false;
      void this.loadMaterials({ background: true });
    }
  },
  onHide() { this.closeReader(); this.stopCovers();
    this._epoch = Number(this._epoch || 0) + 1;
    this.setData({ covers: {}, settingsSheet: null,
      materials: [], loading: !this.data.uploadMode, message: "" });
    this.closeVideo(); this._visible = false; this._refreshOnShow = true; this.stopProgressTicker(); },
  onUnload() {
    this._unloaded = true;
    this.clearVideoToolsTimer();
    this._picker = this._ticket = null;
    this.closeReader();
    this.stopMark();
    this.releaseCapture();
    this.stopCovers();
    this._visible = false;
    this.stopProgressTicker();
    this._epoch = Number(this._epoch || 0) + 1;
    this._stopVideo?.();
    this._unsubscribe?.();
    this._unsubscribe = null;
  },
  startMark(kind, enabled = true) {
    this.stopMark();
    this._markKind = kind;
    const owner = this.data.session;
    const name = viewerName(owner);
    const code = String(owner.teacherCode || owner.staffCode || owner.teacherId || owner.staffId);
    let position = 0;
    const update = () => {
      if (this._markKind !== kind || this._unloaded) return;
      if (!sameReader(owner) || this._visible === false) {
        if (kind === "PDF") this.closeReader();
        else this.closeVideo();
        return;
      }
      const time = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ");
      if (enabled) {
        this.setData({ mark: { name, code, time, position } });
        if (kind === "PDF") this._reader?.refreshMark();
      }
      if (kind === "PDF") position = (position + 1) % 4;
      this._markTimer = setTimeout(update, 60000);
      this._markTimer?.unref?.();
    };
    update();
  },
  stopMark(kind) {
    if (kind && this._markKind !== kind) return;
    if (this._markTimer != null) clearTimeout(this._markTimer);
    this._markTimer = null;
    this._markKind = null;
    if (!this._unloaded && this.data.mark) this.setData({ mark: null });
  },
  leaveViewer() {
    if (this._unloaded) return;
    if (this.data.reader) this.closeReader();
    else if (this.data.expanded) this.closeVideo();
  },
  closeReader() {
    this._pdfGesture = false;
    this._readEpoch = (this._readEpoch || 0) + 1;
    this._downloadTask?.abort?.();
    this._downloadTask = null;
    if (this.data.kind === "PDF" && this.data.openingId) wx.hideLoading();
    this._reader?.close();
    this._reader = null;
    if (!this._unloaded && this.data.kind === "PDF") {
      this.setData({ reader: null, pdfTools: false, openingId: "", pdfTop: 0, pdfLeft: 0 });
    }
    this.stopMark("PDF");
    this.releaseCapture("PDF");
  },
  pdfFailed() {
    this.closeReader();
    if (!this._unloaded) this.setData({ message: "此页显示失败，请重新打开课件", error: true });
  },
  readerAction(action, value) {
    if (!this._reader) return;
    if (!sameReader(this.data.session)) return this.closeReader();
    try { this._reader[action](value); } catch (_) { this.pdfFailed(); }
  },
  scrollPdf(event) { this.readerAction("scroll", event.detail); },
  touchPdf(event) {
    if (event.type === "touchstart" && event.touches?.length === 1) this._pdfGesture = false;
    if (event.touches?.length > 1 || event.type === "touchcancel") this._pdfGesture = true;
    this.readerAction("touch", event.touches);
  },
  togglePdfTools() {
    if (this._pdfGesture || this._unloaded || !this._reader || !this.data.reader) return;
    if (!sameReader(this.data.session)) return this.closeReader();
    this.setData({ pdfTools: !this.data.pdfTools });
  },
  zoomPdf(event) { this.readerAction("zoom", Number(event.currentTarget.dataset.step)); },
  onResize({ size } = {}) {
    if (this._unloaded || this._visible === false || !(size?.windowWidth > 0 && size.windowHeight > 0)) return;
    if (this._reader) this.readerAction("resize", size);
    if (!this.data.player) return;
    if (!sameReader(this.data.session)) return this.closeVideo();
    const landscape = size.windowWidth > size.windowHeight;
    if (landscape === this._videoLandscape) return this.placeVideoMark();
    // Only resize the existing player. Replacing its src would restart playback.
    if (landscape) this._portraitExpanded = this.data.expanded;
    this._videoLandscape = landscape;
    this.resizeVideo(landscape || this._portraitExpanded);
  },
  clearVideoToolsTimer() {
    if (this._toolsTimer != null) clearTimeout(this._toolsTimer);
    this._toolsTimer = null;
  },
  showVideoTools(event) {
    const player = this.data.player;
    if (!player || this._unloaded || this._visible === false) return;
    if (event && event.currentTarget.dataset.id !== player.id) return;
    if (!sameReader(this.data.session)) return this.closeVideo();
    // Native playback controls still own play, seek and sound. Only our
    // fullscreen icon follows this one-shot timer, never a polling loop.
    if (event?.type === "controlstoggle" && !event.detail?.show) return;
    if (event?.type === "play") this._playing = true;
    if (event?.type === "pause" || event?.type === "ended") this._playing = false;
    this.clearVideoToolsTimer();
    if (!this.data.videoTools) this.setData({ videoTools: true });
    if (!this._playing) return;
    const timer = this._toolsTimer = setTimeout(() => {
      if (this._toolsTimer !== timer || this._unloaded || player !== this.data.player) return;
      this._toolsTimer = null;
      this.setData({ videoTools: false });
    }, 3000);
    timer?.unref?.();
  },
  expandVideo() {
    if (this.data.player && sameReader(this.data.session)) this.resizeVideo(!this.data.expanded);
  },
  resizeVideo(expanded) {
    this.setData({ expanded, videoMarkStyle: "" }, () => this.placeVideoMark());
    this.showVideoTools();
  },
  videoMetadata({ currentTarget, detail }) {
    if (!this.data.player || currentTarget.dataset.id !== this.data.player.id || this._unloaded ||
        !(detail?.width > 0 && detail.height > 0)) return;
    this._videoAspect = detail.width / detail.height;
    this.setData({ portraitVideo: this._videoAspect < 1 }, () => this.placeVideoMark());
  },
  placeVideoMark() {
    const aspect = this._videoAspect;
    if (!aspect || !this.data.player || !this.data.mark || this._unloaded) return;
    const measure = this._markMeasure = (this._markMeasure || 0) + 1;
    this.createSelectorQuery().select(".training-video").boundingClientRect().exec(rects => {
      const box = rects?.[0];
      if (this._unloaded || measure !== this._markMeasure || !this.data.player || !this.data.mark ||
          !(box?.width > 0 && box.height > 0)) return;
      // object-fit: contain centers the picture. Skip letterboxing and the native controls.
      const right = 12 + Math.max(0, (box.width - box.height * aspect) / 2);
      const bottom = Math.max(52, 12 + (box.height - box.width / aspect) / 2);
      const available = Math.max(84, Math.floor(box.width - 2 * right));
      this.setData({ videoMarkStyle: "right:" + Math.round(right) + "px;bottom:" + Math.round(bottom) +
        "px;max-width:" + available + "px;" });
    });
  },
  // WeChat applies this setting beyond the current page. Restore it on exit.
  async protectCapture(kind) {
    if (typeof wx.setVisualEffectOnCapture !== "function") return;
    this._captureKind = kind;
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 350);
      const done = () => { clearTimeout(timer); resolve(); };
      try {
        wx.setVisualEffectOnCapture({ visualEffect: "hidden", success: done, fail: done });
      } catch (_) { done(); }
    });
  },
  releaseCapture(kind) {
    if (!this._captureKind || (kind && this._captureKind !== kind)) return;
    this._captureKind = null;
    try { wx.setVisualEffectOnCapture({ visualEffect: "none", fail() {} }); }
    catch (_) { /* The device may not implement capture controls. */ }
  },
  stopCovers() {
    if (this._coverBatch) clearTimeout(this._coverBatch.timer);
    this._coverBatch = null;
    this._moreCovers = null;
    this._observer?.disconnect();
    this._observer = null;
  },
  onReachBottom() { this._moreCovers?.(); },
  coverError(event) {
    const id = event.currentTarget.dataset.id;
    if (/^[1-9]\d*$/.test(id)) this.setData({ [`covers.m${id}`]: "" });
  },
  watchCovers(epoch) {
    if (!this._visible || this._unloaded || this._epoch !== epoch || !sameReader(this.data.session)) return;
    this.stopCovers();
    const ids = this.data.materials.filter(row => row.status === "PUBLISHED" && /^[1-9]\d*$/.test(row.id)).map(row => row.id);
    if (!ids.length) return;
    const batch = { owner: { ...this.data.session }, remaining: new Set(ids), waiting: [] };
    this._coverBatch = batch;
    const schedule = id => {
      if (this._coverBatch !== batch || !batch.remaining.delete(id)) return;
      batch.waiting.push(id);
      if (!batch.timer && !batch.busy) batch.timer = setTimeout(() => this.readCovers(batch), 40);
    };
    // Always include the newest publication, even when the form fills the screen.
    ids.slice(0, 6).forEach(schedule);
    if (ids.length <= 6) return;
    try {
      this._observer = wx.createIntersectionObserver(this, { observeAll: true });
      this._observer.relativeToViewport({ bottom: 240, top: 120 }).observe(".material-preview", entry => {
        if (entry.intersectionRatio > 0) schedule(String(entry.dataset?.id || entry.id?.slice(6) || ""));
      });
    } catch (_) {
      this._moreCovers = () => [...batch.remaining].slice(0, 8).forEach(schedule);
    }
  },
  async readCovers(batch) {
    const current = () => this._coverBatch === batch && this._visible && sameReader(batch.owner);
    if (!current()) return;
    batch.busy = true;
    const ids = batch.waiting.splice(0, 8);
    // A render can finish between the DB snapshot and receipt of its response.
    const pending = new Map();
    if (batch.owner.role === "hq" && this.data.kind === "PDF") {
      for (const id of ids) pending.set(id, uploadQueue.pdfCover(id, batch.owner.staffId, false));
    }
    try {
      const result = await callStaff("getTrainingMaterialCovers", { materialIds: ids });
      if (!current()) return;
      for (const { id, jpeg, canPrepare } of result.covers || []) {
        if (!ids.includes(id)) continue;
        if (jpeg) this.showCover(id, jpeg);
        else if (batch.owner.role === "hq" && this.data.kind === "PDF") {
          const job = pending.get(id) || uploadQueue.pdfCover(id, batch.owner.staffId, canPrepare);
          job?.then(image => { if (current()) this.showCover(id, image); });
        }
      }
    } catch (_) {
      // A missing preview must not replace a successful publication with an error.
    } finally {
      batch.timer = null;
      batch.busy = false;
      if (current() && batch.waiting.length) void this.readCovers(batch);
    }
  },
  showCover(id, jpeg) {
    if (typeof jpeg !== "string" || jpeg.length > 32768 || !jpeg.startsWith("/9j/") ||
        !this.data.materials.some(row => row.id === id && row.status === "PUBLISHED")) return;
    this.setData({ [`covers.m${id}`]: "data:image/jpeg;base64," + jpeg });
  },
  syncPendingTasks() {
    const now = Date.now();
    const tasks = uploadQueue.allTasks().filter((task) => task.ownerStaffId === String(this.data.session.staffId || "") && task.state !== "COMMITTED").map((task) => {
      const stage = UPLOAD_PHASES[task.phase] || "准备文件";
      const seconds = Math.max(0, Math.floor((now - Number(task.phaseStartedAt || now)) / 1000));
      const retrySeconds = Math.max(0, Math.ceil((Number(task.nextAttemptAt || 0) - now) / 1000));
      const publicationOnly = task.bytes > 0 && task.uploadedBytes === task.bytes;
      const percent = publicationOnly ? 100 : task.bytes > 0 && task.uploadedBytes > 0
        ? Math.min(99, Math.floor(100 * task.uploadedBytes / task.bytes)) : 0;
      // A single wx.request PUT has no byte events. Never interpolate by time.
      const indeterminate = task.state === "UPLOADING" && !percent;
      const progressLabel = percent ? percent + "%" : task.state === "QUEUED" ? "排队中"
        : task.state === "FAILED" ? "未完成" : stage;
      return {
        ...task, publicationOnly, percent, indeterminate, progressLabel, sizeLabel: readableBytes(task.bytes),
        stateLabel: task.state === "FAILED" ? (retrySeconds ? `${retrySeconds} 秒后重试` : "可重试或移除")
          : task.state === "UPLOADING" ? stage : "等待上传",
        elapsedLabel: task.state === "UPLOADING" ? `已等待 ${seconds} 秒` : "",
        transferLabel: task.state === "UPLOADING" && task.uploadedBytes > 0 ? `已传 ${readableBytes(task.uploadedBytes)} / ${readableBytes(task.bytes)}` : "",
        error: task.error ? userFacingError({ message: task.error }, "上传失败，请重试") : ""
      };
    });
    this.setData({ pendingTasks: tasks.filter((task) => task.state !== "FAILED"), failedTasks: tasks.filter((task) => task.state === "FAILED") });
    if (this._visible && tasks.length && !this._progressTimer) {
      this._progressTimer = setInterval(() => this.syncPendingTasks(), 1000);
    } else if (!tasks.length) this.stopProgressTicker();
  },
  stopProgressTicker() {
    if (this._progressTimer) clearInterval(this._progressTimer);
    this._progressTimer = null;
  },
  async onUploadQueueEvent(event = {}) {
    if (this._unloaded || !sameReader(this.data.session) || !this.data.isHq || event.task?.ownerStaffId !== String(this.data.session.staffId || "")) return;
    this.syncPendingTasks();
    if (this.data.uploadMode) return;
    if ((event.material?.kind === "VIDEO" ? "VIDEO" : "PDF") !== this.data.kind) return;
    if (event.type === "committed") {
      const item = materialView(event.material);
      if (!item.id || item.status !== "PUBLISHED") return;
      const rows = this.data.materials.filter((row) => row.id !== item.id);
      rows.unshift(item);
      this._epoch = Number(this._epoch || 0) + 1;
      // Show the authoritative publication immediately, even when an old
      // search would hide it. Refresh metadata without delaying queue cleanup.
      this.setData({ materials: rows, keyword: "", loading: false,
        message: event.cancelled ? `《${event.task?.title || "培训资料"}》已完成发布，资料已保留。`
          : `《${event.task?.title || "培训资料"}》已在后台上传并发布。`, error: false });
      if (this._visible === false) this._refreshOnShow = true;
      else void this.loadMaterials({ background: true, confirmedMaterial: item });
    } else if (event.type === "failed") {
      const publicationOnly = event.task?.bytes > 0 && event.task.uploadedBytes === event.task.bytes;
      this.setData({ message: publicationOnly ? "PDF 已上传，发布尚未确认；重试无需重传文件。"
        : event.task?.nextAttemptAt ? "上传未完成，稍后自动重试。" : "上传失败，可重试或移除任务。", error: true });
    } else if (event.type === "cancelled") {
      this.setData({ message: "已取消该任务，不再自动续传；其余任务会继续上传。已发布资料不会删除。", error: false });
      if (this._visible === false) this._refreshOnShow = true;
      else void this.loadMaterials({ background: true });
    } else if (event.type === "removed" || event.type === "settled") {
      this.setData({ message: "", error: false });
    }
  },
  async loadMaterials(options = {}) {
    if (this.data.uploadMode || this._unloaded || this._visible === false || !sameReader(this.data.session)) return;
    const epoch = Number(this._epoch || 0) + 1;
    this._epoch = epoch;
    this.stopCovers();
    const owner = { ...this.data.session };
    const keyword = String(this.data.keyword || "").trim();
    const background = options.background === true;
    if (!background || !this.data.isHq) {
      this.setData({ loading: true, message: "", error: false, materials: [], covers: {} });
    }
    const isCurrent = () => !this._unloaded && this._visible !== false && epoch === this._epoch && sameReader(owner);
    try {
      const kind = this.data.kind;
      const result = await callStaff("listTrainingMaterials", kind === "VIDEO" ? { keyword, kind } : { keyword });
      if (!isCurrent() || this.data.kind !== kind) return;
      const rows = (result.materials || []).filter((item) => item.status === "PUBLISHED" || this.data.isHq && item.status === "ARCHIVED").map(materialView).filter(row => row.kind === kind);
      // A just-confirmed publication must not vanish behind a lagging list
      // snapshot. Later searches/returns still use the current server list.
      const confirmed = options.confirmedMaterial;
      if (confirmed?.id && !rows.some((item) => item.id === confirmed.id)) rows.unshift(confirmed);
      if (this.data.player && !rows.some(row => row.id === this.data.player.id && row.status === "PUBLISHED")) this.closeVideo();
      this.setData({ materials: rows, covers: {} });
    } catch (error) {
      if (isCurrent()) this.setData({ message: options.confirmedMaterial
        ? "上传已成功，资料列表刷新失败，请点搜索重试。"
        : userFacingError(error, "培训资料读取失败，请稍后重试"), error: true });
    } finally {
      if (!this._unloaded && epoch === this._epoch && sameReader(owner)) {
        this.setData({ loading: false }, () => this.watchCovers(epoch));
      }
    }
  },
  changeSetting(event) {
    const key = event.currentTarget.dataset.key;
    if (!this.data.isHq || this.data.busy || !sameReader(this.data.session)
        || (!this.data.uploadMode && !this.data.settingsSheet)
        || !["teacherVisible", "partnerVisible", "watermarkEnabled"].includes(key)) return;
    const sheet = this.data.settingsSheet;
    const value = { ...(sheet ? sheet.settings : this.data.publishSettings) };
    value[key] = !value[key];
    this.setData(sheet ? { settingsSheet: { ...sheet, settings: value } } : { publishSettings: value });
  },
  editSettings(event) {
    if (!this.data.isHq || this.data.busy || this.data.openingId || !sameReader(this.data.session)) return;
    const row = this.data.materials.find(item => item.id === String(event.currentTarget.dataset.id));
    if (!row?.settings || row.status !== "PUBLISHED") return;
    this.closeVideo();
    this.setData({ settingsSheet: { id: row.id, title: row.title, settings: { ...row.settings },
      settingsVersion: row.settingsVersion }, message: "", error: false });
  },
  closeSettings() { if (!this.data.busy) this.setData({ settingsSheet: null }); },
  async saveSettings() {
    const sheet = this.data.settingsSheet;
    if (!sheet || !this.data.isHq || this.data.busy || !sameReader(this.data.session)) return;
    this.setData({ busy: true, message: "", error: false });
    try {
      const result = await withDeadline(callStaff("updateTrainingSettings", {
        materialId: sheet.id, settingsVersion: sheet.settingsVersion, settings: sheet.settings
      }));
      if (this._unloaded || !sameReader(this.data.session)) return;
      if (result.materialId !== sheet.id || result.settingsVersion !== sheet.settingsVersion + 1 ||
          !Object.keys(newSettings()).every(key => result.settings?.[key] === sheet.settings[key])) throw new Error();
      const materials = this.data.materials.map(row => row.id === sheet.id && row.settingsVersion <= result.settingsVersion
        ? { ...row, settings: result.settings, settingsVersion: result.settingsVersion,
          watermarkEnabled: result.settings.watermarkEnabled, audienceLabel: audienceLabel(result.settings) } : row);
      this.setData({ materials, settingsSheet: null });
      wx.showToast({ title: "设置已保存", icon: "success" });
    } catch (error) {
      if (this._unloaded || !sameReader(this.data.session)) return;
      const message = error.code === "TRAINING_SETTINGS_CONFLICT" ? "资料已被修改或删除，请重新查看" : "保存结果未确认，请查看最新设置";
      this.setData({ settingsSheet: null, materials: [], covers: {}, message, error: true });
      wx.showToast({ title: message, icon: "none" });
    } finally {
      if (!this._unloaded && sameReader(this.data.session)) {
        this.setData({ busy: false });
        if (this._visible !== false) void this.loadMaterials({ background: true });
      }
    }
  },
  inputTitle(event) {
    const title = Array.from(String(event.detail.value || "")).slice(0, 160).join("");
    this.setData({ title });
    return title;
  },
  inputKeyword(event) {
    const keyword = Array.from(String(event.detail.value || "")).slice(0, 80).join("");
    this.setData({ keyword });
    return keyword;
  },
  searchByTitle() { this.loadMaterials(); },
  switchLearning(event) {
    const kind = event.currentTarget.dataset.kind;
    if (this.data.uploadMode || !["PDF", "VIDEO"].includes(kind) || kind === this.data.kind || this.data.busy || this.data.openingId) return;
    this.closeReader();
    this.closeVideo();
    this._drafts = this._drafts || {};
    const { title, selectedFile, keyword, publishSettings } = this.data;
    this._drafts[this.data.kind] = { title, selectedFile, keyword, publishSettings };
    this.setData({ kind, materials: [], covers: {}, title: "", selectedFile: null, keyword: "", publishSettings: newSettings(), ...this._drafts[kind] });
    void this.loadMaterials();
  },
  publishRow(material) {
    void this.onUploadQueueEvent({ type: "committed", material,
      task: { title: material.title, ownerStaffId: String(this.data.session.staffId) } });
  },
  async chooseVideo() {
    if (!this.data.uploadMode || !this.data.isHq || this.data.kind !== "VIDEO" || this.data.busy || this.data.videoTask || !sameReader(this.data.session)) return;
    try {
      const file = await videos.choose();
      if (!this._unloaded && sameReader(this.data.session) && this.data.kind === "VIDEO") {
        this.setData({ selectedFile: { ...file, sizeLabel: readableBytes(file.bytes) }, message: "", error: false });
      }
    } catch (error) {
      if (this._unloaded || !sameReader(this.data.session) || /cancel/i.test(error.errMsg || "")) return;
      this.setData({ message: error.code === "FILE" ? error.message : "无法读取视频，请检查相册权限或重新选择", error: true });
    }
  },
  retryVideo() { if (this.data.isHq) void videos.retry(this.data.session); },
  async cancelVideo() {
    const task = this.data.videoTask;
    if (!this.data.isHq || !task || task.publishing) return;
    const confirmed = await wxCall(resolve => wx.showModal({
      title: "停止上传", content: `停止上传《${task.title}》？已发布的视频会保留。`, confirmText: "停止上传",
      success: res => resolve(res.confirm), fail: () => resolve(false)
    }));
    if (confirmed && !this._unloaded && task.id === this.data.videoTask?.id) videos.cancel(this.data.session);
  },
  async openVideo(row) {
    if (!sameReader(this.data.session) || row.status !== "PUBLISHED") return;
    if (this.data.player) this.closeVideo();
    const epoch = this._playEpoch = (this._playEpoch || 0) + 1;
    this.setData({ openingId: row.id, message: "", error: false, player: null });
    const valid = () => !this._unloaded && this._visible !== false && this._playEpoch === epoch && sameReader(this.data.session);
    try {
      const { access } = await withDeadline(callStaff("getTrainingMaterialAccess", { materialId: row.id }));
      if (!valid()) return;
      if (access?.material?.kind !== "VIDEO" || access.material.status !== "PUBLISHED" ||
          String(access.material.id) !== row.id || !access.url?.startsWith(`https://${envId}.api.tcloudbasegateway.com/v1/storages/object/sign/training-videos/`)) throw new Error();
      await this.protectCapture("VIDEO");
      if (!valid()) {
        if (this._playEpoch === epoch) this.releaseCapture("VIDEO");
        return;
      }
      this.startMark("VIDEO", access.material.watermarkEnabled !== false);
      this._portraitExpanded = false;
      this._videoLandscape = false;
      try {
        const size = wx.getWindowInfo?.();
        if (size) this._videoLandscape = size.windowHeight > 0 && size.windowWidth > size.windowHeight;
      } catch (_) { /* Manual expansion remains available on older devices. */ }
      this._playing = false;
      this.setData({ player: { id: row.id, url: access.url }, expanded: this._videoLandscape, videoTools: true });
    } catch (_) {
      if (this._playEpoch === epoch) this.releaseCapture("VIDEO");
      if (valid()) {
        this.setData({ message: "无法打开视频，请检查权限或刷新列表。", error: true });
        if (["NOT_FOUND", "FORBIDDEN"].includes(_?.code)) void this.loadMaterials({ background: true });
      }
    } finally { if (valid()) this.setData({ openingId: "" }); }
  },
  closeVideo() {
    this.clearVideoToolsTimer();
    this._playing = false;
    this._playEpoch = (this._playEpoch || 0) + 1;
    this.releaseCapture("VIDEO");
    this._videoAspect = null;
    this._markMeasure = (this._markMeasure || 0) + 1;
    this.stopMark("VIDEO");
    if (!this._unloaded && (this.data.kind === "VIDEO" || this.data.player)) this.setData({ player: null, expanded: false, videoTools: false, videoMarkStyle: "", portraitVideo: false, openingId: "" });
  },
  videoError(event) {
    if (event.currentTarget.dataset.id !== this.data.player?.id) return;
    this.closeVideo();
    this.setData({ message: "播放中断，请重新打开视频。如仍无法播放，请检查视频编码。", error: true });
  },
  async selectLocalPdf() {
    if (!this.data.uploadMode || !this.data.isHq || this.data.kind !== "PDF" || this.data.busy ||
        this._local || this._unloaded || this._leaving || this._visible === false || !sameReader(this.data.session)) return;
    const clientRequestId = uploadRequestId();
    this._picker = this._ticket = null;
    this.setData({ busy: true, message: "", error: false });
    try {
      const ticket = await withDeadline(callStaff("beginTrainingLocalPdfUpload", { clientRequestId }));
      if (this._unloaded || this._leaving || this._visible === false || !sameReader(this.data.session)) return;
      if (!ticket?.url || !ticket.reference) throw new Error();
      // Selection alone never creates a pending publication. Keep the single-use
      // upload URL in memory and give the picker only a copy of the form values.
      this._picker = { clientRequestId, reference: ticket.reference };
      this._ticket = { ...this._picker, url: ticket.url, title: this.data.title, settings: { ...this.data.publishSettings } };
      await wxCall((resolve, reject) => wx.navigateTo({
        url: "/pages/training-materials/local-pdf", success: resolve, fail: reject
      }));
    } catch (_) {
      this._picker = this._ticket = null;
      if (!this._unloaded && sameReader(this.data.session)) {
        this.setData({ message: "本地文件页打开失败，请重试或从微信聊天选择。", error: true });
      }
    } finally {
      if (!this._unloaded && !this._localRecovering) this.setData({ busy: false });
    }
  },
  takeLocalUpload(owner) {
    if (this._unloaded || !this.data.isHq || !sameReader(this.data.session) || !sameReader(owner)) return null;
    const ticket = this._ticket;
    this._ticket = null;
    return ticket;
  },
  acceptLocalSubmission(owner, receipt) {
    const pending = this._picker;
    if (!pending || this._local || this._unloaded || this._leaving || !this.data.uploadMode ||
        !this.data.isHq || this.data.kind !== "PDF" || !sameReader(this.data.session) || !sameReader(owner) ||
        receipt?.type !== "trainingPdfSubmitted" || receipt.clientRequestId !== pending.clientRequestId) return;
    const title = typeof receipt.title === "string" ? receipt.title.trim() : "";
    const settings = newSettings();
    if (!title || Array.from(title).length > 160) return;
    for (const key of Object.keys(settings)) {
      if (typeof receipt.settings?.[key] !== "boolean") return;
      settings[key] = receipt.settings[key];
    }
    this._picker = this._ticket = null;
    const intent = { ...pending, title, settings, submitted: true };
    this._local = intent;
    try { wx.setStorageSync(this._localKey, intent); } catch (_) { /* Still confirm the submitted file in this session. */ }
    this.setData({ title, publishSettings: settings, selectedFile: null, localRetry: false });
    // The web-view message can arrive on either side of the parent onShow.
    if (this._visible) void this.finishLocalUpload();
  },
  clearLocal() {
    this._local = null;
    try { wx.removeStorageSync(this._localKey); } catch (_) {}
    if (!this._unloaded) this.setData({ localRetry: false });
  },
  async finishLocalUpload() {
    if (!this._local || this._localRecovering || this._unloaded || !this.data.isHq ||
        this.data.kind !== "PDF" || !sameReader(this.data.session)) return;
    this._localRecovering = true;
    this.setData({ busy: true, localRetry: false, message: "正在确认文件上传结果…", error: false });
    try {
      const { title, clientRequestId, reference, settings } = this._local;
      const result = await withDeadline(callStaff("confirmTrainingLocalPdfUpload", { title, clientRequestId, reference, ...(settings ? { settings } : {}) }));
      if (this._unloaded || !sameReader(this.data.session)) return;
      const row = result?.material;
      if (!/^[1-9]\d*$/.test(row?.id) || row.status !== "PUBLISHED" || row.kind !== "PDF" || row.title !== title) throw new Error();
      this.clearLocal();
      this.setData({ publishSettings: newSettings(), title: "", selectedFile: null });
      void uploadQueue.pdfCover(row.id, this.data.session.staffId, true);
      if (this.data.uploadMode) this.returnToLibrary();
      else this.publishRow(row);
    } catch (error) {
      if (this._unloaded || !sameReader(this.data.session)) return;
      const incomplete = error.code === "TRAINING_MATERIAL_UPLOAD_INCOMPLETE";
      const retry = !incomplete && !["BAD_REQUEST","FORBIDDEN","TRAINING_MATERIAL_DELETED","IDEMPOTENCY_CONFLICT",
        "TRAINING_MATERIAL_FORMAT_INVALID","TRAINING_MATERIAL_TYPE_INVALID","TRAINING_MATERIAL_SIZE_MISMATCH"].includes(error.code);
      if (!retry) this.clearLocal();
      this.setData({ localRetry: retry, message: retry ? "发布结果暂未确认，可重试原任务。" :
        incomplete ? "未收到完整 PDF，请重新选择文件。" : "文件未发布，请检查文件和权限。", error: true });
      void this.loadMaterials({ background: true });
    } finally {
      this._localRecovering = false;
      if (!this._unloaded) this.setData({ busy: false });
    }
  },
  async choosePdf() {
    if (!this.data.uploadMode || !this.data.isHq || this.data.kind !== "PDF" || this.data.busy || this._local || !sameReader(this.data.session)) return;
    this._picker = this._ticket = null;
    try {
      const result = await wxCall((resolve, reject) => wx.chooseMessageFile({
        count: 1, type: "file", extension: ["pdf"], success: resolve, fail: reject
      }));
      if (this._unloaded || !sameReader(this.data.session) || this.data.kind !== "PDF") return;
      const file = result.tempFiles?.[0];
      const path = String(file?.path || file?.tempFilePath || "");
      const name = String(file?.name || "资料.pdf");
      const bytes = Number(file?.size || 0);
      if (!path || !/\.pdf$/i.test(name)) throw new Error("请选择 PDF 文件");
      if (!Number.isSafeInteger(bytes) || bytes < 8 || bytes > MAX_PDF_BYTES) throw new Error("PDF 不能超过 100 MB");
      this.setData({ selectedFile: { path, name, bytes, sizeLabel: readableBytes(bytes) }, message: "已选择 PDF，请确认标题后上传。", error: false });
    } catch (error) {
      if (/cancel/i.test(String(error.errMsg || error.message || ""))) return;
      this.setData({ message: userFacingError(error, "PDF 选择失败"), error: true });
    }
  },
  async uploadPdf() {
    if (!this.data.uploadMode || !this.data.isHq || this.data.busy || this._leaving || this._local) return;
    const title = String(this.data.title || "").trim();
    const file = this.data.selectedFile;
    const settings = { ...this.data.publishSettings };
    if (!title) return this.setData({ message: "请先填写资料标题", error: true });
    if (!sameReader(this.data.session)) return;
    if (this.data.kind === "VIDEO") {
      if (file?.kind !== "VIDEO" || this.data.videoTask) return;
      try {
        void videos.start(this.data.session, file, title, uploadRequestId(), settings);
        this.setData({ publishSettings: newSettings(), title: "", selectedFile: null, message: "", error: false });
        this.returnToLibrary();
      } catch (_) { this.setData({ message: "请检查当前视频上传任务", error: true }); }
      return;
    }
    if (!file?.path) return this.setData({ message: "请先选择 PDF 文件", error: true });
    this._picker = this._ticket = null;
    this.setData({ busy: true, message: "正在建立后台上传任务…", error: false });
    const clientRequestId = uploadRequestId();
    const filePath = pendingFilePath(clientRequestId);
    try {
      // Each request has a new private path. No speculative unlink before copy.
      await withDeadline(copyFile(file.path, filePath));
      const info = await withDeadline(fileInfo(filePath));
      if (!sameReader(this.data.session)) throw new Error("登录已变更，请重新选择");
      if (Number(info?.size || 0) !== Number(file.bytes)) throw new Error("PDF 本地任务文件保存不完整");
      uploadQueue.enqueue({
        clientRequestId, ownerStaffId: String(this.data.session.staffId || ""), title, category: "", settings,
        originalName: file.name, bytes: file.bytes, filePath
      });
      this.setData({ publishSettings: newSettings(), title: "", selectedFile: null, message: "已开始后台上传；可以离开本页。", error: false });
      this.syncPendingTasks();
      this.returnToLibrary();
    } catch (error) {
      void unlinkFile(filePath).catch(() => {});
      this.setData({ message: userFacingError(error, "后台上传任务建立失败"), error: true });
    } finally { this.setData({ busy: false }); }
  },
  retryUpload(event) {
    const id = String(event.currentTarget.dataset.id || "");
    if (id && uploadQueue.retry(id)) {
      this.syncPendingTasks();
      const task = [...this.data.pendingTasks, ...this.data.failedTasks].find(item => item.id === id);
      this.setData({ message: task?.publicationOnly ? "正在确认原文件的发布结果，无需重新上传。" : "已重新开始后台上传。", error: false });
    }
  },
  async cancelUpload(event) {
    if (!this.data.isHq || this._unloaded || !sameReader(this.data.session) || this._cancelConfirming || this.data.cancellingId) return;
    const id = String(event.currentTarget.dataset.id || "");
    const task = this.data.pendingTasks.find((item) => item.id === id);
    if (!task) return;
    this._cancelConfirming = true;
    const confirmed = await wxCall((resolve) => wx.showModal({
      title: "取消上传", content: `停止上传《${task.title}》？取消后不再自动续传，其余任务继续；已进入发布确认的资料可能已成功，已发布资料不会删除。`,
      confirmText: "取消上传", cancelText: "继续上传",
      success: (value) => resolve(Boolean(value.confirm)), fail: () => resolve(false)
    }));
    this._cancelConfirming = false;
    if (!confirmed || this._unloaded || !sameReader(this.data.session)) return;
    this.setData({ cancellingId: id });
    try {
      const cancelled = await uploadQueue.cancel(id);
      if (this._unloaded || !sameReader(this.data.session)) return;
      this.syncPendingTasks();
      if (!cancelled) {
        this.setData({ message: "任务已完成或状态已变化，正在刷新资料列表。", error: false });
        void this.loadMaterials({ background: true });
      }
    } catch (error) {
      if (!this._unloaded && sameReader(this.data.session)) this.setData({ message: userFacingError(error, "取消未成功，请重试"), error: true });
    } finally { if (!this._unloaded) this.setData({ cancellingId: "" }); }
  },
  async removeFailedUpload(event) {
    if (!this.data.isHq) return;
    const id = String(event.currentTarget.dataset.id || "");
    if (!this.data.failedTasks.some((task) => task.id === id)) return;
    const confirmed = await wxCall((resolve) => wx.showModal({
      title: "移除失败任务", content: "仅停止这条任务的重试，已发布资料不受影响。", confirmText: "移除",
      success: (value) => resolve(Boolean(value.confirm)), fail: () => resolve(false)
    }));
    if (!confirmed) return;
    const removed = await uploadQueue.dismissFailed(id);
    if (this._unloaded) return;
    this.syncPendingTasks();
    this.setData({ message: removed ? "失败任务已移除。" : "任务已继续上传，请稍后再操作。", error: !removed });
  },
  async openMaterial(event) {
    const id = String(event.currentTarget.dataset.id || "");
    if (!id || this.data.openingId || this.data.busy || this.data.materials.find((item) => item.id === id)?.status === "ARCHIVED") return;
    const row = this.data.materials.find(item => item.id === id);
    if (!row || row.status !== "PUBLISHED" || this.data.reader || this._visible === false || !sameReader(this.data.session)) return;
    if (row.kind === "VIDEO") {
      if (this.data.player?.id === id) return this.closeVideo();
      return this.openVideo(row);
    }
    const epoch = this._readEpoch = (this._readEpoch || 0) + 1;
    this.setData({ openingId: id, message: "正在打开全屏 PDF…", error: false });
    wx.showLoading({ title: "正在打开", mask: true });
    const owner = { ...this.data.session };
    let stage = "ACCESS";
    const assertCurrentReader = () => {
      if (this._unloaded || this._visible === false || this._readEpoch !== epoch || !sameReader(owner)) {
        const error = new Error("阅读已取消");
        error.code = "READER_CANCELLED";
        throw error;
      }
    };
    try {
      let material = this.data.materials.find((item) => item.id === id);
      if (!material) throw new Error("未找到培训资料");
      assertCurrentReader();
      // A local file is not permission: recheck publication and the current UID
      // before using it. The signed URL itself is never persisted or logged.
      const authorizeOnly = Boolean(materialCache.hasEntry?.(material));
      const [result, cachedPath] = await Promise.all([
        callStaff("getTrainingMaterialAccess", { materialId: id, authorizeOnly }),
        materialCache.find(material)
      ]);
      assertCurrentReader();
      if (!result.access?.material || (result.access.cacheAuthorized !== true && !/^https:\/\//.test(result.access.url))) {
        throw new Error("没有取得阅读权限");
      }
      let url = String(result.access?.url || "");
      let filePath = cachedPath;
      if (result.access?.material) {
        const latest = materialView(result.access.material);
        if (latest.id !== id || latest.kind !== "PDF" || latest.status !== "PUBLISHED") throw new Error("没有取得有效的资料信息");
        if (latest.bytes !== material.bytes || latest.publishedAt !== material.publishedAt || latest.createdAt !== material.createdAt) filePath = "";
        material = latest;
      }
      assertCurrentReader();
      const fromCache = Boolean(filePath);
      const readFreshFile = async () => {
        if (!/^https:\/\//.test(url)) {
          stage = "ACCESS";
          const fresh = await callStaff("getTrainingMaterialAccess", { materialId: id });
          assertCurrentReader();
          url = String(fresh.access?.url || "");
          if (!/^https:\/\//.test(url)) throw new Error("没有取得有效的临时阅读地址");
          if (!fresh.access?.material) throw new Error("没有取得有效的资料信息");
          {
            const latest = materialView(fresh.access.material);
            if (latest.id !== id || latest.kind !== "PDF" || latest.status !== "PUBLISHED") throw new Error("没有取得有效的资料信息");
            material = latest;
          }
        }
        stage = "DOWNLOAD";
        wx.showLoading({ title: "读取 PDF", mask: true });
        let lastProgress = -1;
        const downloaded = await wxCall((resolve, reject) => {
          this._downloadTask = wx.downloadFile({ url, timeout: 300000, success: resolve, fail: reject });
          this._downloadTask?.onProgressUpdate?.((progress) => {
            const percent = Number(progress?.progress);
            if (this._unloaded || !Number.isFinite(percent) || percent < 0 || percent > 100 || percent === lastProgress) return;
            try { assertCurrentReader(); } catch (_) { return; }
            lastProgress = percent;
            wx.showLoading({ title: `读取 PDF ${Math.floor(percent)}%`, mask: true });
          });
        });
        assertCurrentReader();
        this._downloadTask = null;
        if (Number(downloaded.statusCode) < 200 || Number(downloaded.statusCode) >= 300 || !downloaded.tempFilePath) {
          throw new Error("PDF 临时读取失败");
        }
        stage = "VALIDATE";
        const info = await fileInfo(downloaded.tempFilePath);
        assertCurrentReader();
        if (!Number.isSafeInteger(material.bytes) || material.bytes < 8 || material.bytes > MAX_PDF_BYTES || Number(info.size) !== material.bytes) throw new Error("PDF 文件不完整");
        // Only a byte-verified temporary file may be the fallback when local
        // cache storage is full/unavailable. Never open a partial transfer.
        return downloaded.tempFilePath;
      };
      const openFile = async (path) => {
        assertCurrentReader();
        stage = "OPEN";
        await this.protectCapture("PDF");
        assertCurrentReader();
        this.startMark("PDF", material.watermarkEnabled);
        try {
          await pdfReader.open(this, path, material, assertCurrentReader);
          assertCurrentReader();
          wx.hideLoading();
        } catch (error) {
          assertCurrentReader();
          this.stopMark("PDF");
          this.releaseCapture("PDF");
          throw error;
        }
      };
      if (!filePath) filePath = await readFreshFile();
      try { await openFile(filePath); }
      catch (error) {
        if (error.code === "READER_CANCELLED") throw error;
        await materialCache.invalidate(id);
        if (!fromCache) throw error;
        assertCurrentReader();
        filePath = await readFreshFile();
        try { await openFile(filePath); }
        catch (retryError) { assertCurrentReader(); await materialCache.invalidate(id); throw retryError; }
      }
      if (this._unloaded) return;
      assertCurrentReader();
      // Open the complete temporary file first. Copying a 100MB PDF
      // into private cache must not sit on the reader's critical path.
      if (!fromCache || filePath !== cachedPath) void materialCache.store(filePath, material).catch(() => {});
      this.setData({ message: "", error: false });
    } catch (error) {
      if (epoch !== this._readEpoch) return;
      this.stopMark("PDF");
      this.releaseCapture("PDF");
      wx.hideLoading();
      if (this._unloaded || error.code === "READER_CANCELLED") return;
      if (["NOT_FOUND", "FORBIDDEN"].includes(String(error.code || "").toUpperCase())) {
        await materialCache.invalidate(id);
        if (this._visible !== false && sameReader(owner)) void this.loadMaterials({ background: true });
      }
      if (!this._unloaded && epoch === this._readEpoch && sameReader(owner)) this.setData({ message: readingError(error, stage), error: true });
    } finally {
      if (epoch === this._readEpoch) {
        this._downloadTask = null;
        if (!this._unloaded) this.setData({ openingId: "" });
      }
    }
  },
  async archiveMaterial(event) {
    if (!this.data.isHq || this.data.busy || this.data.openingId || this._deleteConfirming || !sameReader(this.data.session)) return;
    const id = String(event.currentTarget.dataset.id || "");
    const material = this.data.materials.find((item) => item.id === id);
    if (!material) return;
    this._deleteConfirming = true;
    const confirmed = await wxCall((resolve) => wx.showModal({
      title: "删除资料",
      content: material.kind === "VIDEO" ? `确定删除《${material.title}》？云端视频和资料记录将一起删除，无法恢复。`
        : `确定删除《${material.title}》？云端 PDF 和资料记录将一起删除，无法恢复。`,
      confirmText: "删除",
      cancelText: "取消",
      success: (value) => resolve(Boolean(value.confirm)), fail: () => resolve(false)
    }));
    this._deleteConfirming = false;
    if (!confirmed || this._unloaded || !this.data.isHq || this.data.busy || !sameReader(this.data.session)) return;
    if (this.data.player?.id === id) this.closeVideo();
    this.setData({ busy: true, message: "正在删除资料…", error: false });
    try {
      const result = await callStaff("setTrainingMaterialStatus", { materialId: id, status: "ARCHIVED", confirmDeletion: true });
      if (this._unloaded || !sameReader(this.data.session)) return;
      if (result.material?.id !== id || result.material?.deleted !== true) throw new Error("删除结果未确认，请重试");
      if (material.kind !== "VIDEO") await materialCache.invalidate(id).catch(() => {});
      this._epoch = Number(this._epoch || 0) + 1;
      if (!this._unloaded) {
        const epoch = this._epoch;
        this.stopCovers();
        this.setData({ materials: this.data.materials.filter(item => item.id !== id), [`covers.m${id}`]: "",
          loading: false, message: "资料已删除。", error: false }, () => this.watchCovers(epoch));
      }
    } catch (error) {
      if (!this._unloaded) {
        await this.loadMaterials();
        this.setData({ message: userFacingError(error, "删除失败，请重试"), error: true });
      }
    } finally { if (!this._unloaded) this.setData({ busy: false }); }
  },
  back() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: "/pages/home/index" });
  }
});
