const { callTeacherCreate } = require("../../services/api");
const { requireSession } = require("../../services/session");

const PENDING_KEY = "lusizhuoerMiniTeacherCreatePendingV1";
function text(value) { return String(value === undefined || value === null ? "" : value).trim(); }
function validPhone(value) { return /^1[3-9]\d{9}$/.test(String(value || "").replace(/\D/g, "")); }
function passwordProblem(value) {
  const password = String(value || "");
  if (!password) return "请输入初始登录密码。";
  if (password.length < 8) return `密码长度不足：当前 ${password.length} 位，至少需要 8 位。`;
  if (password.length > 32) return "密码不能超过 32 位。";
  if (!/^[A-Za-z0-9]/.test(password)) return "密码首位必须是英文字母或数字，不能以特殊字符或空格开头。";
  const categories = [[/[A-Z]/, "大写字母"], [/[a-z]/, "小写字母"], [/\d/, "数字"], [/[^A-Za-z\d]/, "特殊字符"]];
  const included = categories.filter(([rule]) => rule.test(password));
  if (included.length < 3) {
    const missing = categories.filter(([rule]) => !rule.test(password)).map(([, label]) => label);
    return `密码目前包含 ${included.length} 类字符，还需从${missing.join("、")}中补充至少 ${3 - included.length} 类。`;
  }
  return "";
}
function requestId() { return `teacher_create_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`.slice(0, 64); }
function completed(result) {
  const proof = result && result.proof || {};
  const status = (...values) => text(values.find((value) => text(value))).toUpperCase();
  return Boolean(result && result.ok === true && result.completed === true && proof.complete === true
    && status(proof.teacherStatus, proof.teacher_status) === "ACTIVE"
    && status(proof.accountStatus, proof.account_status) === "ACTIVE"
    && status(proof.authStatus, proof.auth_status) === "ACTIVE"
    && text(result.uid || proof.uid) && text(result.teacherId || proof.teacherId || proof.teacher_id));
}

