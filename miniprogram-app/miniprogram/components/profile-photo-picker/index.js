// Profile enrollment only. Clock-in/out and verification use their own camera-only components.
const { prepareCustomerCapture } = require("../../services/customer-capture-photo");

function chooseOne(album) {
  return new Promise((resolve, reject) => {
    const options = { count: 1, sizeType: ["original"], success: resolve, fail: reject };
    if (album && typeof wx.chooseImage === "function") {
      wx.chooseImage({ ...options, sourceType: ["album"] });
    } else {
      wx.chooseMedia({ ...options, mediaType: ["image"], ...(album
        ? { sourceType: ["album"] }
        : { sourceType: ["camera"], camera: "front" }) });
    }
  });
}

Component({
  properties: {
    title: { type: String, value: "本人正脸照" },
    locked: { type: Boolean, value: false }
  },
  data: { previewPath: "", busy: false, error: "" },
  lifetimes: {
    detached() { this._detached = true; this._capture = null; }
  },
  methods: {
    takePhoto() { return this.pick(false); },
    chooseAlbum() { return this.pick(true); },
    async pick(album) {
      if (this.properties.locked || this.data.busy || this._detached) return;
      this.setData({ busy: true, error: "" });
      this.triggerEvent("choosing", { busy: true });
      try {
        const result = await chooseOne(album);
        if (this._detached || this.properties.locked) return;
        const file = result.tempFiles?.[0];
        const originalPath = result.tempFilePaths?.[0] || file?.tempFilePath || file?.path;
        if (!originalPath) throw new Error("NO_PHOTO");
        // Normalize locally. Only the parent page can submit after explicit consent.
        const prepared = await prepareCustomerCapture({ originalPath }, {
          getCanvas: () => new Promise(resolve => {
            this.createSelectorQuery().select("#profileCanvas").fields({ node: true })
              .exec(rows => resolve(rows?.[0]?.node));
          })
        });
        if (this._detached || this.properties.locked) return;
        this._capture = prepared;
        this.setData({ previewPath: prepared.originalPath });
        this.triggerEvent("change", { ready: true });
      } catch (e) {
        if (this._detached || /cancel/i.test(String(e?.errMsg || e?.message))) return;
        const error = e.photoCode ? `照片处理失败，请重新选择或拍摄（${e.photoCode}）`
          : album ? "无法读取照片，请检查相册权限或重新选择" : "无法拍照，请检查相机权限后重试";
        this.setData({ error });
      } finally {
        if (!this._detached) {
          this.setData({ busy: false });
          this.triggerEvent("choosing", { busy: false });
        }
      }
    },
    getCapture() { return this.data.busy ? null : this._capture || null; },
    clearPreview() {
      if (!this.data.busy && !this.properties.locked) this.reset();
    },
    reset() {
      this._capture = null;
      this.setData({ previewPath: "", error: "" });
      this.triggerEvent("change", { ready: false });
    }
  }
});
