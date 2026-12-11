const { prepareVerificationCapture } = require("../../services/verification-capture-photo");

Component({
  properties: { allowSwitch: { type: Boolean, value: false }, title: { type: String, value: "现场拍照" } },
  data: { cameraPosition: "front", previewPath: "", captureReady: false, busy: false, message: "", error: false },
  lifetimes: { detached() { this._detached = true; this.clearCapture(); } },
  methods: {
    switchCamera() {
      if (!this.properties?.allowSwitch || this.data.busy || this._processing) return;
      this.reset();
      this.setData({ cameraPosition: this.data.cameraPosition === "front" ? "back" : "front" });
    },
    async takePhoto() {
      if (this._processing) return;
      this._processing = true;
      this.clearCapture();
      const epoch = this._captureEpoch;
      this.setData({ busy: true, captureReady: false, message: "正在打开摄像头…", error: false });
      this.triggerEvent("change", { ready: false });
      const current = () => !this._detached && this._captureEpoch === epoch;
      try {
        const chosen = await new Promise((resolve, reject) => wx.chooseMedia({
          count: 1, mediaType: ["image"], sourceType: ["camera"], sizeType: ["original"], camera: "front", ...(this.properties?.allowSwitch ? { camera: this.data.cameraPosition } : {}), success: resolve, fail: reject
        }));
        if (!current()) return;
        const originalPath = chosen.tempFiles?.[0]?.tempFilePath;
        if (!originalPath) throw new Error("摄像头没有返回照片，请重新拍摄");
        this.setData({ message: "正在处理现场照片分辨率与缩略图…" });
        const capture = await prepareVerificationCapture({ originalPath }, { getCanvas: () => new Promise((resolve, reject) => {
          if (!current()) return reject(new Error("本次拍照已取消"));
          this.createSelectorQuery().select("#verificationPhotoCanvas").fields({ node: true }).exec((result) => {
            if (current() && result?.[0]?.node) resolve(result[0].node);
            else reject(new Error("核销照片处理组件未就绪，请退出小程序后重试"));
          });
        }) });
        if (!current()) return;
        this._capture = capture;
        this.setData({ previewPath: capture.originalPath, captureReady: true,
          message: "照片已拍摄；提交前仍需由服务端完成质量、活体与人脸检查", error: false });
        this.triggerEvent("change", { ready: true });
      } catch (error) {
        if (!current()) return;
        const cancelled = /cancel/i.test(String(error?.errMsg || error?.message || ""));
        this._capture = null;
        this.setData({ previewPath: "", captureReady: false,
          message: cancelled ? "已取消拍照" : error.message || "拍照失败，请检查微信相机权限后重试", error: !cancelled });
        this.triggerEvent("change", { ready: false });
      } finally {
        this._processing = false;
        if (!this._detached) this.setData({ busy: false });
      }
    },
    clearCapture() { this._capture = null; this._captureEpoch = (this._captureEpoch || 0) + 1; },
    reset() {
      this.clearCapture();
      this.setData({ previewPath: "", captureReady: false, message: "", error: false });
      this.triggerEvent("change", { ready: false });
    },
    getCapture() { return this._capture ? { ...this._capture } : null; }
  }
});
