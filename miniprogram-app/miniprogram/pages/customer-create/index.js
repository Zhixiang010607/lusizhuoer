const { callFace } = require("../../services/api");
const { requireSession, getSelectedStore, setSelectedStore } = require("../../services/session");
const { businessToday } = require("../../services/query-tools");
const { prepareCustomerCapture } = require("../../services/customer-capture-photo");

function requestId() { return `mp_customer_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`.slice(0, 64); }
function businessStore(value) {
  value = value || {};
  return {
    id: String(value.storeId || value.id || ""),
    code: String(value.storeCode || value.code || ""),
    name: String(value.storeName || value.name || "")
  };
}

Page({
  data: {
    session: {}, store: {}, stores: [], storeLabels: ["请选择门店"], storeIndex: 0, loadingStores: false,
    name: "", birthDate: "", notes: "", today: businessToday(), consent: false, captureReady: false,
    busy: false, message: "", error: false
  },
  onLoad() {
    const session = requireSession(["store", "teacher"]);
    if (!session) return;
    this._unloaded = false;
    this.setData({ session, today: businessToday() });
    if (session.role === "store") {
      const store = getSelectedStore(session);
      if (!store || !store.id) return wx.reLaunch({ url: "/pages/home/index" });
      this.setData({ store: businessStore(store) });
      return;
    }
    this.loadTeacherStores();
  },
  onUnload() {
    this._unloaded = true;
    this._storeRequestEpoch = (this._storeRequestEpoch || 0) + 1;
  },
  sameOwner() {
    const current = requireSession(["store", "teacher"]);
    const original = this.data.session;
    return !this._unloaded && Boolean(current?.uid && current.uid === original.uid && current.role === original.role
      && (current.role === "store" ? current.storeId === original.storeId : current.teacherId === original.teacherId));
  },
  async loadTeacherStores() {
    const requestEpoch = (this._storeRequestEpoch || 0) + 1;
    this._storeRequestEpoch = requestEpoch;
    this.setData({ loadingStores: true, stores: [], storeLabels: ["请选择门店"], storeIndex: 0, store: {}, message: "", error: false });
    try {
      const result = await callFace("getTeacherBusinessContext");
      if (requestEpoch !== this._storeRequestEpoch || !this.sameOwner()) return;
      const teacherId = String(result.teacher?.teacherId || "");
      if (!teacherId || teacherId !== String(this.data.session.teacherId || "")) {
        throw new Error("当前老师身份未能确认，请退出并重新登录");
      }
      const stores = (result.stores || []).map(businessStore).filter((item) => item.id && item.name);
      this.setData({
        stores,
        storeLabels: ["请选择门店", ...stores.map((item) => item.name || "未命名门店")],
        message: stores.length ? "请先选择本次建立客户的门店" : "暂无可办理的活跃门店",
        error: !stores.length
      });
    } catch (error) {
      if (requestEpoch === this._storeRequestEpoch && this.sameOwner()) {
        this.setData({ stores: [], storeLabels: ["请选择门店"], storeIndex: 0, store: {}, message: error.message || "可办理门店读取失败", error: true });
      }
    } finally {
      if (requestEpoch === this._storeRequestEpoch && this.sameOwner()) this.setData({ loadingStores: false });
    }
  },
  selectStore(event) {
    if (this.data.session.role !== "teacher" || this.data.busy || this.data.loadingStores) return;
    const pickerIndex = Number(event.detail.value);
    if (!Number.isInteger(pickerIndex) || pickerIndex < 0 || pickerIndex > this.data.stores.length) return;
    const store = pickerIndex ? this.data.stores[pickerIndex - 1] : { id: "", code: "", name: "" };
    if (!store || (pickerIndex && !store.id) || store.id === String(this.data.store.id || "")) return;
    const camera = this.selectComponent("#customerCamera");
    if (camera) camera.reset();
    setSelectedStore(store, this.data.session);
    this._requestId = "";
    this.setData({
      store, storeIndex: pickerIndex,
      name: "", birthDate: "", notes: "", consent: false, captureReady: false,
      message: store.id ? `已选择 ${store.name}，请填写客户资料` : "请先选择本次建立客户的门店", error: false
    });
  },
  inputName(event) { if(this.data.busy || this._unloaded)return; this.setData({ name: event.detail.value }); this._requestId = ""; },
  inputBirthday(event) { if(this.data.busy || this._unloaded)return; this.setData({ birthDate: event.detail.value }); this._requestId = ""; },
  inputNotes(event) { if(this.data.busy || this._unloaded)return; this.setData({ notes: event.detail.value }); this._requestId = ""; },
  toggleConsent() { if(this.data.busy || this._unloaded)return; this.setData({ consent: !this.data.consent }); },
  captureChanged(event) { if(this.data.busy || this._unloaded)return; this.setData({ captureReady: event.detail.ready === true, consent: false, message: "", error: false }); this._requestId = ""; },
  async submit() {
    if (this.data.busy || !this.sameOwner()) return;
    if (!this.data.store.id) return this.setData({ message: "请先选择本次建立客户的门店", error: true });
    const name = String(this.data.name || "").trim();
    if (!name || !this.data.birthDate) return this.setData({ message: "姓名和生日必须填写", error: true });
    const camera = this.selectComponent("#customerCamera");
    if (camera?.data?.busy) return this.setData({ message: "照片正在处理，请稍后再提交", error: true });
    const capture = camera?.getCapture();
    if (capture && !this.data.consent) return this.setData({ message: "拍照建档前必须取得客户明确授权", error: true });
    const draft = { storeId: this.data.store.id, birthDate: this.data.birthDate,
      notes: String(this.data.notes || "").trim(), consent: Boolean(capture && this.data.consent) };
    const current = () => this.sameOwner() && this.data.store.id === draft.storeId;
    this._requestId = this._requestId || requestId();
    const clientRequestId = this._requestId;
    this.setData({ busy: true, message: capture ? "正在检查现场照片尺寸…" : "正在建立客户资料…", error: false });
    try {
      let prepared;
      if (capture) {
      prepared = await prepareCustomerCapture(capture, { getCanvas: () => new Promise((resolve, reject) => {
        this.createSelectorQuery().select("#customerPhotoCanvas").fields({ node: true }).exec((result) => {
          if (result && result[0] && result[0].node) resolve(result[0].node);
          else reject(new Error("照片缩放组件未就绪，请退出小程序后重试（P04）"));
        });
      }) });
      if (!current()) return;
      this.setData({ message: "正在由服务端检测照片质量与活体…" });
      await callFace("validateCapture", { storeId: draft.storeId, imageBase64: prepared.imageBase64 });
      if (!current()) return;
      this.setData({ message: "照片检测通过，正在建立人脸档案并写入客户资料…" });
      }
      const result = await callFace("registerCustomer", {
        ...draft, customerName: name,
        ...(prepared ? { imageBase64: prepared.imageBase64 } : {}), clientRequestId
      });
      if (!current()) return;
      const savedCustomer = result.customer || {};
      const code = String(savedCustomer.customerCode || "").trim();
      const facePersonId = String(savedCustomer.facePersonId || "").trim();
      const photoFileId = String(savedCustomer.photoFileId || "").trim();
      if (!code || (capture && (!facePersonId || !photoFileId))) {
        throw new Error("服务端未读回客户编号、人脸标识和照片引用，禁止显示创建成功");
      }
      camera?.reset();
      this.setData({ name: "", birthDate: "", notes: "", consent: false, captureReady: false, message: "客户已建立，正在打开客户主页…", error: false });
      this._requestId = "";
      wx.redirectTo({ url: `/pages/customer-detail/index?customerCode=${encodeURIComponent(code)}` });
    } catch (error) { if(current())this.setData({ message: error.message || "客户建立失败；不会显示半成品成功", error: true }); }
    finally { if(current())this.setData({ busy: false }); }
  }
});
