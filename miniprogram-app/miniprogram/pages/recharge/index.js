const { callFace } = require("../../services/api");
const { requireSession, getSelectedStore, setSelectedStore } = require("../../services/session");
const submission = require("../../services/submission");

function product(value) {
  return {
    productId: String(value.productId || ""), productCode: String(value.productCode || ""), productName: String(value.productName || ""),
    frozenCount: Number(value.frozenCount || 0),
    usableCount: Number(value.usableCount ?? value.remainingCount ?? 0),
    purchasedCount: Number(value.purchasedCount || 0), remainingCount: Number(value.bookRemainingCount ?? value.remainingCount ?? 0)
  };
}
function retailProduct(value) {
  return {
    productId: String(value.productId || ""),
    productCode: String(value.productCode || ""),
    productName: String(value.productName || "")
  };
}
function teacher(value) {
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
function submittedOrderHint(session, refund) {
  if (session && session.role === "teacher") {
    return `请返回“我的工作台”，在“本人业务明细”的“${refund ? '退费' : '充值'}”分类中打开`;
  }
  return "请从充值查询进入";
}

function orderUrl(refund, result, intent = {}) {
  const recordId = String(result.rechargeId || "");
  const recordCode = String(result.rechargeCode || "");
  if (!recordId || !recordCode) return "";
  const category = refund ? "REFUND" : "RECHARGE";
  const acknowledgement = intent.clientRequestId ? `&submissionClientRequestId=${encodeURIComponent(intent.clientRequestId)}` : "";
  return `/pages/order-detail/index?type=recharge&category=${category}&recordId=${encodeURIComponent(recordId)}&recordCode=${encodeURIComponent(recordCode)}${acknowledgement}`;
}

Page({
  data: {
    session: {}, store: {}, stores: [], storeLabels: ["请选择门店"], storeIndex: 0, loadingStores: false,
    refund: false, customer: null, products: [], productLabels: [], productIndex: -1, selectedProduct: null,
    teachers: [], teacherLabels: [], teacherIndex: 0, selectedTeacher: null, teacherOptionsReady: false, unitCount: "", rechargeItems: [], projectTotal: 0, projectCount: 0, projectError: "", note: "", loadingOptions: false,
    giftProducts: [], giftProductLabels: ["请选择激活产品"], giftProductIndex: 0, selectedGiftProduct: null,
    giftProductQuantity: "", productGifts: [], loadingGiftProducts: false,
    busy: false, locked: false, recovering: false, ready: false, message: "", error: false
  },
  onLoad(options) {
    const session = requireSession(["store", "teacher"]);
    if (!session) return;
    const refund = String(options.mode || "NEW").toUpperCase() === "REFUND";
    this.setData({ session, refund });
    if (session.role === "store") {
      const store = getSelectedStore(session);
      if (!store || !store.id) return wx.reLaunch({ url: "/pages/home/index" });
      this.setData({ store: businessStore(store) });
      this.loadTeachers();
      if (!refund) { this.loadProducts(); this.loadGiftProducts(); }
    } else {
      this.loadTeacherStores();
    }
    if (submission.read("RECHARGE")) {
      this.setData({ locked: true, message: "检测到上一次充值或退费请求尚未确认，已锁定新提交。" });
      this.recoverPending();
    }
  },
  onUnload() {
    this._businessTeacher = null;
    this._storeRequestEpoch = (this._storeRequestEpoch || 0) + 1;
    this._teacherRequestEpoch = (this._teacherRequestEpoch || 0) + 1;
    this._productRequestEpoch = (this._productRequestEpoch || 0) + 1;
    this._giftProductRequestEpoch = (this._giftProductRequestEpoch || 0) + 1;
  },
  async loadTeacherStores() {
    const requestEpoch = (this._storeRequestEpoch || 0) + 1;
    this._storeRequestEpoch = requestEpoch;
    this._businessTeacher = null;
    this.setData({ loadingStores: true, stores: [], storeLabels: ["请选择门店"], storeIndex: 0, store: {},
      selectedTeacher: null, teacherOptionsReady: false, ready: false, message: "", error: false });
    try {
      const result = await callFace("getTeacherBusinessContext");
      if (requestEpoch !== this._storeRequestEpoch) return;
      // This response authenticates the teacher and lists all active stores.
      // Teachers have no per-store roster; retain the confirmed self identity.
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
          message: stores.length ? "请先选择本次业务的发生门店" : "暂无可办理的活跃门店",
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
    if (this.data.session.role !== "teacher" || this.data.busy || this.data.locked || this.data.loadingStores) return;
    const pickerIndex = Number(event.detail.value);
    if (!Number.isInteger(pickerIndex) || pickerIndex < 0 || pickerIndex > this.data.stores.length) return;
    const store = pickerIndex ? this.data.stores[pickerIndex - 1] : { id: "", code: "", name: "" };
    if (!store || (pickerIndex && !store.id) || store.id === String(this.data.store.id || "")) return;
    setSelectedStore(store, this.data.session);
    this._teacherRequestEpoch = (this._teacherRequestEpoch || 0) + 1;
    this._productRequestEpoch = (this._productRequestEpoch || 0) + 1;
    this._giftProductRequestEpoch = (this._giftProductRequestEpoch || 0) + 1;
    this.setData({
      store, storeIndex: pickerIndex,
      customer: null,
      teachers: [], teacherLabels: [], teacherIndex: 0, selectedTeacher: null, teacherOptionsReady: false,
      products: [], productLabels: [], productIndex: -1, selectedProduct: null,
      giftProducts: [], giftProductLabels: ["请选择激活产品"], giftProductIndex: 0,
      selectedGiftProduct: null, giftProductQuantity: "", productGifts: [], loadingGiftProducts: false,
      unitCount: "", rechargeItems: [], projectTotal: 0, projectCount: 0, projectError: "", note: "", loadingOptions: false, ready: false,
      message: store.id ? `已选择 ${store.name}，请确认客户` : "请先选择本次业务的门店", error: false
    });
    if (store.id) {
      this.loadTeachers();
      if (!this.data.refund) { this.loadProducts(); this.loadGiftProducts(); }
    }
  },
  customerChanged() {
    if (this.data.refund) this._productRequestEpoch = (this._productRequestEpoch || 0) + 1;
    this.setData({
      customer: null, products: this.data.refund ? [] : this.data.products,
      productLabels: this.data.refund ? [] : this.data.productLabels,
      selectedProduct: null, productIndex: -1,
      selectedGiftProduct: null, giftProductIndex: 0, giftProductQuantity: "", productGifts: [],
      unitCount: "", rechargeItems: [], projectTotal: 0, projectCount: 0, projectError: "", note: "", ready: false,
      loadingOptions: this.data.refund ? false : this.data.loadingOptions,
      message: "", error: false
    });
    this.syncReady();
  },
  async customerConfirmed(event) {
    const customer = event.detail.customer;
    this.setData({
      customer, message: `已确认 ${customer.customerName}`, error: false,
      selectedProduct: null, productIndex: -1,
      selectedGiftProduct: null, giftProductIndex: 0, giftProductQuantity: "", productGifts: [],
      unitCount: "", rechargeItems: [], projectTotal: 0, projectCount: 0, projectError: "", note: "", ready: false
    });
    if (this.data.refund) await this.loadProducts(customer.customerCode);
    if (this.data.session.role === "teacher" && this.data.teacherOptionsReady && !this.data.selectedTeacher) {
      this.setData({ message: "当前老师身份尚未确认，请重新进入办理页面", error: true });
    }
    this.syncReady();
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
      this.syncReady();
      return;
    }
    try {
      const result = await callFace("listActiveTeachers", { storeId });
      if (requestEpoch !== this._teacherRequestEpoch || String(this.data.store.id || "") !== storeId) return;
      const values = (result.teachers || []).map(teacher).filter((item) => item.teacherId);
      const options = [{ teacherId: "", teacherCode: "", teacherName: "不指定业务老师", teacherPhone: "", displayName: "不指定业务老师" }, ...values];
      this.setData({ teachers: options, teacherLabels: options.map((item) => item.displayName), selectedTeacher: options[0], teacherIndex: 0, teacherOptionsReady: true });
      this.syncReady();
    } catch (error) {
      if (requestEpoch === this._teacherRequestEpoch && String(this.data.store.id || "") === storeId) {
        const blankTeacher = { teacherId: "", teacherCode: "", teacherName: "不指定业务老师", teacherPhone: "", displayName: "不指定业务老师" };
        this.setData({
          teachers: [blankTeacher], teacherLabels: [blankTeacher.teacherName], teacherIndex: 0,
          selectedTeacher: blankTeacher, teacherOptionsReady: true,
          message: error.message || "老师列表读取失败；仍可不指定老师办理", error: true
        });
        this.syncReady();
      }
    }
  },
  async loadProducts(expectedCustomerCode = String(this.data.customer?.customerCode || "")) {
    const refund = this.data.refund;
    const storeId = String(this.data.store.id || "");
    const customerCode = String(expectedCustomerCode || "");
    if (refund && !customerCode) {
      this._productRequestEpoch = (this._productRequestEpoch || 0) + 1;
      this.setData({ products: [], productLabels: [], selectedProduct: null, productIndex: -1, loadingOptions: false });
      this.syncReady();
      return;
    }
    const requestEpoch = (this._productRequestEpoch || 0) + 1;
    this._productRequestEpoch = requestEpoch;
    this.setData({ loadingOptions: true, selectedProduct: null, productIndex: -1 });
    try {
      const result = refund
        ? await callFace("getCustomerProductBalances", { storeId, customerCode })
        : await callFace("listActiveProducts", { storeId });
      if (requestEpoch !== this._productRequestEpoch || (refund && String(this.data.customer?.customerCode || "") !== customerCode)) return;
      const values = (refund ? (result.balances || []) : (result.products || [])).map(product)
        .filter((item) => item.productId && (!refund || item.purchasedCount > 0));
      this.setData({
        products: values,
        productLabels: values.map((item) => refund ? `${item.productName}（剩余 ${item.remainingCount}，可退 ${item.usableCount}）` : item.productName || "未命名产品")
      });
    } catch (error) {
      if (requestEpoch === this._productRequestEpoch && (!refund || String(this.data.customer?.customerCode || "") === customerCode)) {
        this.setData({ products: [], productLabels: [], message: error.message || (refund ? "该客户可退余额读取失败" : "项目读取失败"), error: true });
      }
    } finally {
      if (requestEpoch === this._productRequestEpoch && (!refund || String(this.data.customer?.customerCode || "") === customerCode)) {
        this.setData({ loadingOptions: false });
        this.syncReady();
      }
    }
  },
  async loadGiftProducts() {
    if (this.data.refund || !String(this.data.store.id || "")) return;
    const storeId = String(this.data.store.id || "");
    const requestEpoch = (this._giftProductRequestEpoch || 0) + 1;
    this._giftProductRequestEpoch = requestEpoch;
    this.setData({
      loadingGiftProducts: true, giftProducts: [], giftProductLabels: ["正在读取激活产品…"],
      giftProductIndex: 0, selectedGiftProduct: null, giftProductQuantity: "", productGifts: []
    });
    try {
      const result = await callFace("listActiveRetailProducts", { storeId });
      if (requestEpoch !== this._giftProductRequestEpoch || String(this.data.store.id || "") !== storeId) return;
      const values = (result.products || []).map(retailProduct).filter((item) => item.productId && item.productName);
      this.setData({
        giftProducts: values,
        giftProductLabels: ["请选择激活产品", ...values.map((item) => item.productName || "未命名产品")]
      });
    } catch (error) {
      if (requestEpoch === this._giftProductRequestEpoch && String(this.data.store.id || "") === storeId) {
        this.setData({
          giftProducts: [], giftProductLabels: ["激活产品读取失败"],
          message: error.message || "赠予产品读取失败；仍可不添加赠品提交充值", error: true
        });
      }
    } finally {
      if (requestEpoch === this._giftProductRequestEpoch && String(this.data.store.id || "") === storeId) {
        this.setData({ loadingGiftProducts: false });
      }
    }
  },
  selectProduct(event) { const index = Number(event.detail.value); this.setData({ message: "", error: false, productIndex: index, selectedProduct: this.data.products[index] || null }); this.syncReady(); },
  selectTeacher(event) { const index = Number(event.detail.value); this.setData({ teacherIndex: index, selectedTeacher: this.data.teachers[index] || null }); this.syncReady(); },
  selectGiftProduct(event) {
    const pickerIndex = Number(event.detail.value || 0);
    this.setData({ giftProductIndex: pickerIndex, selectedGiftProduct: this.data.giftProducts[pickerIndex - 1] || null, message: "", error: false });
  },
  inputGiftQuantity(event) { this.setData({ giftProductQuantity: event.detail.value, message: "", error: false }); },
  addProductGift() {
    if (this.data.busy || this.data.locked || !this.data.customer) return false;
    const selected = this.data.selectedGiftProduct;
    const unitCount = Number(this.data.giftProductQuantity);
    if (!selected?.productId) { this.setData({ message: "请先选择一个当前激活的赠予产品。", error: true }); return false; }
    if (!Number.isInteger(unitCount) || unitCount < 1 || unitCount > 999) {
      this.setData({ message: "赠予数量必须是 1 至 999 的整数。", error: true }); return false;
    }
    if (this.data.productGifts.some((item) => item.retailProductId === selected.productId)) {
      this.setData({ message: "该产品已经加入赠予清单；如需修改，请先删除后重新加入。", error: true }); return false;
    }
    if (this.data.productGifts.length >= 20) { this.setData({ message: "一张充值单最多加入 20 种赠予产品。", error: true }); return false; }
    this.setData({
      productGifts: [...this.data.productGifts, {
        retailProductId: selected.productId, productCode: selected.productCode,
        productName: selected.productName, unitCount
      }],
      giftProductIndex: 0, selectedGiftProduct: null, giftProductQuantity: "",
      message: `已加入 ${selected.productName} × ${unitCount}`, error: false
    });
    return true;
  },
  removeProductGift(event) {
    if (this.data.busy || this.data.locked) return;
    const index = Number(event.currentTarget.dataset.index);
    if (!Number.isInteger(index) || index < 0 || index >= this.data.productGifts.length) return;
    const removed = this.data.productGifts[index];
    this.setData({
      productGifts: this.data.productGifts.filter((_, giftIndex) => giftIndex !== index),
      message: `已删除 ${removed.productName}`, error: false
    });
  },
  inputCount(event) { this.setData({ unitCount: event.detail.value }); this.syncReady(); },
  inputNote(event) { this.setData({ note: event.detail.value }); },
  rechargeLines() {
    const { rechargeItems, selectedProduct, unitCount, refund } = this.data;
    const lines = [...rechargeItems];
    if (refund) {
      for (const line of lines) {
        const product = this.data.products.find(item => item.productId === line.productId);
        if (!product || !(line.unitCount <= product.usableCount)) return { lines, error: "已选项目可退次数不足，请删除后重新选择" };
      }
    }
    if (!selectedProduct && !unitCount && lines.length) return { lines };
    if (!selectedProduct?.productId) return { lines, error: "请先选择项目" };
    if (!/^[1-9][0-9]{0,2}$/.test(String(unitCount))) return { lines, error: "请输入 1 至 999 的整数次数" };
    if (lines.some(line => line.productId === selectedProduct.productId)) return { lines, error: "这个项目已经添加，请勿重复选择" };
    if (lines.length >= 100) return { lines, error: "每单最多添加 100 个项目" };
    if (refund && !(Number(unitCount) <= selectedProduct.usableCount)) return { lines, error: "退费次数超过该项目可退次数" };
    lines.push({ productId: selectedProduct.productId, productName: selectedProduct.productName, unitCount: Number(unitCount) });
    return { lines };
  },
  addRechargeItem() {
    if (!this.data.customer || this.data.busy || this.data.locked) return;
    const { lines, error } = this.rechargeLines();
    if (error || !this.data.selectedProduct) return this.setData({ message: error || "请选择项目并填入次数", error: true });
    this.setData({ rechargeItems: lines, selectedProduct: null, productIndex: -1, unitCount: "", message: "", error: false });
    this.syncReady();
  },
  removeRechargeItem(event) {
    if (this.data.busy || this.data.locked) return;
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ rechargeItems: this.data.rechargeItems.filter((_, i) => i !== index), message: "", error: false });
    this.syncReady();
  },
  syncReady() {
    const { lines, error } = this.rechargeLines();
    const duplicate = this.data.selectedProduct && this.data.rechargeItems.some(item => item.productId === this.data.selectedProduct.productId);
    const validCount = lines.length > 0 && !error;
    const teacherReady = this.data.session.role === "store"
      ? this.data.teacherOptionsReady
      : Boolean(this.data.selectedTeacher?.teacherId);
    this.setData({
      projectCount: lines.length, projectTotal: lines.reduce((sum, line) => sum + line.unitCount, 0),
      projectError: duplicate || (error && (this.data.unitCount || lines.length)) ? error : "",
      ready: Boolean(this.data.store.id && this.data.customer && teacherReady && validCount && !this.data.locked)
    });
  },
  async submit() {
    if (this.data.busy || this.data.locked || !this.data.ready) return;
    const { lines, error } = this.rechargeLines();
    if (error || !lines.length) return this.setData({ message: error || "请先选择项目", error: true });
    // A completed last gift row is part of this application even without tapping ＋.
    // Partial, duplicate or over-limit rows must never be silently discarded.
    if (!this.data.refund && (this.data.selectedGiftProduct || String(this.data.giftProductQuantity || "").trim())) {
      if (!this.addProductGift()) return;
    }
    const payload = {
      ...(lines.length > 1 ? { orderItems: lines.map(({productId, unitCount}) => ({productId, unitCount})) } : {}),
      storeId: this.data.store.id, applicationType: this.data.refund ? "REFUND" : "NEW", customerCode: this.data.customer.customerCode,
      productId: lines[0].productId, teacherId: String(this.data.selectedTeacher?.teacherId || ""), unitCount: lines[0].unitCount, message: String(this.data.note || "").trim(),
      productGifts: this.data.refund ? [] : this.data.productGifts.map((item) => ({ retailProductId: item.retailProductId, unitCount: item.unitCount }))
    };
    let intent;
    try { intent = submission.begin("RECHARGE", payload); }
    catch (error) { return this.setData({ locked: true, message: error.message, error: true }); }
    this.setData({ busy: true, message: "正在提交；请勿退出或重复点击…", error: false });
    let result = null;
    try {
      const request = { ...payload, clientRequestId: intent.clientRequestId };
      // Older services reject the multi-item action instead of booking only line one.
      result = payload.orderItems ? await callFace(this.data.refund ? "createMultiRefundApplication" : "createMultiRechargeApplication", request)
        : await callFace("createRechargeApplication", request);
      if (String(result.recordStatus || "") !== "PENDING" || !result.rechargeId || !result.rechargeCode) throw new Error("服务端未返回完整待审核单据，已禁止显示成功");
      const confirmedIntent = submission.confirm("RECHARGE", result.rechargeId);
      this.setData({ locked: false, message: `${this.data.refund ? '退费' : '充值'}单 ${result.rechargeCode} 已提交，等待总部审核。`, error: false, unitCount: "", rechargeItems: [], projectTotal: 0, projectCount: 0, projectError: "", note: "", productGifts: [], giftProductIndex: 0, selectedGiftProduct: null, giftProductQuantity: "" });
      this.openSubmittedOrder(result, confirmedIntent);
    } catch (error) {
      submission.markUncertain("RECHARGE");
      await this.recoverAfterError(error, Boolean(result));
    } finally { this.setData({ busy: false }); this.syncReady(); }
  },
  async recoverAfterError(error, hadResult) {
    if (!error.submissionUncertain && !hadResult) {
      try {
        const recovered = await submission.recover("RECHARGE");
        if (recovered.found && recovered.complete) return this.showRecovered(recovered);
        submission.clear("RECHARGE");
        return this.setData({ locked: false, message: error.message || "申请未写入，可修正后重试", error: true });
      } catch (_) { /* keep the lock when the confirmation check itself fails */ }
    }
    this.setData({ locked: true, message: "提交响应中断，数据库可能已写入。为防止重复充值或退费，已锁定重复提交。", error: true });
    await this.recoverPending();
  },
  showRecovered(result) {
    const confirmedIntent = submission.confirm("RECHARGE", result.rechargeId);
    this.setData({ locked: false, message: `已找到上次单据 ${result.rechargeCode}，不会重复提交。`, error: false });
    this.openSubmittedOrder(result, confirmedIntent);
    this.syncReady();
  },
  openSubmittedOrder(result, intent) {
    const url = orderUrl(this.data.refund || String(result.rechargeType || "").toUpperCase() === "REFUND", result, intent);
    const refund = this.data.refund || String(result.rechargeType || "").toUpperCase() === "REFUND";
    const hint = submittedOrderHint(this.data.session, refund);
    if (!url) {
      this.setData({ message: `单据已写入，但服务端没有返回完整工单定位信息；${hint}，禁止重复提交。`, error: true });
      return;
    }
    wx.redirectTo({
      url,
      fail: () => {
        this.setData({ locked: true, message: `${result.rechargeCode} 已写入，但工单详情打开失败；原提交锁仍保留，${hint}，禁止重复提交。`, error: true });
        wx.showModal({ title: "工单已提交", content: `${result.rechargeCode}\n原提交锁仍保留，${hint}详情`, showCancel: false });
      }
    });
  },
  async recoverPending() {
    if (this.data.recovering || !submission.read("RECHARGE")) return;
    this.setData({ recovering: true, locked: true, message: "正在从数据库检查上次提交结果…", error: false });
    try {
      const result = await submission.recover("RECHARGE");
      if (result.found && result.complete) return this.showRecovered(result);
      if (result.found) return this.setData({ message: "上次单据已写入但状态不完整，已继续锁定，请联系管理员。", error: true });
      this.setData({ message: "数据库暂未找到结果，原请求可能仍在执行。请稍后再检查，不要重复提交。", error: true });
    } catch (error) { this.setData({ message: `${error.message || '暂时无法检查'}；已继续锁定重复提交。`, error: true }); }
    finally { this.setData({ recovering: false }); }
  }
});
