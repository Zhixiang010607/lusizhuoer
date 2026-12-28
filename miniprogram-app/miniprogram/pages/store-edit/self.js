const { callStaff } = require("../../services/api");
const { requireSession, readSession } = require("../../services/session");

const cleared = { newPassword: "", confirmation: "", visible: false };
const unavailable = "账号信息已变化，请返回后重新进入";
const uncertain = "暂时无法确认密码是否已修改，请先核对实际登录，勿重复提交。";

function matches(account, session) {
  return account && session?.role === "store" && session.uid === account.uid &&
    String(session.staffId) === account.staffId && String(session.storeId) === account.storeId &&
    session.canManageStoreSubaccounts === account.canManageStoreSubaccounts;
}

Page({
  data: { ...cleared, loading: true, busy: false, locked: false, identity: null, error: "" },
  onLoad() {
    const session = requireSession(["store"]);
    if (!session) return;
    this._account = session;
    this._epoch = 0;
    return this.load();
  },
  onShow() {
    if (!this._hidden) return;
    this._hidden = false;
    if (this._submitted) {
      this.setData({ locked: true, error: uncertain, busy: false });
      return;
    }
    return this.load();
  },
  onHide() {
    this._hidden = true;
    this._epoch++;
    this.setData({ ...cleared, identity: null, error: "", loading: false, busy: false });
  },
  onUnload() {
    this._gone = true;
    this._epoch++;
    this.setData({ ...cleared, identity: null });
  },
  active(epoch) {
    return !this._gone && !this._hidden && epoch === this._epoch;
  },
  async readIdentity() {
    if (!matches(this._account, readSession())) return null;
    const { uid, profile } = await callStaff("session");
    if (!profile || !matches(this._account, { ...profile, uid }) ||
        !matches(this._account, readSession()) || profile.accountStatus !== "ACTIVE") return null;
    return {
      name: profile.staffName || profile.storeName,
      role: profile.canManageStoreSubaccounts ? "主账号" : "子账号",
      phone: String(profile.phone || "").replace(/^(\d{3})\d{4}(\d{4})$/, "$1 **** $2"),
      changed: profile.passwordChangedAt || ""
    };
  },
  async load() {
    if (this.data.busy || this._submitted || this._gone || this._hidden) return;
    const epoch = ++this._epoch;
    this.setData({ ...cleared, loading: true, identity: null, error: "" });
    try {
      const identity = await this.readIdentity();
      if (this.active(epoch)) this.setData({ identity, error: identity ? "" : unavailable });
    } catch (error) {
      if (this.active(epoch)) this.setData({ error: /ARCHIVED|INACTIVE/.test(error.code) ?
        "非活跃状态，无法修改" : "账号信息读取失败，请重试" });
    } finally {
      if (this.active(epoch)) this.setData({ loading: false });
    }
  },
  input(event) {
    const key = event.currentTarget.dataset.field;
    if (!this.data.identity || this.data.busy || !["newPassword", "confirmation"].includes(key)) return;
    this.setData({ [key]: event.detail.value, error: "" });
  },
  togglePassword() {
    if (!this.data.busy) this.setData({ visible: !this.data.visible });
  },
  async save() {
    const { identity, newPassword, confirmation } = this.data;
    if (!identity || this._submitted || this.data.busy || this.data.loading || this._hidden || this._gone) return;
    const classes = [/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z\d]/].filter(rule => rule.test(newPassword));
    if (!/^[A-Za-z0-9]/.test(newPassword) || newPassword.length < 8 || newPassword.length > 32 || classes.length < 3) {
      this.setData({ error: "新密码不符合下方的密码规则" });
      return;
    }
    if (newPassword !== confirmation) {
      this.setData({ error: "两次输入的新密码不一致" });
      return;
    }
    const epoch = ++this._epoch;
    this.setData({ ...cleared, busy: true, error: "" });
    try {
      const current = await this.readIdentity();
      if (!this.active(epoch)) return;
      if (!current || current.changed !== identity.changed || current.phone !== identity.phone ||
          current.name !== identity.name || !matches(this._account, readSession())) {
        this.setData({ identity: null, error: unavailable });
        return;
      }
      // The authenticated UID is the only target. Never replay a password write.
      this._submitted = true;
      const result = await callStaff("changeOwnPassword", { newPassword });
      if (!this.active(epoch)) return;
      if (result?.ok !== true) throw new Error();
      this.setData({ identity: null, locked: true });
      if (!matches(this._account, readSession())) {
        this.setData({ error: unavailable });
        return;
      }
      wx.navigateBack({ success: () => wx.showToast({ title: "密码已修改", icon: "success" }),
        fail: () => wx.reLaunch({ url: "/pages/home/index" }) });
    } catch (error) {
      if (!this.active(epoch)) return;
      const inactive = /ARCHIVED|INACTIVE/.test(error.code);
      this.setData({ identity: null, locked: !!this._submitted,
        error: inactive ? "非活跃状态，无法修改" : this._submitted ? uncertain : "账号信息核对失败，未提交，请重新读取" });
    } finally {
      if (this.active(epoch)) this.setData({ busy: false });
    }
  },
  back() {
    if (!this.data.busy) wx.navigateBack();
  }
});
