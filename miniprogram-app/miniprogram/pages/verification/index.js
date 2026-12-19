const { callFace } = require("../../services/api");
const { readSession, requireSession, getSelectedStore, setSelectedStore } = require("../../services/session");
const submission = require("../../services/submission");
const {
  BleVerificationSession,
  readProgress: readBleProgress,
  saveProgress: saveBleProgress,
  clearProgress: clearBleProgress,
  retryFinalization,
  verificationStoreId,
  errorFeedback
} = require("../../services/ble-verification");

function teacher(value = {}) {
  const teacherName = String(value.teacherName || "");
  const teacherPhone = String(value.teacherPhone || "");
  return {
    teacherId: String(value.teacherId || ""), teacherCode: String(value.teacherCode || ""),
    teacherName, teacherPhone, displayName: teacherName + (teacherPhone ? ` · ${teacherPhone}` : "")
  };
}
function businessStore(value) {
  value = value || {};
  return {
    id: String(value.storeId || value.id || ""),
    code: String(value.storeCode || value.code || ""),
    name: String(value.storeName || value.name || "")
  };
}
function product(value) {
  return {
    productId: String(value.productId || ""), productCode: String(value.productCode || ""), productName: String(value.productName || ""),
    remainingCount: Number(value.remainingCount || 0), availableCount: Number(value.availableCount || 0)
  };
}
function submittedOrderHint(session, experience, supplement = false) {
  if (session && session.role === "teacher") {
    return supplement
      ? "请等待总部审核，审核通过后可在本人核销明细中打开"
      : `请返回“我的工作台”，在“本人业务明细”的“${experience ? '体验' : '核销'}”分类中打开`;
  }
  return supplement ? "请等待总部审核，审核通过后可从核销查询进入" : "请从核销查询进入";
}

function orderUrl(experience, supplement, result, intent = {}) {
  const recordId = String(result.verificationId || "");
  const recordCode = String(result.verificationCode || "");
  if (!recordId || !recordCode) return "";
  const category = supplement ? "SUPPLEMENT" : experience ? "EXPERIENCE" : "VERIFICATION";
  const acknowledgement = intent.clientRequestId ? `&submissionClientRequestId=${encodeURIComponent(intent.clientRequestId)}` : "";
  const acknowledgementType = supplement ? "&submissionRecordType=SUPPLEMENT" : "";
  return `/pages/order-detail/index?type=verification&category=${category}&recordId=${encodeURIComponent(recordId)}&recordCode=${encodeURIComponent(recordCode)}${acknowledgement}${acknowledgementType}`;
}

function isTerminalBleFinalizationError(error) {
  return [
    "BLE_AUTHORIZATION_EXPIRED",
    "BLE_AUTHORIZATION_NOT_ACTIVE",
    "BLE_AUTHORIZATION_NOT_FOUND"
  ].includes(String(error?.code || ""));
}