Page({
  data: { form: { name: "", phone: "", password: "" }, passwordVisible: false, validationField: "", submitting: false, locked: false, recoveryBusy: false, recoveryCode: "", message: "", error: false, consent: false, captureReady: false },
  onLoad() {
    const session = requireSession(["hq"]);
    if (!session) return;
    this._owner = session.uid;
    this._pendingKey = PENDING_KEY + ":" + session.uid;
    // Older clients stored a single pending operation on the device.
    if (!wx.getStorageSync(this._pendingKey) && wx.getStorageSync(PENDING_KEY)?.requestId) this._pendingKey = PENDING_KEY;
    wx.setNavigationBarTitle({ title: "露思卓儿" });
    const pending = wx.getStorageSync(this._pendingKey);
    if (pending && pending.requestId) {
      this.setData({ locked: true, message: "正在读取账号…", error: false });
      this.recoverPending(pending);
    }
  },
  onUnload() { this._unloaded = true; if (this._recoveryTimer) clearTimeout(this._recoveryTimer); },
  async recoverPending(pending) {
    if (this.data.recoveryBusy || !pending?.requestId || this._unloaded || requireSession(["hq"])?.uid !== this._owner) return;
    this.setData({ locked: true, recoveryBusy: true, recoveryCode: "", message: "正在读取账号…", error: false });
    try {
      const result = await callTeacherCreate({ action: pending.kind === "account" ? "recoverTeacherAccountCreation" : "recoverTeacherCreation", clientRequestId: pending.requestId, phone: pending.phone || "" });
      if (this._unloaded || requireSession(["hq"])?.uid !== this._owner || wx.getStorageSync(this._pendingKey)?.requestId !== pending.requestId) return;
      if (!(completed(result) || (result?.completed === false && result.cleaned === true))) throw new Error();
      wx.removeStorageSync(this._pendingKey);
      this._pendingKey = PENDING_KEY + ":" + this._owner;
      if (result.completed === true) {
        this.setData({ locked: false, recoveryBusy: false, recoveryCode: "", message: "上一笔老师创建已经完成，正在返回老师管理。", error: false });
        return wx.redirectTo({ url: "/pages/hq-directory/index?type=teacher" });
      }
      this.setData({ locked: false, recoveryBusy: false, recoveryCode: "", message: "老师账号未创建，请重新提交。", error: true });
    } catch (error) {
      if (this._unloaded || requireSession(["hq"])?.uid !== this._owner) return;
      const code = text(error.code) || "RECOVERY_REQUEST_FAILED";
      this.setData({ locked: true, recoveryBusy: false, recoveryCode: code, message: "暂时无法获取创建结果，再次进入时会自动更新", error: true });
      if (!this._automaticRecoveryRetried) {
        this._automaticRecoveryRetried = true;
        this._recoveryTimer = setTimeout(() => this.recoverPending(wx.getStorageSync(this._pendingKey)), 1500);
      }
    }
  },
  onShow() {
    if (!this.data.locked || this.data.submitting) return;
    if (this.data.recoveryBusy) return;
    const pending = wx.getStorageSync(this._pendingKey);
    if (!pending?.requestId) return this.setData({ locked: false, recoveryCode: "", message: "请重新填写。", error: false });
    this.recoverPending(pending);
  },
  input(event) {
    if (this.data.submitting || this.data.locked) return;
    const field = event.currentTarget.dataset.field;
    if (!["name", "phone", "password"].includes(field)) return;
    const changes = { [`form.${field}`]: event.detail.value };
    if (this.data.validationField === field) Object.assign(changes, { validationField: "", message: "", error: false });
    this.setData(changes);
  },
  togglePassword() {
    if (!this.data.submitting && !this.data.locked) this.setData({ passwordVisible: !this.data.passwordVisible });
  },
  toggleConsent() {
    if (!this.data.submitting && !this.data.locked) this.setData({ consent: !this.data.consent, message: "", error: false });
  },
  captureChanged(event) {
    if (!this.data.submitting && !this.data.locked) this.setData({ captureReady: event.detail.ready === true, message: "", error: false });
  },
  back() { if (!this.data.submitting) wx.navigateBack(); },
  async submit() {
    if (this.data.submitting || this.data.locked || this._unloaded || !this._pendingKey || requireSession(["hq"])?.uid !== this._owner) return;
    const staffName = text(this.data.form.name);
    const phone = String(this.data.form.phone || "").replace(/\D/g, "");
    const initialPassword = String(this.data.form.password || "");
    const passwordError = passwordProblem(initialPassword);
    const validation = !staffName ? ["name", "请输入老师姓名。"]
      : !phone ? ["phone", "请输入联系电话。"]
      : !validPhone(phone) ? ["phone", "联系电话须为 11 位中国大陆手机号，请检查位数和号码。"]
      : passwordError ? ["password", passwordError] : null;
    if (validation) {
      this.setData({ validationField: validation[0], message: validation[1], error: true });
      return;
    }
    const clientRequestId = requestId();
    try { wx.setStorageSync(this._pendingKey, { kind: "account", requestId: clientRequestId, phone }); }
    catch (_) { return this.setData({ error: true, message: "未能保存操作编号，未提交" }); }
    const current = () => !this._unloaded && requireSession(["hq"])?.uid === this._owner && wx.getStorageSync(this._pendingKey)?.requestId === clientRequestId;
    this.setData({ submitting: true, passwordVisible: false, validationField: "", recoveryCode: "", message: "正在创建登录账号和老师主档…", error: false });
    try {
      const result = await callTeacherCreate({ action: "createTeacherAccount", staffName, phone, initialPassword, clientRequestId });
      if (!current()) return;
      if (!completed(result)) throw Object.assign(new Error(), { submissionUncertain: true });
      wx.removeStorageSync(this._pendingKey);
      this.setData({ message: "老师账号已创建，老师可登录后自行录入人脸。", error: false });
      wx.redirectTo({ url: "/pages/hq-directory/index?type=teacher" });
    } catch (error) {
      if (!current()) return;
      const signature = `${error.code || ""} ${error.message || ""}`.toUpperCase();
      const uncertain = error.submissionUncertain === true || error.transportUncertain === true
        || signature.includes("CLIENT_REQUEST_TIMEOUT") || signature.includes("CLEANUP_INCOMPLETE") || signature.includes("RESULT_UNCERTAIN");
      if (!uncertain) wx.removeStorageSync(this._pendingKey);
      this.setData({ locked: uncertain, recoveryCode: uncertain ? text(error.code) || "CREATE_RESULT_UNCERTAIN" : "", message: uncertain ? "正在读取账号…" : error.message || "老师创建失败", error: !uncertain });
      if (uncertain) await this.recoverPending(wx.getStorageSync(this._pendingKey));
    } finally { if (!this._unloaded) this.setData({ submitting: false }); }
  }
});
