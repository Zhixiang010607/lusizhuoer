const { callStaff } = require("../../services/api");
const { requireSession } = require("../../services/session");

function normalizePhone(value) {
  return String(value || "").trim().replace(/^\+86(?=1[3-9]\d{9}$)/, "");
}

function validate(name, phone, password) {
  if (!name || name.length > 40) return ["name", "请填写 1 至 40 字的姓名"];
  if (!/^1[3-9]\d{9}$/.test(phone)) return ["phone", "请填写有效的中国大陆手机号"];
  const classes = [/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z\d]/].filter(rule => rule.test(password));
  if (password.length < 8 || password.length > 32 || !/^[A-Za-z0-9]/.test(password) || classes.length < 3) {
    return ["password", "请按下方密码要求设置初始密码"];
  }
}

Page({
  data: {
    form: { name: "", phone: "", password: "" }, passwordVisible: false,
    message: "", validationField: "", error: false, submitting: false, locked: false
  },
  onLoad() {
    this._owner = requireSession(["hq"])?.uid;
  },
  currentOwner() {
    return !this._unloaded && this._owner && requireSession(["hq"])?.uid === this._owner;
  },
  onShow() {
    if (this._owner && !this.currentOwner()) {
      this._owner = null;
      this.setData({ form: { name: "", phone: "", password: "" }, locked: true, message: "账号已切换，请重新进入", error: true });
    }
  },
  onHide() {
    if (this.data.passwordVisible) this.setData({ passwordVisible: false });
  },
  onUnload() { this._unloaded = true; },
  input(event) {
    const key = event.currentTarget.dataset.field;
    if (this.data.submitting || this.data.locked || !["name", "phone", "password"].includes(key)) return;
    this.setData({ [`form.${key}`]: event.detail.value, message: "", error: false, validationField: "" });
  },
  togglePassword() {
    if (!this.data.submitting && !this.data.locked) this.setData({ passwordVisible: !this.data.passwordVisible });
  },
  back() {
    if (this.data.submitting || !this.currentOwner()) return;
    if (getCurrentPages().slice(-2)[0]?.route === "pages/hq-directory/index") wx.navigateBack();
    else wx.redirectTo({ url: "/pages/hq-directory/index?type=hq" });
  },
  async submit() {
    if (this.data.submitting || this.data.locked || !this.currentOwner()) return;
    const staffName = this.data.form.name.trim();
    const phone = normalizePhone(this.data.form.phone);
    const initialPassword = this.data.form.password;
    const issue = validate(staffName, phone, initialPassword);
    if (issue) return this.setData({ error: true, validationField: issue[0], message: issue[1] });

    this.setData({ submitting: true, passwordVisible: false, message: "", validationField: "", error: false });
    let result;
    try {
      result = await callStaff("provisionStaff", { role: "hq", staffName, phone, initialPassword });
    } catch (error) {
      if (!this.currentOwner()) return;
      const conflicts = ["PHONE_ROLE_CONFLICT", "PHONE_ALREADY_PROVISIONED", "AUTH_CREATE_CONFLICT", "AUTH_USERNAME_CONFLICT", "AUTH_PHONE_AMBIGUOUS"];
      const message = conflicts.includes(error.code) ? "该手机号已被占用，请更换手机号"
        : ["FORBIDDEN", "ARCHIVED_ACCOUNT", "UNAUTHENTICATED"].includes(error.code) ? "仅活跃的总部账号可以创建"
        : ["AUTH_LOOKUP_FAILED", "BAD_REQUEST", "PASSWORD_START_INVALID"].includes(error.code) ? "创建失败，请检查资料后重试" : "";
      if (message) return this.setData({ submitting: false, message, error: true });
    }
    if (!this.currentOwner()) return;
    this.setData({ "form.password": "", locked: true });
    if (result?.ok && result.authAccount === "created" && result.passwordInitialized === true
        && result.uid && result.phone === phone && result.profile?.role === "hq"
        && result.profile.staffId && result.profile.staffName === staffName && !result.warning) {
      this.setData({ submitting: false, message: "总部账号已创建" });
      this.getOpenerEventChannel?.()?.emit?.("hqCreated", { phone });
      wx.showToast({ title: "总部账号已创建", icon: "success" });
      return this.back();
    }
    // A timeout or incomplete receipt must never cause a second write.
    let message = "暂时无法确认创建结果，请稍后查看总部名单，勿重复提交";
    try {
      const list = await callStaff("listStaff", { role: "hq" });
      if (list.staff?.some(item => normalizePhone(item.phone) === phone)) {
        message = "总部名单中已有该手机号，本次初始密码是否生效尚未确认";
      }
    } catch (_) { /* The directory will load again on return. */ }
    if (this.currentOwner()) this.setData({ submitting: false, error: true, message });
  }
});