Page({
  data: {
    session: {}, store: {}, stores: [], storeLabels: ["请选择门店"], storeIndex: 0, loadingStores: false,
    experience: false, directExperience: false, directReceipt: null, supplement: false, customer: null, teachers: [], teacherLabels: [], teacherIndex: -1, selectedTeacher: null, teacherOptionsReady: false, teacherReady: false,
    products: [], productLabels: [], productIndex: -1, selectedProduct: null, unitCount: "", unitCountMax: 0, unitCountValid: false, note: "", captureReady: false, faceVerified: false,
    faceRequestId: "", faceEvidenceToken: "", faceMessage: "", faceError: false, loadingOptions: false, verifying: false,
    busy: false, locked: false, recovering: false, ready: false, message: "", error: false,
    qualification: null, qualificationActive: false, qualificationSeconds: 0,
    bleWindowVisible: false, bleRunning: false, bleAuthorizationSent: false,
    blePermanentlyClosed: false, bleStage: "", bleStatusMessage: "",
    bleErrorTitle: "", bleErrorCode: "", bleErrorAdvice: "", bleErrorDetail: "", bleReceiveDiagnostic: ""
  },
  onLoad(options) {
    this._bleStartGuard = false;
    this._bleStartEpoch = 0;
    const session = requireSession(["store", "teacher"]);
    if (!session) return;
    const mode = String(options.mode || "NORMAL").toUpperCase();
    const experience = mode === "EXPERIENCE";
    const supplement = mode === "SUPPLEMENT";
    if (experience && session.role !== "teacher") {
      wx.showModal({ title: "无权办理", content: "体验核销只能由老师账号赠送。", showCancel: false, complete: () => wx.reLaunch({ url: "/pages/home/index" }) });
      return;
    }
    this.setData({ session, experience, supplement });
    if (session.role === "store") {
      const store = getSelectedStore(session);
      if (!store || !store.id) return wx.reLaunch({ url: "/pages/home/index" });
      this.setData({ store: businessStore(store) });
      this.loadTeachers();
    } else {
      this.loadTeacherStores();
    }
    if (supplement && submission.read("SUPPLEMENT")) {
      this.setData({ locked: true, message: "检测到上一次补录核销申请尚未确认，正在核对原申请。" });
      this.recoverSupplementPending();
      return;
    }
    const bleProgress = supplement ? null : readBleProgress();
    if (bleProgress?.deviceResult && Number(bleProgress.deviceResult.status) === 2) {
      this.setData({ locked: true, blePermanentlyClosed: true, message: "设备已进入工作状态，正在恢复核销工单；禁止再次扫码。" });
      this.recoverPending();
    } else if (submission.read("VERIFICATION")) {
      this.setData({ locked: true, message: "检测到上一次核销尚未确认，已禁止再次扣减。" });
      this.recoverPending();
    }
  },
  onUnload() {
    this._unloaded = true;
    this._businessTeacher = null;
    this._bleStartEpoch = (this._bleStartEpoch || 0) + 1;
    this._bleStartGuard = false;
    this._storeRequestEpoch = (this._storeRequestEpoch || 0) + 1;
    this._teacherRequestEpoch = (this._teacherRequestEpoch || 0) + 1;
    this._productRequestEpoch = (this._productRequestEpoch || 0) + 1;
    this._faceRequestEpoch = (this._faceRequestEpoch || 0) + 1;
    if (this._qualificationTimer) clearInterval(this._qualificationTimer);
    if (this._bleSession && !this.data.blePermanentlyClosed) this._bleSession.cancel();
  },
  preventTouchMove() {},
  async loadTeacherStores() {
    const requestEpoch = (this._storeRequestEpoch || 0) + 1;
    this._storeRequestEpoch = requestEpoch;
    this._businessTeacher = null;
    this.setData({ loadingStores: true, stores: [], storeLabels: ["请选择门店"], storeIndex: 0, store: {},
      selectedTeacher: null, teacherOptionsReady: false, teacherReady: false, ready: false, message: "", error: false });
    try {
      const result = await callFace("getTeacherBusinessContext");
      if (requestEpoch !== this._storeRequestEpoch) return;
      const mine = teacher(result.teacher || {});
      if (!mine.teacherId || mine.teacherId !== String(this.data.session.teacherId || "")) {
        throw new Error("当前老师身份未能确认，请退出并重新登录");
      }
      this._businessTeacher = mine;
      const stores = (result.stores || []).map(businessStore).filter((item) => item.id && item.name);
      this.setData({
        stores,
        storeLabels: ["请选择门店", ...stores.map((item) => item.name || "未命名门店")],
        ...(!this.data.locked ? {
          message: stores.length ? "请先选择本次核销的发生门店" : "暂无可办理的活跃门店",
          error: !stores.length
        } : {})
      });
    } catch (error) {
      if (requestEpoch === this._storeRequestEpoch) {
        this.setData({
          stores: [], storeLabels: ["请选择门店"], storeIndex: 0, store: {},
          ...(!this.data.locked ? { message: error.message || "可办理门店读取失败", error: true } : {})
        });
      }
    } finally {
      if (requestEpoch === this._storeRequestEpoch) this.setData({ loadingStores: false });
    }
  },
  selectStore(event) {
    if (this.data.session.role !== "teacher" || this.data.busy || this.data.locked || this.data.loadingStores || this.data.verifying || this.data.bleRunning || (this.data.qualificationActive && this.data.bleAuthorizationSent)) return;
    const pickerIndex = Number(event.detail.value);
    if (!Number.isInteger(pickerIndex) || pickerIndex < 0 || pickerIndex > this.data.stores.length) return;
    const store = pickerIndex ? this.data.stores[pickerIndex - 1] : { id: "", code: "", name: "" };
    if (!store || (pickerIndex && !store.id) || store.id === String(this.data.store.id || "")) return;
    this.abandonReversibleQualification();
    const camera = this.selectComponent("#verificationCamera");
    if (camera) camera.reset();
    setSelectedStore(store, this.data.session);
    this._teacherRequestEpoch = (this._teacherRequestEpoch || 0) + 1;
    this._productRequestEpoch = (this._productRequestEpoch || 0) + 1;
    this._faceRequestEpoch = (this._faceRequestEpoch || 0) + 1;
    this.setData({
      store, storeIndex: pickerIndex, directExperience: false,
      customer: null,
      teachers: [], teacherLabels: [], teacherIndex: -1, selectedTeacher: null, teacherOptionsReady: false, teacherReady: false,
      products: [], productLabels: [], productIndex: -1, selectedProduct: null, unitCount: "", unitCountMax: 0, unitCountValid: false,
      note: "", captureReady: false, faceVerified: false, faceRequestId: "", faceEvidenceToken: "",
      faceMessage: "", faceError: false, loadingOptions: false, verifying: false, ready: false,
      message: store.id ? `已选择 ${store.name}，请确认客户` : "请先选择本次业务的门店", error: false
    });
    if (store.id) this.loadTeachers();
  },
  customerChanged() {
    if (this.data.directExperience && (this.data.busy || this.data.locked)) return;
    if (this.data.qualificationActive && this.data.bleAuthorizationSent) return;
    this.abandonReversibleQualification();
    this.setData({ customer: null, directExperience: false, message: "", error: false });
    this.resetBusinessSelection({ resetTeacher: this.data.session.role === "store", clearNote: true });
  },
  async customerConfirmed(event) {
    if (this.data.directExperience && (this.data.busy || this.data.locked)) return;
    if (this.data.qualificationActive && this.data.bleAuthorizationSent) return;
    this.abandonReversibleQualification();
    this.setData({ customer: event.detail.customer, directExperience: false, message: `已确认 ${event.detail.customer.customerName}`, error: false });
    this.resetBusinessSelection({ resetTeacher: this.data.session.role === "store", clearNote: true });
    await this.loadProducts();
    if (this.data.session.role === "teacher" && this.data.teacherOptionsReady && !this.data.selectedTeacher) {
      this.setData({ message: "当前老师身份尚未确认，请重新进入办理页面", error: true });
    }
  },
  async loadTeachers() {
    const storeId = String(this.data.store.id || "");
    if (!storeId) return;
    const requestEpoch = (this._teacherRequestEpoch || 0) + 1;
    this._teacherRequestEpoch = requestEpoch;
    this.setData({ teacherOptionsReady: false });
    if (this.data.session.role === "teacher") {
      const mine = this._businessTeacher;
      const confirmed = Boolean(mine && mine.teacherId === String(this.data.session.teacherId || ""));
      this.setData({
        teachers: confirmed ? [mine] : [], teacherLabels: confirmed ? [mine.displayName] : [],
        selectedTeacher: confirmed ? mine : null, teacherIndex: confirmed ? 0 : -1,
        teacherOptionsReady: true,
        ...(!confirmed ? { message: "当前老师身份尚未确认，请重新进入办理页面", error: true } : {})
      });
      if (confirmed && this.data.customer && this.data.experience) await this.loadProducts();
      this.syncReady();
      return;
    }
    try {
      const result = await callFace("listActiveTeachers", { storeId });
      if (requestEpoch !== this._teacherRequestEpoch || String(this.data.store.id || "") !== storeId) return;
      const activeTeachers = (result.teachers || []).map(teacher).filter((item) => item.teacherId);
      const values = [{ teacherId: "", teacherCode: "", teacherName: "不指定业务老师", teacherPhone: "", displayName: "不指定业务老师" }, ...activeTeachers];
      const mineIndex = 0;
      const mine = values[0];
      this.setData({
        teachers: values,
        teacherLabels: values.map((item) => item.displayName),
        selectedTeacher: mine,
        teacherIndex: mineIndex,
        teacherOptionsReady: true
      });
      if (this.data.customer && this.data.experience) await this.loadProducts();
      this.syncReady();
    } catch (error) {
      if (requestEpoch === this._teacherRequestEpoch && String(this.data.store.id || "") === storeId) {
        const storeBlank = [{ teacherId: "", teacherCode: "", teacherName: "不指定业务老师", teacherPhone: "", displayName: "不指定业务老师" }];
        this.setData({
          teachers: storeBlank,
          teacherLabels: storeBlank.map((item) => item.teacherName),
          teacherIndex: storeBlank.length ? 0 : -1,
          selectedTeacher: storeBlank[0] || null,
          teacherOptionsReady: true,
          message: error.message || "老师列表读取失败；仍可不指定老师办理",
          error: true
        });
        this.syncReady();
      }
    }
  },
  async loadProducts() {
    if (!this.data.customer || (this.data.experience && !this.data.selectedTeacher)) return;
    const experience = this.data.experience;
    const storeId = String(this.data.store.id || "");
    const customerCode = String(this.data.customer.customerCode || "");
    const teacherId = String(this.data.selectedTeacher?.teacherId || "");
    const requestEpoch = (this._productRequestEpoch || 0) + 1;
    this._productRequestEpoch = requestEpoch;
    this.setData({ loadingOptions: true, products: [], productLabels: [], selectedProduct: null, productIndex: -1, unitCount: "", unitCountMax: 0, unitCountValid: false });
    this.resetFace();
    try {
      const result = experience
        ? await callFace("getTeacherExperienceEntitlements", { storeId, teacherId })
        : await callFace("getCustomerProductBalances", { storeId, customerCode });
      if (!this.isCurrentProductRequest(requestEpoch, customerCode, teacherId, experience)) return;
      const source = experience ? (result.entitlements || []) : (result.balances || []);
      const values = source.map(product).filter((item) => item.productId && (experience ? item.availableCount > 0 : item.remainingCount > 0));
      this.setData({
        products: values,
        productLabels: values.map((item) => `${item.productName}（${experience ? '老师可用' : '客户剩余'} ${experience ? item.availableCount : item.remainingCount} 次）`)
      });
    } catch (error) {
      if (this.isCurrentProductRequest(requestEpoch, customerCode, teacherId, experience)) {
        this.setData({ message: error.message || (experience ? "当前老师体验额度读取失败" : "该客户可核销余额读取失败"), error: true });
      }
    } finally {
      if (this.isCurrentProductRequest(requestEpoch, customerCode, teacherId, experience)) {
        this.setData({ loadingOptions: false });
        this.syncReady();
      }
    }
  },
  isCurrentProductRequest(requestEpoch, customerCode, teacherId, experience) {
    return requestEpoch === this._productRequestEpoch
      && this.data.experience === experience
      && String(this.data.customer?.customerCode || "") === customerCode
      && (!experience || String(this.data.selectedTeacher?.teacherId || "") === teacherId);
  },
  selectTeacher(event) {
    if (this.data.qualificationActive) return;
    const index = Number(event.detail.value);
    this.setData({ teacherIndex: index, selectedTeacher: this.data.teachers[index] || null });
    if (this.data.experience) {
      this.resetBusinessSelection();
      if (this.data.customer && this.data.selectedTeacher) this.loadProducts();
    } else {
      this.resetFace();
      this.syncReady();
    }
  },
  selectProduct(event) {
    if (this.data.qualificationActive) return;
    const index = Number(event.detail.value);
    const selectedProduct = this.data.products[index] || null;
    const available = selectedProduct
      ? Number(this.data.experience ? selectedProduct.availableCount : selectedProduct.remainingCount)
      : 0;
    this.setData({
      productIndex: index,
      selectedProduct,
      unitCount: "",
      unitCountMax: Math.min(9, Math.max(0, Math.trunc(available))),
      unitCountValid: false
    });
    this.resetFace();
    this.syncReady();
  },
  inputUnitCount(event) {
    if (this.data.qualificationActive) return;
    const value = String(event.detail.value || "").replace(/\D/g, "").slice(0, 3);
    this._faceRequestEpoch = (this._faceRequestEpoch || 0) + 1;
    this.setData({
      unitCount: value,
      unitCountValid: false,
      faceVerified: false,
      faceRequestId: "",
      faceEvidenceToken: "",
      faceMessage: "",
      faceError: false,
      verifying: false,
      ready: false
    });
    this.syncReady();
  },
  inputNote(event) {
    if (!this.data.qualificationActive) this.setData({ note: event.detail.value });
  },
  captureChanged(event) {
    if (this.data.qualificationActive) return;
    this.setData({ captureReady: event.detail.ready === true });
    this.resetFace(false);
  },
  resetBusinessSelection({ resetTeacher = false, clearNote = false } = {}) {
    this._productRequestEpoch = (this._productRequestEpoch || 0) + 1;
    this.setData({
      products: [], productLabels: [], productIndex: -1, selectedProduct: null, unitCount: "", unitCountMax: 0, unitCountValid: false,
      loadingOptions: false, ready: false,
      ...(clearNote ? { note: "" } : {}),
      ...(resetTeacher ? (() => {
        const blankIndex = this.data.teachers.findIndex((item) => !item.teacherId);
        return { teacherIndex: blankIndex, selectedTeacher: blankIndex >= 0 ? this.data.teachers[blankIndex] : null };
      })() : {})
    });
    this.resetFace();
  },
  resetFace(resetCamera = true) {
    this._faceRequestEpoch = (this._faceRequestEpoch || 0) + 1;
    if (resetCamera) {
      const camera = this.selectComponent("#verificationCamera");
      if (camera) camera.reset();
    }
    this.setData({
      faceVerified: false, faceRequestId: "", faceEvidenceToken: "", faceMessage: "", faceError: false,
      verifying: false, ready: false,
      ...(resetCamera ? { captureReady: false } : {})
    });
    this.syncReady();
  },
  async verifyFace() {
    if (!this.data.experience && this.data.customer?.hasProfilePhoto === false) return this.setData({ faceMessage: "该客户尚未录入照片，请先在客户主页拍照补录，再办理正常核销。", faceError: true });
    if (this.data.verifying) return;
    const capture = this.selectComponent("#verificationCamera").getCapture();
    const unitCount = Number(this.data.unitCount);
    if (!capture || !this.data.customer || !this.data.selectedProduct || !this.data.teacherReady
        || !Number.isInteger(unitCount) || unitCount < 1 || unitCount > Number(this.data.unitCountMax || 0)) return;
    const identity = {
      customerCode: String(this.data.customer.customerCode || ""),
      productId: String(this.data.selectedProduct?.productId || ""),
      teacherId: String(this.data.selectedTeacher?.teacherId || ""),
      unitCount
    };
    const requestEpoch = (this._faceRequestEpoch || 0) + 1;
    this._faceRequestEpoch = requestEpoch;
    this.setData({ verifying: true, faceVerified: false, faceMessage: "正在由服务端完成客户 1:1 人脸与活体验证…", faceError: false });
    try {
      const result = await callFace("verifyCustomerFace", {
        storeId: this.data.store.id, customerCode: identity.customerCode, imageBase64: capture.imageBase64,
        thumbnailBase64: capture.thumbnailBase64, imageWidth: capture.imageWidth, imageHeight: capture.imageHeight
      });
      if (!this.isCurrentFaceRequest(requestEpoch, identity)) return;
      const token = String(result.faceEvidenceToken || "");
      const requestId = String(result.requestId || "");
      if (!result.matched || !requestId || !/^[0-9a-f]{48}$/.test(token)) throw new Error("客户人脸验证或现场照片凭证不完整，禁止核销");
      this.setData({ faceVerified: true, faceRequestId: requestId, faceEvidenceToken: token, faceMessage: `客户 1:1 人脸验证通过（${Number(result.score || 0)} 分）`, faceError: false });
    } catch (error) {
      if (this.isCurrentFaceRequest(requestEpoch, identity)) {
        this.setData({ faceVerified: false, faceRequestId: "", faceEvidenceToken: "", faceMessage: error.message || "人脸验证未通过", faceError: true });
      }
    } finally {
      if (this.isCurrentFaceRequest(requestEpoch, identity)) {
        this.setData({ verifying: false });
        this.syncReady();
      }
    }
  },
  isCurrentFaceRequest(requestEpoch, identity) {
    return requestEpoch === this._faceRequestEpoch
      && String(this.data.customer?.customerCode || "") === identity.customerCode
      && String(this.data.selectedProduct?.productId || "") === identity.productId
      && String(this.data.selectedTeacher?.teacherId || "") === identity.teacherId
      && Number(this.data.unitCount) === identity.unitCount;
  },
  syncReady() {
    const unitCount = Number(this.data.unitCount);
    const countReady = Number.isInteger(unitCount) && unitCount >= 1 && unitCount <= Number(this.data.unitCountMax || 0);
    const teacherReady = this.data.session.role === "store"
      ? this.data.teacherOptionsReady
      : Boolean(this.data.selectedTeacher?.teacherId);
    this.setData({
      unitCountValid: countReady,
      teacherReady,
      ready: Boolean(this.data.store.id && this.data.customer && this.data.selectedProduct && teacherReady && countReady
        && (this.data.supplement || this.data.experience || (this.data.faceVerified && this.data.faceRequestId && this.data.faceEvidenceToken))
        && !this.data.locked && !this.data.qualificationActive)
    });
  },
  chooseExperienceMode(event) {
    if (!this.data.experience || this.data.session.role !== "teacher" || this.data.busy || this.data.locked
        || this.data.qualificationActive || this.data.bleRunning || this.data.bleAuthorizationSent || this.data.blePermanentlyClosed) return;
    const mode = event.currentTarget.dataset.mode;
    if (mode !== "DIRECT" && mode !== "SCAN") return;
    this.setData({ directExperience: mode === "DIRECT", message: "", error: false });
  },
  directCallerCurrent() {
    const session = readSession();
    return !this._unloaded && session?.role === "teacher" && session.uid === this.data.session.uid
      && String(session.teacherId) === String(this.data.session.teacherId);
  },
  async submitDirectExperience() {
    const data = this.data;
    if (!data.experience || !data.directExperience || data.supplement || data.busy || data.locked || !data.ready
        || data.qualificationActive || data.bleRunning || data.bleAuthorizationSent || data.blePermanentlyClosed) return;
    if (!data.store?.id || !data.customer?.customerCode || !data.selectedProduct?.productId) return;
    if (!this.directCallerCurrent() || String(data.session.teacherId) !== String(data.selectedTeacher?.teacherId)) {
      return this.setData({ ready: false, message: "老师身份已变更，请重新进入体验核销。", error: true });
    }
    const unitCount = Number(data.unitCount);
    if (!Number.isInteger(unitCount) || unitCount < 1 || !(unitCount <= Math.min(9, data.unitCountMax))) return;
    const identity = {
      storeId: data.store.id, customerCode: data.customer.customerCode, productId: data.selectedProduct.productId,
      teacherId: String(data.session.teacherId), unitCount, message: String(data.note || "").trim(),
      verificationType: "EXPERIENCE", experienceMode: "DIRECT"
    };
    let intent;
    try {
      if (submission.read("VERIFICATION") || readBleProgress()) {
        return this.setData({ locked: true, message: "请先完成上次核销，当前未提交。", error: true });
      }
      intent = submission.begin("VERIFICATION", identity);
      if (!intent.clientRequestId.startsWith("dx:")) throw new Error("核销编号无效");
    } catch (_) {
      return this.setData({ locked: true, message: "无法确认核销编号，本次未提交，请重新进入。", error: true });
    }
    this.setData({ busy: true, ready: false, message: "", error: false });
    let reason = "";
    try {
      const result = await callFace("createDirectExperience", { ...identity, clientRequestId: intent.clientRequestId });
      if (this.finishDirectExperience(intent, result, identity)) return;
    } catch (error) {
      if (["DIRECT_QUOTA", "DIRECT_CUSTOMER", "DIRECT_PRODUCT", "DIRECT_STORE", "DIRECT_FORBIDDEN"].includes(error.code)) {
        reason = error.message;
      }
    } finally {
      if (!this._unloaded) this.setData({ busy: false });
    }
    if (this.directCallerCurrent()) await this.resolveDirectExperience(intent, reason);
  },
  finishDirectExperience(intent, result, submitted) {
    if (!this.directCallerCurrent() || submission.read("VERIFICATION")?.clientRequestId !== intent.clientRequestId) return true;
    if (result?.clientRequestId !== intent.clientRequestId || result.complete !== true || result.recordStatus !== "APPROVED"
        || result.experienceMode !== "DIRECT" || result.verificationType !== "EXPERIENCE"
        || !result.verificationId || !result.verificationCode) return false;
    if (submitted && result.unitCount !== submitted.unitCount) return false;
    const saved = submission.confirm("VERIFICATION", result.verificationId);
    this.setData({ locked: true, ready: false, message: "体验核销已完成。", error: false });
    if (submitted) {
      this._directOrder = { result, saved };
      this.setData({ directReceipt: {
        store: this.data.store.name, customer: this.data.customer.customerName, project: this.data.selectedProduct.productName,
        units: result.unitCount, remaining: result.availableAfterCount
      } });
    } else {
      this.openSubmittedOrder(result, saved);
    }
    return true;
  },
  openDirectOrder() {
    const order = this._directOrder;
    if (!order || !this.directCallerCurrent()) return;
    this._directOrder = null;
    this.setData({ directReceipt: null });
    this.openSubmittedOrder(order.result, order.saved);
  },
  async resolveDirectExperience(intent, reason = "") {
    if (this.data.recovering || !this.directCallerCurrent()) return;
    this.setData({ locked: true, recovering: true, ready: false, message: "正在确认原体验核销结果…", error: false });
    try {
      const result = await callFace("resolveDirectExperience", { clientRequestId: intent.clientRequestId, storeId: intent.storeId });
      if (this.finishDirectExperience(intent, result)) return;
      if (result?.clientRequestId === intent.clientRequestId && result.closed === true && !result.verificationId
          && submission.read("VERIFICATION")?.state !== "CONFIRMED") {
        submission.clear("VERIFICATION");
        this.setData({ locked: false, customer: null, directExperience: false, note: "",
          message: (reason || "上次核销未完成。") + "本次未扣次，请重新选择客户。", error: true });
        this.resetBusinessSelection({ clearNote: true });
        return;
      }
      throw new Error("incomplete");
    } catch (_) {
      if (this.directCallerCurrent()) this.setData({ locked: true, message: "暂时无法确认体验核销结果，请勿重复提交，稍后再试。", error: true });
    } finally {
      if (!this._unloaded) this.setData({ recovering: false });
    }
  },
  async submit() {
    if (this.data.busy || this.data.qualificationActive || !this.data.ready) return;
    if (this.data.supplement) return this.submitSupplement();
    if (this.data.experience && this.data.directExperience) return this.submitDirectExperience();
    const unitCount = Number(this.data.unitCount);
    if (!Number.isInteger(unitCount) || unitCount < 1 || unitCount > Number(this.data.unitCountMax || 0)) {
      return this.setData({ message: `核销次数必须由办理人员填写，并且是 1 至 ${this.data.unitCountMax || 0} 的整数`, error: true });
    }
    const identity = {
      storeId: this.data.store.id, customerCode: this.data.customer.customerCode, productId: this.data.selectedProduct.productId,
      unitCount, teacherId: String(this.data.selectedTeacher?.teacherId || ""), verificationType: this.data.experience ? "EXPERIENCE" : "NORMAL", message: String(this.data.note || "").trim()
    };
    let intent;
    try { intent = submission.begin("VERIFICATION", identity); }
    catch (error) { return this.setData({ locked: true, message: error.message, error: true }); }
    this.setData({ busy: true, message: "正在准备设备核销，本次尚未扣次。", error: false });
    try {
      const qualification = await callFace("createVerificationBleQualification", {
        ...identity, ...(this.data.experience ? { experienceNoFace: true } : {}), faceRequestId: this.data.faceRequestId, faceEvidenceToken: this.data.faceEvidenceToken, clientRequestId: intent.clientRequestId
      });
      if (!qualification || typeof qualification !== "object") {
        throw Object.assign(new Error("设备资格返回为空，本次没有扣次。"), { code: "BLE_QUALIFICATION_INCOMPLETE" });
      }
      if (qualification.complete && qualification.verificationId) {
        return this.showRecovered(qualification);
      }
      const validSeconds = Number(qualification.validSeconds || 0);
      if (!qualification.qualificationToken || !Number.isInteger(validSeconds) || validSeconds < 1 || validSeconds > 90
        || (this.data.experience ? qualification.experienceNoFace !== true : (!qualification.faceRequestId || String(qualification.faceRequestId) !== String(this.data.faceRequestId)))
        || Number(qualification.unitCount) !== unitCount) {
        throw Object.assign(new Error("服务端没有返回完整的 BLE 核销资格，本次没有扣次。"), { code: "BLE_QUALIFICATION_INCOMPLETE" });
      }
      saveBleProgress({
        state: "QUALIFIED",
        irreversible: false,
        clientRequestId: intent.clientRequestId,
        storeId: verificationStoreId(intent.storeId),
        qualificationToken: qualification.qualificationToken,
        qualificationExpiresAt: qualification.expiresAt,
        qualification
      });
      this.activateQualification(qualification, true);
    } catch (error) {
      if (error.submissionUncertain) {
        submission.markUncertain("VERIFICATION");
        this.setData({ locked: true, message: "设备资格响应中断，正在核对原请求；请勿重新拍照提交。", error: true });
        await this.recoverPending();
      } else {
        submission.clear("VERIFICATION");
        if (["FACE_PHOTO_EVIDENCE_REQUIRED", "FACE_PHOTO_EVIDENCE_INVALID"].includes(error.code)) this.resetFace();
        const feedback = errorFeedback(error);
        this.setData({ locked: false, message: feedback.message, error: true });
      }
    } finally { this.setData({ busy: false }); this.syncReady(); }
  },
  async submitSupplement() {
    if (this.data.busy || !this.data.ready) return;
    const unitCount = Number(this.data.unitCount);
    if (!Number.isInteger(unitCount) || unitCount < 1 || unitCount > Number(this.data.unitCountMax || 0)) {
      return this.setData({ message: `核销次数必须由办理人员填写，并且是 1 至 ${this.data.unitCountMax || 0} 的整数`, error: true });
    }
    const identity = {
      storeId: this.data.store.id,
      customerCode: this.data.customer.customerCode,
      productId: this.data.selectedProduct.productId,
      unitCount,
      teacherId: String(this.data.selectedTeacher?.teacherId || ""),
      verificationType: "SUPPLEMENT",
      message: String(this.data.note || "").trim()
    };
    let intent;
    try { intent = submission.begin("SUPPLEMENT", identity); }
    catch (error) { return this.setData({ locked: true, message: error.message, error: true }); }
    this.setData({ busy: true, message: "正在提交总部审核；审核通过前不会扣减次数。", error: false });
    try {
      const result = await callFace("createSupplementVerificationApplication", {
        ...identity,
        clientRequestId: intent.clientRequestId
      });
      if (!result?.verificationId || !result?.verificationCode || String(result.recordStatus || "") !== "PENDING") {
        throw Object.assign(new Error("服务端没有返回完整的待审核核销单。"), { code: "SUPPLEMENT_CREATE_INCOMPLETE" });
      }
      const confirmedIntent = submission.confirm("SUPPLEMENT", result.verificationId);
      this.setData({ locked: false, message: `核销申请 ${result.verificationCode} 已提交总部审核，当前未扣次。`, error: false });
      this.openSubmittedOrder(result, confirmedIntent);
    } catch (error) {
      if (error.submissionUncertain) {
        submission.markUncertain("SUPPLEMENT");
        this.setData({ locked: true, message: "申请响应中断，正在核对原申请；禁止重复提交。", error: true });
        await this.recoverSupplementPending();
      } else {
        submission.clear("SUPPLEMENT");
        this.setData({ locked: false, message: error.message || "补录核销申请提交失败", error: true });
      }
    } finally {
      this.setData({ busy: false });
      this.syncReady();
    }
  },
  activateQualification(qualification, openWindow = false, authorizationOverride = null) {
    const seconds = Number(qualification?.validSeconds || 0);
    if (!seconds) return this.expireQualification();
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 90) return this.expireQualification();
    if (this._qualificationTimer) clearInterval(this._qualificationTimer);
    const progress = readBleProgress();
    const authorizationSent = authorizationOverride === null
      ? Boolean(progress?.authorizationToken
        && String(progress.qualificationToken || "") === String(qualification.qualificationToken || ""))
      : Boolean(authorizationOverride);
    this._qualificationDeadline = Date.now() + seconds * 1000;
    this.setData({
      qualification,
      qualificationActive: true,
      qualificationSeconds: seconds,
      bleWindowVisible: openWindow,
      bleAuthorizationSent: authorizationSent,
      blePermanentlyClosed: false,
      bleErrorTitle: "", bleErrorCode: "", bleErrorAdvice: "", bleErrorDetail: "", bleReceiveDiagnostic: "",
      bleStatusMessage: authorizationSent
        ? "授权已发送，请重新连接原设备核对状态。"
        : "90 秒内扫码连接；设备启动前不扣次。",
      message: "人脸已通过，请在 90 秒内扫码。", error: false,
      ready: false
    });
    this._qualificationTimer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((this._qualificationDeadline - Date.now()) / 1000));
      this.setData({ qualificationSeconds: remaining });
      if (!remaining) this.expireQualification();
    }, 500);
  },
  abandonReversibleQualification() {
    if (!this.data.qualificationActive || this.data.bleAuthorizationSent) return false;
    if (this._qualificationTimer) clearInterval(this._qualificationTimer);
    this._qualificationTimer = null;
    this._qualificationDeadline = 0;
    if (this._bleSession) this._bleSession.cancel();
    this._bleSession = null;
    try { clearBleProgress(); } catch (_) { /* no irreversible state exists */ }
    try { submission.clear("VERIFICATION"); } catch (_) { /* no irreversible state exists */ }
    this.setData({
      qualification: null, qualificationActive: false, qualificationSeconds: 0,
      bleWindowVisible: false, bleRunning: false, bleAuthorizationSent: false,
      blePermanentlyClosed: false, locked: false, message: "", error: false
    });
    this.resetFace();
    return true;
  },
  expireQualification() {
    if (this._qualificationTimer) clearInterval(this._qualificationTimer);
    this._qualificationTimer = null;
    if (this.data.bleAuthorizationSent) {
      this.setData({ qualificationActive: false, qualificationSeconds: 0, bleWindowVisible: false, locked: true, message: "扫码已超时，正在核对原设备状态，请勿重复办理。", error: true });
      return;
    }
    if (this._bleSession) this._bleSession.cancel();
    this._bleSession = null;
    try { clearBleProgress(); } catch (_) { /* keep visible server result */ }
    try { submission.clear("VERIFICATION"); } catch (_) { /* keep page safe */ }
    this.setData({
      qualification: null, qualificationActive: false, qualificationSeconds: 0,
      bleWindowVisible: false, bleRunning: false, bleAuthorizationSent: false,
      message: (this.data.experience ? "扫码已超时，本次没有扣次，请重新开始体验核销。" : "扫码已超时，本次没有扣次，请重新拍照验证。"), error: true
    });
    this.resetFace();
  },
  async releaseTerminalBleAttempt(recovered, authorizationStatus = "") {
    if (this._qualificationTimer) clearInterval(this._qualificationTimer);
    this._qualificationTimer = null;
    this._qualificationDeadline = 0;
    const session = this._bleSession;
    if (session) await session.cancel();
    if (this._bleSession === session) this._bleSession = null;
    try { clearBleProgress(); } catch (_) { /* the server terminal state remains authoritative */ }
    const failed = String(authorizationStatus || "").toUpperCase() === "FAILED";
    this.activateQualification(recovered, false, false);
    this.setData({
      locked: false,
      bleWindowVisible: false,
      bleRunning: false,
      bleAuthorizationSent: false,
      blePermanentlyClosed: false,
      bleStage: "",
      bleStatusMessage: "",
      bleErrorTitle: "",
      bleErrorCode: "",
      bleErrorAdvice: "",
      bleErrorDetail: "",
      bleReceiveDiagnostic: "",
      message: `上次设备授权${failed ? "失败" : "已过期"}且未生成核销工单、未扣次；人脸资格仍然有效，可重新打开扫码继续。`,
      error: false
    });
  },
  async refreshQualificationForBle() {
    const intent = submission.read("VERIFICATION");
    if (!intent?.clientRequestId) {
      throw Object.assign(new Error("防重复提交编号丢失，已禁止设备授权；请重新办理。"), { code: "BLE_SUBMISSION_INTENT_MISSING" });
    }
    const recovered = await callFace("recoverVerificationBleQualification", { clientRequestId: intent.clientRequestId, storeId: verificationStoreId(intent.storeId) });
    if (recovered?.complete && recovered.verificationId) {
      this.showRecovered(recovered);
      return null;
    }
    if (!recovered?.found || !recovered.qualificationToken) {
      throw Object.assign(new Error((this.data.experience ? "服务端未找到本次设备资格，本次没有扣次，请重新开始体验核销。" : "服务端未找到本次设备资格，本次没有扣次，请重新拍照验证。")), { code: "BLE_QUALIFICATION_NOT_FOUND" });
    }
    const authorizationStatus = String(recovered.authorizationStatus || "").toUpperCase();
    if (["EXPIRED", "FAILED"].includes(authorizationStatus)) {
      await this.releaseTerminalBleAttempt(recovered, authorizationStatus);
      return recovered;
    }
    const authorizationIssued = Boolean(recovered.authorizationIssued);
    if (authorizationIssued) this.setData({ bleAuthorizationSent: true, locked: false });
    const validSeconds = Number(recovered.validSeconds || 0);
    if (recovered.expired || !Number.isInteger(validSeconds) || validSeconds < 1 || validSeconds > 90) {
      if (authorizationIssued) {
        throw Object.assign(new Error("设备授权已经发出，但资格窗口已结束；正在恢复原设备结果，不能更换客户或重复核销。"), { code: "BLE_AUTHORIZATION_RECOVERY_REQUIRED" });
      }
      this.expireQualification();
      throw Object.assign(new Error((this.data.experience ? "90 秒设备资格已过期，本次没有扣次，请重新开始体验核销。" : "90 秒设备资格已过期，本次没有扣次，请重新拍照验证。")), { code: "BLE_QUALIFICATION_EXPIRED" });
    }
    if (String(recovered.qualificationToken) !== String(this.data.qualification?.qualificationToken || "")
      || String(recovered.faceRequestId || "") !== String(this.data.faceRequestId || "")
      || Number(recovered.unitCount) !== Number(this.data.unitCount)) {
      throw Object.assign(new Error("页面数据与服务端设备资格不一致，已禁止扫码，请重新办理。"), { code: "BLE_QUALIFICATION_MISMATCH" });
    }
    this.activateQualification(recovered, false, authorizationIssued);
    return recovered;
  },
  async openBleWindow() {
    if (this.data.blePermanentlyClosed) return;
    if (!this.data.qualificationActive || this.data.qualificationSeconds <= 0) return this.expireQualification();
    try {
      const qualification = await this.refreshQualificationForBle();
      if (!qualification) return;
      this.setData({ bleWindowVisible: true, bleErrorTitle: "", bleErrorCode: "", bleErrorAdvice: "", bleErrorDetail: "", bleReceiveDiagnostic: "" });
    } catch (error) {
      const feedback = errorFeedback(error);
      this.setData({ bleWindowVisible: false, message: feedback.message, error: true });
      if (error.code === "BLE_AUTHORIZATION_RECOVERY_REQUIRED") await this.recoverPending();
    }
  },
  async closeBleWindow() {
    if (this.data.blePermanentlyClosed) return;
    this._bleStartEpoch = (this._bleStartEpoch || 0) + 1;
    this._bleStartGuard = false;
    const session = this._bleSession;
    this.setData({ bleWindowVisible: false, bleStatusMessage: "正在关闭本轮蓝牙连接…" });
    if (session) await session.cancel();
    if (this._bleSession === session) this._bleSession = null;
    this.setData({ bleRunning: false, bleStage: "", bleStatusMessage: "本轮连接已完全关闭；只要90秒资格仍有效且核销未完成，就可以重新扫码。" });
  },
  async startBleVerification() {
    if (this._bleStartGuard || this.data.bleRunning || this.data.blePermanentlyClosed) return;
    if (!this.data.qualificationActive || this.data.qualificationSeconds <= 0) return this.expireQualification();
    const startEpoch = (this._bleStartEpoch || 0) + 1;
    this._bleStartEpoch = startEpoch;
    this._bleStartGuard = true;
    this.setData({
      bleWindowVisible: true, bleRunning: true, bleStage: "QUALIFICATION_CHECK", bleStatusMessage: "正在核对本次核销资格",
      bleErrorTitle: "", bleErrorCode: "", bleErrorAdvice: "", bleErrorDetail: "", bleReceiveDiagnostic: ""
    });
    let session = null;
    try {
      const intent = submission.read("VERIFICATION");
      if (!intent?.clientRequestId) {
        this.setData({ locked: true, bleWindowVisible: false, message: "防重复提交编号丢失，已禁止设备授权；请联系管理员。", error: true });
        return;
      }
      const qualification = this.data.qualification;
      if (!qualification?.qualificationToken || startEpoch !== this._bleStartEpoch) {
        throw Object.assign(new Error("本次设备资格不完整，已禁止扫码；请关闭窗口后重新打开。"), { code: "BLE_QUALIFICATION_INCOMPLETE" });
      }
      this.setData({ bleStage: "QR_SCANNING", bleStatusMessage: "准备扫描设备二维码" });
      session = new BleVerificationSession({
        qualification: this.data.qualification,
        clientRequestId: intent.clientRequestId,
        storeId: verificationStoreId(intent.storeId),
        onState: (state) => {
          if (startEpoch !== this._bleStartEpoch) return;
          const nextState = { bleStage: state.stage || "", bleStatusMessage: state.message || "" };
          if (state.receiveDiagnostic !== undefined) nextState.bleReceiveDiagnostic = String(state.receiveDiagnostic || "");
          this.setData(nextState);
        },
        onIrreversible: (state) => {
          if (startEpoch !== this._bleStartEpoch) return;
          if (state?.authorizationSent) this.setData({ bleAuthorizationSent: true, bleStatusMessage: "授权已发往设备，正在确认是否进入工作状态；请勿重新扫码。" });
          if (state?.deviceResult && Number(state.deviceResult.status) === 2) {
            this.setData({ blePermanentlyClosed: true, bleWindowVisible: false, locked: true, message: "设备已进入工作状态，二维码窗口已永久关闭，正在生成核销工单。", error: false });
          }
        }
      });
      this._bleSession = session;
      const result = await session.run();
      if (startEpoch !== this._bleStartEpoch) return;
      const confirmedIntent = submission.confirm("VERIFICATION", result.verificationId);
      try { clearBleProgress(); } catch (_) { /* final record is already authoritative */ }
      if (this._qualificationTimer) clearInterval(this._qualificationTimer);
      this.setData({
        qualificationActive: false, bleRunning: false, blePermanentlyClosed: true,
        bleWindowVisible: false, locked: false, message: `设备已启动，核销单 ${result.verificationCode} 已完成。`, error: false
      });
      this.openSubmittedOrder(result, confirmedIntent);
    } catch (error) {
      if (startEpoch !== this._bleStartEpoch) return;
      if (error.code === "BLE_AUTHORIZATION_RECOVERY_REQUIRED") {
        const feedback = errorFeedback(error);
        this.setData({ bleWindowVisible: false, message: feedback.message, error: true });
        await this.recoverPending();
        return;
      }
      const progress = readBleProgress();
      if (progress?.deviceResult && Number(progress.deviceResult.status) === 2) {
        this.setData({ blePermanentlyClosed: true, bleWindowVisible: false, locked: true, message: "设备已启动但工单响应中断，正在从数据库恢复；禁止重复扫码。", error: true });
        await this.recoverPending();
      } else {
        const feedback = errorFeedback(error);
        const authorizationSent = Boolean(progress?.authorizationToken
          && String(progress.qualificationToken || "") === String(this.data.qualification?.qualificationToken || ""));
        this.setData({
          bleRunning: false,
          bleAuthorizationSent: authorizationSent,
          bleErrorTitle: feedback.title,
          bleErrorCode: feedback.code,
          bleErrorAdvice: feedback.advice,
          bleErrorDetail: feedback.detail || "",
          bleReceiveDiagnostic: feedback.receiveDiagnostic || this.data.bleReceiveDiagnostic || "",
          bleStatusMessage: feedback.message,
          message: feedback.message,
          error: !["BLE_QR_CANCELLED", "BLE_WINDOW_CLOSED"].includes(feedback.code)
        });
        if (this.data.qualificationSeconds <= 0) this.expireQualification();
      }
    } finally {
      if (session && this._bleSession === session) this._bleSession = null;
      if (startEpoch === this._bleStartEpoch) {
        this._bleStartGuard = false;
        if (!this.data.blePermanentlyClosed) this.setData({ bleRunning: false });
      }
    }
  },
  showRecovered(result) {
    const confirmedIntent = submission.confirm("VERIFICATION", result.verificationId);
    try { clearBleProgress(); } catch (_) { /* order acknowledgement keeps idempotency */ }
    if (this._qualificationTimer) clearInterval(this._qualificationTimer);
    this.setData({ locked: false, qualificationActive: false, blePermanentlyClosed: true, bleWindowVisible: false, message: `已找到上次核销 ${result.verificationCode}，未重复扣次。`, error: false });
    this.openSubmittedOrder(result, confirmedIntent);
    this.syncReady();
  },
  openSubmittedOrder(result, intent) {
    const resultType = String(result.verificationType || "").toUpperCase();
    const supplement = result.experienceMode !== "DIRECT" && (this.data.supplement || resultType === "SUPPLEMENT");
    const experience = this.data.experience || resultType === "EXPERIENCE";
    const url = orderUrl(experience, supplement, result, intent);
    const hint = submittedOrderHint(this.data.session, experience, supplement);
    if (!url) {
      this.setData({ message: `核销已写入，但服务端没有返回完整工单定位信息；${hint}，禁止重复提交。`, error: true });
      return;
    }
    wx.redirectTo({
      url,
      fail: () => {
        this.setData({ locked: true, message: `${result.verificationCode} 已写入，但工单详情打开失败；原提交锁仍保留，${hint}，禁止重复提交。`, error: true });
        wx.showModal({ title: "核销已完成", content: `${result.verificationCode}\n原提交锁仍保留，${hint}详情`, showCancel: false });
      }
    });
  },
  recoverCurrentPending() {
    if (String(submission.read("VERIFICATION")?.clientRequestId || "").startsWith("dx:") && !submission.read("SUPPLEMENT")) {
      return this.recoverPending();
    }
    return this.data.supplement ? this.recoverSupplementPending() : this.recoverPending();
  },
  async recoverSupplementPending() {
    if (this.data.recovering || !submission.read("SUPPLEMENT")) return;
    this.setData({ recovering: true, message: "正在核对上一次补录核销申请…", error: false });
    try {
      const result = await submission.recover("SUPPLEMENT");
      if (result.found && result.complete && result.verificationId) {
        const confirmedIntent = submission.confirm("SUPPLEMENT", result.verificationId);
        this.setData({ locked: false, message: `已找到原核销申请 ${result.verificationCode}，没有重复提交。`, error: false });
        return this.openSubmittedOrder(result, confirmedIntent);
      }
      if (result.found) {
        return this.setData({ locked: true, message: "原核销申请已写入但返回信息不完整，已禁止重复提交，请联系管理员。", error: true });
      }
      submission.clear("SUPPLEMENT");
      this.setData({ locked: false, message: "数据库未找到原核销申请，旧锁已解除，可以重新提交。", error: true });
    } catch (error) {
      const message = /SQLSTATE|column .+ does not exist|TypeError|stack/i.test(String(error.message || ""))
        ? "暂时无法核对原申请，请稍后重试"
        : error.message || "暂时无法检查";
      this.setData({ locked: true, message: `${message}；已继续锁定重复提交。`, error: true });
    } finally {
      this.setData({ recovering: false });
      this.syncReady();
    }
  },
  async recoverPending() {
    if (this.data.recovering || !submission.read("VERIFICATION")) return;
    const pending = submission.read("VERIFICATION");
    if (String(pending?.clientRequestId || "").startsWith("dx:")) return this.resolveDirectExperience(pending);
    this.setData({ recovering: true, message: "正在核对 90 秒资格、设备状态和原核销工单…", error: false });
    try {
      const intent = submission.read("VERIFICATION");
      const storeId = verificationStoreId(intent.storeId);
      const progress = readBleProgress();
      let terminalAuthorizationError = null;
      if (progress?.deviceResult && Number(progress.deviceResult.status) === 2) {
        this.setData({ locked: true, blePermanentlyClosed: true, bleWindowVisible: false });
        try {
          const finalized = await retryFinalization(progress, storeId);
          if (finalized?.verificationId) return this.showRecovered(finalized);
        } catch (error) {
          if (!isTerminalBleFinalizationError(error)) throw error;
          terminalAuthorizationError = error;
        }
      }
      const qualification = await callFace("recoverVerificationBleQualification", { clientRequestId: intent.clientRequestId, storeId });
      if (qualification?.found && qualification.complete) return this.showRecovered(qualification);
      if (qualification?.found && qualification.authorizationIssued && !qualification.expired && qualification.qualificationToken) {
        this.setData({ locked: false, bleAuthorizationSent: true });
        this.activateQualification(qualification, false, true);
        return;
      }
      if (qualification?.found && qualification.authorizationIssued) {
        this.setData({ locked: true, bleAuthorizationSent: true, qualificationActive: false, qualificationSeconds: 0, bleWindowVisible: false, message: "设备授权已经发出，正在恢复原设备结果；不能更换客户或重复核销。", error: true });
        const result = await submission.recover("VERIFICATION");
        if (result.found && result.complete) return this.showRecovered(result);
        return;
      }
      if (qualification?.found && !qualification.authorizationIssued) {
        const validSeconds = Number(qualification.validSeconds || 0);
        const authorizationStatus = String(qualification.authorizationStatus || "").toUpperCase();
        if (!qualification.expired && validSeconds > 0 && ["EXPIRED", "FAILED"].includes(authorizationStatus)) {
          await this.releaseTerminalBleAttempt(qualification, authorizationStatus);
          return;
        }
        if (this._qualificationTimer) clearInterval(this._qualificationTimer);
        this._qualificationTimer = null;
        this._qualificationDeadline = 0;
        if (this._bleSession) this._bleSession.cancel();
        this._bleSession = null;
        try { clearBleProgress(); } catch (_) { /* continue */ }
        submission.clear("VERIFICATION");
        const hadTerminalAuthorization = Boolean(terminalAuthorizationError);
        this.setData({
          locked: false,
          qualification: null,
          qualificationActive: false,
          qualificationSeconds: 0,
          bleWindowVisible: false,
          bleRunning: false,
          bleAuthorizationSent: false,
          blePermanentlyClosed: false,
          bleStage: "",
          bleStatusMessage: "",
          bleErrorTitle: "",
          bleErrorCode: "",
          bleErrorAdvice: "",
          bleErrorDetail: "",
          bleReceiveDiagnostic: "",
          message: hadTerminalAuthorization
            ? (this.data.experience ? "云端已确认上次设备授权失效且未生成核销工单、未扣次；旧锁已解除，请重新开始体验核销。" : "云端已确认上次设备授权失效且未生成核销工单、未扣次；旧锁已解除，请重新拍照并开始新一笔核销。")
            : "上次仅完成人脸验证，尚未向设备授权、没有扣次，现已取消；可以重新选择客户。",
          error: false
        });
        this.resetFace();
        return;
      }
      const result = await submission.recover("VERIFICATION");
      if (result.found && result.complete) return this.showRecovered(result);
      if (result.found) return this.setData({ message: "核销主记录已写入，但设备信号或体验额度审计不完整。已锁定，请联系管理员。", error: true });
      submission.clear("VERIFICATION");
      this.setData({ locked: false, message: "数据库未找到资格或工单，本次没有扣次；请重新办理。", error: true });
    } catch (error) { this.setData({ message: `${error.message || '暂时无法检查'}；已继续锁定重复核销。`, error: true }); }
    finally { this.setData({ recovering: false }); }
  }
});
