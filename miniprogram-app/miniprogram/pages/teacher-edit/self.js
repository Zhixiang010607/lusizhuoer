const { callStaff } = require("../../services/api");
const { readSaveResult } = require("../../services/save-result");
const { requireSession, readSession, refreshTeacherName } = require("../../services/session");

const emptySecrets = { newPassword: "", confirmation: "" };
const busyText = "正在操作，请稍后再试";
const inactive = "非活跃状态，无法修改";
function message(error) {
  if (/ARCHIVED|INACTIVE/.test(error.code)) return inactive;
  if (error.code === "TEACHER_EDIT_PENDING") return "其他账号" + busyText;
  if (/PHONE_TAKEN|STALE|BINDING|INVALID/.test(error.code)) return error.message;
  return "暂时无法完成，请稍后再试";
}

Page({
  data: { loading: true, busy: false, locked: false, error: "", password: false,
    teacherName: "", phone: "", originalPhone: "", ...emptySecrets },
  onLoad() {
    const s = requireSession(["teacher"]);
    if (!s) return;
    this._uid = s.uid;
    this._teacherId = s.teacherId;
    return this.load();
  },
  current() {
    const s = !this._gone && readSession();
    return s && s.role === "teacher" && s.uid === this._uid && s.teacherId === this._teacherId;
  },
  onShow() {
    if (!this.data.password && this.data.locked && !this.data.loading && !this.data.busy && this.current()) return this.load();
  },
  onHide() {
    if (this.data.password) this.setData({ ...emptySecrets });
  },
  onUnload() {
    this._gone = true;
  },
  async load() {
    this.setData({ loading: true, locked: true, error: "" });
    try {
      const result = await callStaff("getOwnTeacherProfile");
      if (!this.current()) return;
      this.apply(result);
      if (result.pending?.owned) await this.recover(result.pending.requestId);
    } catch (e) {
      if (this.current()) this.setData({ error: message(e) });
    } finally {
      if (this.current()) this.setData({ loading: false });
    }
  },
  apply(result) {
    const { profile, pending, revision } = result;
    if (!profile?.teacherName || !profile.phone || !revision) throw new Error();
    this._revision = revision;
    this._originalName = profile.teacherName;
    this._passwordRevision = result.passwordRevision;
    this.setData({ teacherName: profile.teacherName, phone: profile.phone, originalPhone: profile.phone,
      locked: !!pending, error: pending && !pending.owned ? (pending.actorName || "其他账号") + busyText : "" });
  },
  input(e) {
    const key = e.currentTarget.dataset.field;
    if (!this.ready() || !(this.data.password ? ["newPassword", "confirmation"] : ["teacherName", "phone"]).includes(key)) return;
    this.setData({ [key]: e.detail.value, error: "" });
  },
  ready() {
    return !!this._revision && !this.data.busy && !this.data.loading && !this.data.locked && this.current();
  },
  back() {
    if (this.data.busy) return;
    if (!this.data.password) return this.leave();
    this.setData({ ...emptySecrets, password: false, error: "" });
    if (this.data.locked) return this.load();
  },
  leave() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: "/pages/home/index" });
  },
  finish(result) {
    this.apply(result);
    if (!result.completed) {
      this.setData({ error: this.data.error || "保存失败，请稍后再试" });
      return;
    }
    this.setData({ locked: true });
    refreshTeacherName(this._uid, result.profile.teacherName);
    wx.showToast({ title: "资料已保存", icon: "success" });
    this.leave();
  },
  async recover(clientRequestId) {
    const result = await readSaveResult(
      () => callStaff("recoverOwnTeacherProfileChange", { clientRequestId }), () => this.current());
    if (!this.current()) return;
    if (result) this.finish(result);
    else this.setData({ locked: true, error: "保存结果暂时无法确认，请稍后返回主页查看" });
  },
  async save() {
    if (!this.ready() || this.data.password) return;
    const teacherName = this.data.teacherName.trim(), phone = this.data.phone.trim();
    if (!teacherName || teacherName.length > 64) return this.setData({ error: "请填写老师姓名" });
    if (!/^1[3-9]\d{9}$/.test(phone)) return this.setData({ error: "请输入11位中国大陆手机号" });
    const clientRequestId = "self_" + Date.now() + "_" + Math.random().toString(36).slice(2);
    this.setData({ busy: true, error: "" });
    try {
      const result = await callStaff("saveOwnTeacherProfile", { teacherName, phone, clientRequestId, revision: this._revision });
      if (!this.current()) return;
      if (result.completed || result.failed) this.finish(result);
      else await this.recover(clientRequestId);
    } catch (e) {
      if (!this.current()) return;
      if (e.submissionUncertain || /UNAVAILABLE|AUTH_UNCONFIRMED/.test(e.code)) await this.recover(clientRequestId);
      else if (/PENDING|STALE/.test(e.code)) {
        await this.load();
        if (this.current() && !this.data.error) this.setData({ error: "资料已更新，请重新填写" });
      } else this.setData({ error: message(e), locked: /INACTIVE|ARCHIVED|SELF_ONLY/.test(e.code) });
    } finally {
      if (this.current()) this.setData({ busy: false });
    }
  },
  editPassword() {
    if (!this.ready() || this.data.password) return;
    if (this.data.phone !== this.data.originalPhone || this.data.teacherName !== this._originalName) {
      return this.setData({ error: "请先保存修改后的资料" });
    }
    this.setData({ password: true, error: "", ...emptySecrets });
  },
  async savePassword() {
    if (!this.ready() || !this.data.password) return;
    const { newPassword: pass, confirmation } = this.data;
    const groups = [/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z\d]/].filter(r => r.test(pass)).length;
    if (groups < 3 || pass.length < 8 || pass.length > 32 || !/^[A-Za-z0-9]/.test(pass)) return this.setData({ error: "请按下方规则设置新密码" });
    if (pass !== confirmation) return this.setData({ error: "两次输入的新密码不一致" });
    this.setData({ busy: true, error: "" });
    try {
      const result = await callStaff("changeOwnTeacherPassword", { newPassword: pass,
        passwordRevision: this._passwordRevision, clientRequestId: "password_" + Date.now() });
      if (result?.ok !== true) throw new Error();
    } catch (e) {
      if (!this.current()) return;
      const uncertain = e.submissionUncertain || /AUTH_PASSWORD_UNCONFIRMED|DATABASE_ERROR/.test(e.code);
      this.setData({ busy: false, ...emptySecrets,
        error: uncertain ? "暂时无法确认修改结果，请稍后再试" : message(e),
        locked: !!uncertain || /ARCHIVED|INACTIVE|STALE|PENDING/.test(e.code) });
      return;
    }
    if (!this.current()) return;
    this.setData({ ...emptySecrets, locked: true });
    wx.showToast({ title: "密码已修改", icon: "success" });
    this.leave();
  }
});
