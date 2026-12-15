const { callStaff, callTeacherCreate } = require("../../services/api");
const { readSaveResult } = require("../../services/save-result");
const { requireSession } = require("../../services/session");
const { displayDateTimeAny } = require("../../services/query-tools");
const rechargeIntent = require("../../services/teacher-experience-recharge");
const { attendanceMap } = require("../../services/attendance-map");
const { requireTeamAccess } = require("../../services/teacher-team");

function text(...values) { return String(values.find((value) => value !== undefined && value !== null && String(value).trim()) || "").trim(); }
function number(row, names, fallback = 0) { for (const name of names) { const value = Number(row && row[name]); if (Number.isFinite(value)) return value; } return fallback; }
function optionalNumber(row, names) { for (const name of names) { const raw = row && row[name]; if (raw === null || raw === undefined || raw === "") continue; const value = Number(raw); if (Number.isFinite(value)) return value; } return null; }
function archived(staff = {}) {
  const authoritative = [staff.account_status, staff.teacher_status].map((value) => text(value).toUpperCase()).filter((value) => ["ACTIVE", "ARCHIVED"].includes(value));
  return authoritative.length ? authoritative.includes("ARCHIVED") : [staff.status, staff.profile_status].map((value) => text(value).toUpperCase()).includes("ARCHIVED");
}
function formatTime(...values) {
  const formatted = displayDateTimeAny(...values);
  return formatted === "—" ? "未记录" : formatted;
}
function historyType(value) {
  const code = text(value).toUpperCase();
  return ({
    TOP_UP: "额度充值", RECHARGE: "额度充值",
    CONFIGURATION: "配置额度", CONFIGURED: "配置额度", CREATE: "配置额度",
    REMOVED: "删除配置", REMOVE: "删除配置", DELETED: "删除配置",
    MONTHLY_RESET: "月度更新", RESET: "月度更新",
    EXPERIENCE: "体验核销", USAGE: "体验核销", CONSUMPTION: "体验核销"
  })[code] || "额度变更";
}
function entitlement(row = {}) {
  return {
    id: text(row.id, row.entitlementId, row.entitlement_id), productId: text(row.productId, row.product_id), productCode: text(row.productCode, row.product_code),
    productName: text(row.productName, row.product_name) || "未命名产品", productStatus: (text(row.productStatus, row.product_status) || "ACTIVE").toUpperCase(),
    monthlyAllowance: number(row, ["monthlyAllowance", "monthly_allowance"]), usedCount: number(row, ["usedCount", "used_count"]),
    monthlyExperienceCount: number(row, ["monthlyExperienceCount", "monthly_experience_count", "usedCount", "used_count"]),
    monthlyRechargeCount: number(row, ["monthlyRechargeCount", "monthly_recharge_count"]),
    availableCount: number(row, ["availableCount", "available_count"]),
    totalExperienceCount: optionalNumber(row, ["totalExperienceCount", "total_experience_count", "totalUsedCount", "total_used_count"]),
    productArchived: (text(row.productStatus, row.product_status) || "ACTIVE").toUpperCase() === "ARCHIVED"
  };
}
function totalRow(row = {}) { return { productId: text(row.productId, row.product_id), productCode: text(row.productCode, row.product_code), productName: text(row.productName, row.product_name) || "未命名产品", productStatus: (text(row.productStatus, row.product_status) || "ARCHIVED").toUpperCase(), totalExperienceCount: number(row, ["totalExperienceCount", "total_experience_count", "totalUsedCount", "total_used_count"]) }; }
function historyRow(row = {}, index = 0) {
  const count = number(row, ["unitCount", "unit_count", "deltaCount", "delta_count", "count", "amount"]);
  return { key: `${text(row.id, row.ledgerId, row.ledger_id, row.createdAt, row.created_at, row.occurredAt, row.occurred_at) || "history"}-${index}`, at: formatTime(row.createdAt, row.created_at, row.occurredAt, row.occurred_at, row.eventAt, row.event_at, row.at), type: historyType(text(row.eventType, row.event_type, row.type, row.recordType, row.record_type)), productName: text(row.productName, row.product_name) || "未命名产品", productCode: text(row.productCode, row.product_code), count, countText: `${count > 0 ? "+" : ""}${count} 次`, note: text(row.note, row.message, row.reason), actorName: text(row.actorName, row.actor_name, row.createdByName, row.created_by_name, row.operatorName, row.operator_name) || "系统／总部" };
}
function summaryRows(rows, totals) {
  const map = new Map(rows.map((row) => [row.productId, { ...row }]));
  totals.forEach((total) => { const current = map.get(total.productId); if (current) current.totalExperienceCount = total.totalExperienceCount; else map.set(total.productId, { ...total, monthlyAllowance: 0, usedCount: 0, monthlyExperienceCount: 0, monthlyRechargeCount: 0, availableCount: 0, productArchived: total.productStatus === "ARCHIVED" }); });
  return [...map.values()].map((row) => ({ ...row, totalDisplay: row.totalExperienceCount === null ? row.usedCount : row.totalExperienceCount })).sort((left, right) => left.productName.localeCompare(right.productName, "zh-CN"));
}
function validPassword(value) { const password = String(value || ""); const groups = [/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z\d]/].filter((rule) => rule.test(password)).length; return password.length >= 8 && password.length <= 32 && /^[A-Za-z0-9]/.test(password) && groups >= 3; }
function confirm(content, confirmText) { return new Promise((resolve) => wx.showModal({ title: "请确认", content, confirmText, success: (result) => resolve(result.confirm), fail: () => resolve(false) })); }
function faceReplacementKey(teacherId) { return `hq_teacher_attendance_face_replacement:${requireSession(["hq"])?.uid}:${text(teacherId)}`; }
function faceReplacementRequestId(teacherId) {
  const key = faceReplacementKey(teacherId);
  const pending = wx.getStorageSync(key);
  if (pending && text(pending.clientRequestId)) return "";
  const clientRequestId = `face-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  wx.setStorageSync(key, { clientRequestId, teacherId: text(teacherId), createdAt: Date.now() });
  const saved = wx.getStorageSync(key);
  if (!saved || text(saved.clientRequestId) !== clientRequestId) throw new Error("无法保存重新扫脸防重复提交编号，已停止提交");
  return clientRequestId;
}
const REQUEST_EPOCH_KEYS = Object.freeze(["_loadRequestEpoch", "_profileRequestEpoch", "_productsRequestEpoch", "_experienceRequestEpoch", "_workRequestEpoch", "_mutationRequestEpoch"]);
function bump(page, key) { const epoch = (page[key] || 0) + 1; page[key] = epoch; return epoch; }
function current(page, key, epoch) { return !page._unloaded && page[key] === epoch; }
function productSnapshot(products) { return Object.freeze((products || []).map((item) => Object.freeze({ ...item }))); }
function emptyExperienceState() {
  return {
    entitlements: [], summaryRows: [], history: [], configureProducts: [], configureLabels: [],
    configureIndex: 0, configureProductId: "", rechargeProducts: [], rechargeLabels: [], rechargeIndex: 0, rechargeProductId: "",
    overview: { available: 0, used: 0, lifetime: 0, activeProducts: 0 }
  };
}
function experienceState(data, productSource, selected) {
  const rows = (data.entitlements || []).map(entitlement).filter((row) => row.productId);
  const totals = (data.experienceTotals || []).map(totalRow).filter((row) => row.productId);
  const history = (data.history || data.ledger || data.events || data.records || []).map(historyRow);
  const configured = new Set(rows.map((row) => row.productId));
  const products = (productSource || []).map((product) => ({
    id: text(product.id, product.product_id), code: text(product.product_code, product.productCode),
    name: text(product.product_name, product.productName), status: (text(product.product_status, product.productStatus) || "ACTIVE").toUpperCase()
  }));
  const configureProducts = products.filter((product) => product.status === "ACTIVE" && !configured.has(product.id));
  const rechargeProducts = rows.filter((row) => row.productStatus === "ACTIVE");
  const summary = summaryRows(rows, totals);
  const configureProductId = configureProducts.some((item) => item.id === selected.configureProductId)
    ? selected.configureProductId : configureProducts[0] && configureProducts[0].id || "";
  const rechargeProductId = rechargeProducts.some((item) => item.productId === selected.rechargeProductId)
    ? selected.rechargeProductId : rechargeProducts[0] && rechargeProducts[0].productId || "";
  return {
    entitlements: rows, summaryRows: summary, history,
    configureProducts, configureLabels: configureProducts.map((item) => item.name),
    configureIndex: Math.max(0, configureProducts.findIndex((item) => item.id === configureProductId)), configureProductId,
    rechargeProducts, rechargeLabels: rechargeProducts.map((item) => item.productName),
    rechargeIndex: Math.max(0, rechargeProducts.findIndex((item) => item.productId === rechargeProductId)), rechargeProductId,
    overview: { activeProducts: rechargeProducts.length }
  };
}
function exactRechargeProof(result, intent) {
  const recharge = result && result.recharge || {};
  const entitlement = result && result.entitlement || {};
  const rechargeId = text(recharge.id, recharge.rechargeId, recharge.recharge_id);
  const productId = text(entitlement.productId, entitlement.product_id);
  const unitCount = number(recharge, ["unitCount", "unit_count"], NaN);
  const before = number(recharge, ["availableBeforeCount", "available_before_count"], NaN);
  const after = number(recharge, ["availableAfterCount", "available_after_count"], NaN);
  if (!rechargeId || productId !== intent.productId || unitCount !== intent.unitCount
      || !Number.isFinite(before) || !Number.isFinite(after) || after - before !== intent.unitCount) {
    throw new Error("服务端未返回与原请求完全一致的体验充值证明，防重复提交锁仍保留");
  }
  return { rechargeId };
}
function definitiveRechargeRejection(error) {
  if (error && (error.submissionUncertain === true || error.transportUncertain === true)) return false;
  return [
    "BAD_REQUEST", "FORBIDDEN", "UNAUTHENTICATED", "ARCHIVED",
    "TEACHER_EXPERIENCE_QUOTA_NOT_CONFIGURED", "MASTER_DATA_NOT_ACTIVE"
  ].includes(text(error && error.code).toUpperCase());
}

function shanghaiMonth() {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}
function shiftMonth(month, delta) {
  const [year, number] = String(month).split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}
function monthTitle(month) {
  const [year, number] = String(month).split("-");
  return `${year}年${Number(number)}月`;
}
function monthNavigationState(month, maximum = shanghaiMonth()) {
  return {
    canNextWorkMonth: shiftMonth(month, 1) <= maximum,
    canNextWorkYear: shiftMonth(month, 12) <= maximum,
    workMonthPickerEnd: maximum
  };
}
function durationText(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "尚未形成完整工时";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours} 小时 ${minutes} 分钟`;
}
function calendarCells(month, serverToday, employmentStartDate, attendance, reports) {
  const [year, number] = String(month).split("-").map(Number);
  const first = new Date(Date.UTC(year, number - 1, 1));
  const mondayOffset = (first.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const attendanceByDate = new Map();
  (attendance || []).forEach((record) => {
    const date = text(record.attendanceDate);
    if (!attendanceByDate.has(date)) attendanceByDate.set(date, {});
    attendanceByDate.get(date)[text(record.attendanceType)] = record;
  });
  const reportByDate = new Map((reports || []).map((report) => [text(report.reportDate), report]));
  const cells = [];
  for (let index = 0; index < 42; index += 1) {
    const day = index - mondayOffset + 1;
    if (day < 1 || day > daysInMonth) {
      cells.push({ key: `blank-${index}`, blank: true });
      continue;
    }
    const date = `${month}-${String(day).padStart(2, "0")}`;
    const future = Boolean(serverToday && date > serverToday);
    const notEmployed = Boolean(employmentStartDate && date < employmentStartDate);
    const dayAttendance = attendanceByDate.get(date) || {};
    const report = reportByDate.get(date) || null;
    cells.push({
      key: date, date, day, blank: false, future, notEmployed,
      clockIn: dayAttendance.CLOCK_IN || null,
      clockOut: dayAttendance.CLOCK_OUT || null,
      report,
      clockInState: dayAttendance.CLOCK_IN ? "done" : notEmployed ? "not-employed" : future ? "future" : "missing",
      clockOutState: dayAttendance.CLOCK_OUT ? "done" : notEmployed ? "not-employed" : future ? "future" : "missing",
      reportState: report ? "done" : notEmployed ? "not-employed" : future ? "future" : "missing"
    });
  }
  return cells;
}
function selectedWorkDay(cell) {
  if (!cell || cell.blank) return null;
  const clockIn = cell.clockIn || null;
  const clockOut = cell.clockOut || null;
  const duration = clockIn && clockOut
    ? Math.max(0, (new Date(clockOut.checkedInAt).getTime() - new Date(clockIn.checkedInAt).getTime()) / 1000)
    : NaN;
  return {
    date: cell.date,
    future: cell.future,
    notEmployed: cell.notEmployed,
    clockIn: clockIn ? { ...clockIn, ...attendanceMap(clockIn), timeText: formatTime(clockIn.checkedInAt) } : null,
    clockOut: clockOut ? { ...clockOut, ...attendanceMap(clockOut), timeText: formatTime(clockOut.checkedInAt) } : null,
    workDurationText: durationText(duration),
    report: cell.report || null
  };
}

Page({
  data: {
    teamScope:false, teamReady:false, teamLeader:false, teamMemberCount:0, teamAssignedLeader:"", teamMutating:false, teamError:"",
    punchKind: "clockIn",
    teacherRef: "", staff: null, teacherId: "", profile: {}, loading: true, mutating: "", message: "", error: false,
    entitlements: [], summaryRows: [], history: [],
    products: [], configureProducts: [], configureLabels: [], configureIndex: 0, configureProductId: "", monthlyAllowance: "",
    rechargeProducts: [], rechargeLabels: [], rechargeIndex: 0, rechargeProductId: "", rechargeCount: "", rechargeNote: "", rechargePending: false,
    overview: { available: 0, used: 0, lifetime: 0, activeProducts: 0 }, newPassword: "", newPasswordVisible: false,
    activeSection: "home", workMode: "attendance", workMonth: shanghaiMonth(), workMonthTitle: monthTitle(shanghaiMonth()),
    ...monthNavigationState(shanghaiMonth()), employmentStartDate: "",
    weekdays: ["一", "二", "三", "四", "五", "六", "日"], calendarDays: [], selectedWorkDate: "", selectedWorkDay: null,
    workLoading: false, workLoadedMonth: "", serverToday: "", facePicking: false, faceCaptureReady: false, faceConsent: false,
    faceProfile: null, faceProfileError: "", faceProfileLoading: false, facePending: false,
    faceResultToast: "", faceResultToastError: false
  },
  async onLoad(options) {
    if(options.scope==="TEAM"){
      this._unloaded=false;this.setData({teamScope:true,teacherId:String(options.teacherId||""),teacherRef:String(options.teacherId||"")});
      try{await requireTeamAccess();if(!this._unloaded){await this.loadTeamProfile();this._teamLoaded=true;}}catch(e){if(!this._unloaded)this.setData({loading:false,staff:null,message:e.message,error:true});}
      return;
    }
    if (!requireSession(["hq"])) return;
    this._unloaded = false;
    this._exactTeacherId=Boolean(options.teacherId);
    this.setData({ teacherRef: decodeURIComponent(options.teacherId || options.teacherRef || "") });
    this.syncRechargePending();
    wx.setNavigationBarTitle({ title: "露思卓儿" });
    this.load();
  },
  onShow(){if(this._needsProfileRefresh && !this.data.teamScope){this._needsProfileRefresh=false;this.load();}if(this.data.teacherId&&!this.data.teamScope)this.loadFaceProfile();if(this.data.teamScope&&this._teamLoaded)this.loadTeamProfile();else if(this.data.staff&&!this.data.teamScope)this.loadTeamState();},
  onHide() { this._faceViewEpoch = (this._faceViewEpoch || 0) + 1; this.setData({ faceProfile: null }); },
  onUnload() {
    this._unloaded = true;
    if (this._faceResultToastTimer) clearTimeout(this._faceResultToastTimer);
    REQUEST_EPOCH_KEYS.forEach((key) => bump(this, key));
    bump(this,"_teamEpoch");
  },
  async onPullDownRefresh() {
    try {
      await this.load();
      const home = this.selectComponent("#teacher-workspace");
      if (home) await home.retry();
    } finally { wx.stopPullDownRefresh(); }
  },
  editProfile(){
    if (this.data.profile?.archived) return wx.showToast({title:"非活跃状态，无法修改",icon:"none"});
    if(!this.data.teamScope && !this.data.mutating && this.data.teacherId && requireSession(["hq"])) wx.navigateTo({url:`/pages/teacher-edit/index?teacherId=${encodeURIComponent(this.data.teacherId)}`});},
  back() { wx.navigateBack(); },
  switchSection(event) {
    const section = text(event.currentTarget.dataset.section);
    if (!["home", "basic", "configuration", "work"].includes(section) && section !== "personnel") return;
    if(this.data.teamScope&&!["home","work"].includes(section))return;
    if(section==="personnel"&&!this.data.teamLeader)return;
    if (section !== "basic" && this.data.activeSection === "basic") {
      this.setData({ facePicking: false, faceCaptureReady: false, faceConsent: false });
    }
    this.setData({ activeSection: section, message: "", error: false });
    if (section === "work" && this.data.workLoadedMonth !== this.data.workMonth) this.loadWorkMonth();
  },
  switchWorkMode(event) {
    const mode = text(event.currentTarget.dataset.mode);
    if (!["attendance", "report"].includes(mode)) return;
    this.setData({ workMode: mode });
  },
  profileView(staff) {
    const name = text(staff.staff_name, staff.teacher_name) || "老师";
    return { name, initials: Array.from(name)[0] || "师", phone: text(staff.phone) || "未填写", archived: archived(staff), authUid: text(staff.auth_uid) };
  },
  async loadFaceProfile(afterSave = false) {
    if (this.data.teamScope || !this.data.teacherId || !requireSession(["hq"]) || (this.data.mutating === "face" && afterSave !== true)) return;
    const epoch = this._faceViewEpoch = (this._faceViewEpoch || 0) + 1, teacherId = this.data.teacherId;
    const key = faceReplacementKey(teacherId);
    const live = () => !this._unloaded && epoch === this._faceViewEpoch && teacherId === this.data.teacherId &&
      !this.data.teamScope && requireSession(["hq"]) && key === faceReplacementKey(teacherId);
    this.setData({ faceProfileLoading: true, faceProfileError: "", faceProfile: null });
    try {
      const clientRequestId = text(wx.getStorageSync(key)?.clientRequestId);
      this.setData({ facePending: !!clientRequestId });
      const read = async () => {
        const value = await callTeacherCreate({ action: "getTeacherFaceProfile", teacherId, clientRequestId });
        if (text(value?.teacherId) !== text(teacherId) || typeof value.enrolled !== "boolean") throw new Error("人脸档案读取失败");
        return value;
      };
      const value = clientRequestId ? await readSaveResult(read, live, r => r.requestCompleted === true, false) : await read();
      if (!live()) return;
      if (!value) {
        this.setData({ message: "暂时无法获取保存结果，再次进入时会自动更新", error: true });
        return;
      }
      if (clientRequestId) {
        if (wx.getStorageSync(key)?.clientRequestId !== clientRequestId) return;
        wx.removeStorageSync(key);
        this.selectComponent("#attendance-face-capture")?.reset();
        this.setData({ facePending: false, faceCaptureReady: false, faceConsent: false,
          message: value.requestCompleted ? "照片已保存" : "暂未查到本次保存记录，已刷新档案", error: !value.requestCompleted });
      }
      this.setData({ faceProfile: { ...value, updatedText: displayDateTimeAny(value.updatedAt, "") } });
    } catch (e) { if (live()) this.setData({ faceProfileError: e.message || "人脸档案读取失败" }); }
    finally { if (!this._unloaded && epoch === this._faceViewEpoch) this.setData({ faceProfileLoading: false }); }
  },
  facePhotoError() { this.setData({ faceProfile: null, faceProfileError: "照片链接已失效，请重新读取。" }); },
  async load() {
    if(this.data.teamScope)return this.loadTeamProfile();
    if (this._unloaded) return;
    const request = Object.freeze({
      epoch: bump(this, "_loadRequestEpoch"), profileEpoch: bump(this, "_profileRequestEpoch"),
      productsEpoch: bump(this, "_productsRequestEpoch"), invalidatedExperienceEpoch: bump(this, "_experienceRequestEpoch"),
      teacherRef: text(this.data.teacherRef)
    });
    this.setData({ loading: true, message: "", error: false });
    try {
      const [staffResult, productResult] = await Promise.all([callStaff("listStaff", Object.freeze({ role: "teacher" })), callStaff("listProducts")]);
      if (!current(this, "_loadRequestEpoch", request.epoch)) return;
      const staff = (staffResult.staff || []).find((item) => this._exactTeacherId ? text(item.teacher_id)===request.teacherRef : [item.auth_uid, item.id, item.staff_id, item.teacher_id, item.teacher_code, item.person_code].map(text).includes(request.teacherRef));
      if (!staff) throw new Error("未找到该老师账号或老师主档");
      const teacherId = text(staff.teacher_id, staff.teacherId);
      if (!/^\d+$/.test(teacherId)) throw new Error("老师资料缺少有效数据库编号");
      const products = productSnapshot(productResult.products);
      const patch = { teacherId };
      if (current(this, "_profileRequestEpoch", request.profileEpoch)) Object.assign(patch, { staff, profile: this.profileView(staff) });
      if (current(this, "_productsRequestEpoch", request.productsEpoch)) patch.products = products;
      this.setData(patch);
      this.loadTeamState();
      this.loadFaceProfile();
      try {
        await this.loadExperience({ teacherId, products });
      } catch (error) {
        if (current(this, "_loadRequestEpoch", request.epoch)) this.setData({ message: error.message || "老师体验数据读取失败", error: true });
      }
    } catch (error) {
      if (!current(this, "_loadRequestEpoch", request.epoch)) return;
      const patch = { message: error.message || "老师主页读取失败", error: true };
      if (current(this, "_profileRequestEpoch", request.profileEpoch)) Object.assign(patch, { staff: null, teacherId: "", profile: {} });
      if (current(this, "_productsRequestEpoch", request.productsEpoch)) patch.products = [];
      if (current(this, "_experienceRequestEpoch", request.invalidatedExperienceEpoch)) Object.assign(patch, emptyExperienceState());
      this.setData(patch);
    } finally {
      if (current(this, "_loadRequestEpoch", request.epoch)) this.setData({ loading: false });
    }
  },
  async loadTeamProfile(){
    const epoch=bump(this,"_teamEpoch");this.setData({loading:true,staff:null,entitlements:[],calendarDays:[],selectedWorkDay:null,message:"",error:false});
    try{const [r,q]=await Promise.all([callStaff("getTeamTeacherProfile",{teacherId:this.data.teacherId}),callStaff("getTeamTeacherEntitlements",{teacherId:this.data.teacherId})]);if(!current(this,"_teamEpoch",epoch))return;
      const t=r.teacher,staff={teacher_id:t.teacherId,teacher_name:t.teacherName,phone:t.phone,teacher_status:t.teacherStatus,account_status:t.accountStatus};
      this.setData({staff,profile:this.profileView(staff),entitlements:(q.entitlements||[]).map(entitlement)});
      if(this.data.activeSection==="work")await this.loadWorkMonth();
    }catch(e){if(current(this,"_teamEpoch",epoch))this.setData({staff:null,entitlements:[],calendarDays:[],selectedWorkDay:null,message:e.message||"成员资料读取失败",error:true});}
    finally{if(current(this,"_teamEpoch",epoch))this.setData({loading:false});}
  },
  async loadTeamState(){
    if(this.data.teamScope||!this.data.teacherId)return;const epoch=bump(this,"_teamEpoch");this.setData({teamReady:false,teamError:"",teamAssignedLeader:""});
    try{const r=await callStaff("getTeacherTeam",{teacherId:this.data.teacherId});if(!current(this,"_teamEpoch",epoch))return;const leader=r.teacher.isTeamLeader===true;this.setData({teamReady:true,teamLeader:leader,teamMemberCount:Number(r.members.total||0),teamAssignedLeader:r.teacher.assignedLeaderName||"",...(!leader&&this.data.activeSection==="personnel"?{activeSection:"basic"}:{})});}
    catch(e){if(current(this,"_teamEpoch",epoch))this.setData({teamReady:false,teamLeader:false,teamAssignedLeader:"",teamError:e.message||"组长状态读取失败",...(this.data.activeSection==="personnel"?{activeSection:"basic"}:{})});}
  },
  async toggleTeamLeader(){
    if(this.data.teamScope||!this.data.teamReady||this.data.teamMutating||this.data.mutating)return;
    const enabled=!this.data.teamLeader;
    if(enabled&&(this.data.profile.archived||this.data.teamAssignedLeader))return;
    if(!await confirm(enabled?"将该老师设置为小组长？之后由总部分配普通老师。":`取消组长后，当前 ${this.data.teamMemberCount} 位成员会全部释放为未分配状态。原业务、考勤和日报保留。`,enabled?"设为组长":"取消组长"))return;
    this.setData({teamMutating:true,teamError:""});let message="";try{await callStaff("setTeacherTeamLeader",{teacherId:this.data.teacherId,enabled});}catch(e){message=e.message||"结果暂未确认，请刷新后核对";}finally{if(!this._unloaded){await this.loadTeamState();if(!this._unloaded)this.setData({teamMutating:false,teamError:message||this.data.teamError});}}
  },
  async refreshStaff() {
    const request = Object.freeze({
      epoch: bump(this, "_profileRequestEpoch"), teacherId: text(this.data.teacherId), teacherRef: text(this.data.teacherRef)
    });
    try {
      const result = await callStaff("listStaff", Object.freeze({ role: "teacher" }));
      const staff = (result.staff || []).find((item) => text(item.teacher_id) === request.teacherId || [item.auth_uid, item.id, item.person_code].map(text).includes(request.teacherRef));
      if (!staff) throw new Error("状态修改后未能重新读取老师资料");
      if (!current(this, "_profileRequestEpoch", request.epoch)) return null;
      this.setData({ staff, profile: this.profileView(staff) });
      return staff;
    } catch (error) {
      if (!current(this, "_profileRequestEpoch", request.epoch)) return null;
      this.setData({ staff: null, profile: {} });
      throw error;
    }
  },
  async loadExperience(options = {}) {
    const teacherId = text(options.teacherId, this.data.teacherId);
    if (!teacherId) throw new Error("老师资料缺少有效数据库编号");
    const request = Object.freeze({
      epoch: bump(this, "_experienceRequestEpoch"), teacherId,
      products: productSnapshot(options.products || this.data.products)
    });
    try {
      const data = await callStaff("getTeacherExperienceEntitlements", Object.freeze({ teacherId: request.teacherId }));
      if (!current(this, "_experienceRequestEpoch", request.epoch)) return false;
      const selected = { configureProductId: this.data.configureProductId, rechargeProductId: this.data.rechargeProductId };
      this.setData(experienceState(data, request.products, selected));
      return true;
    } catch (error) {
      if (!current(this, "_experienceRequestEpoch", request.epoch)) return false;
      this.setData(emptyExperienceState());
      throw error;
    }
  },
  async loadWorkMonth(options = {}) {
    const teacherId = text(options.teacherId, this.data.teacherId);
    const month = text(options.month, this.data.workMonth);
    if (!teacherId || !/^\d{4}-\d{2}$/.test(month)) return false;
    const epoch = bump(this, "_workRequestEpoch");
    this.setData({ workLoading: true, message: "", error: false });
    try {
      const result = this.data.teamScope ? await callStaff("getTeamTeacherWorkMonth", Object.freeze({teacherId,month})) : await callStaff("getHqTeacherWorkMonth", Object.freeze({ teacherId, month }));
      if (!current(this, "_workRequestEpoch", epoch)) return false;
      const employmentStartDate = text(result.teacher?.employmentStartDate);
      const maximum = text(result.serverToday).slice(0, 7) || shanghaiMonth();
      const days = calendarCells(month, text(result.serverToday), employmentStartDate, result.attendance, result.reports);
      const preferredDate = this.data.selectedWorkDate.startsWith(`${month}-`)
        ? this.data.selectedWorkDate
        : text(result.serverToday).startsWith(`${month}-`) ? text(result.serverToday) : `${month}-01`;
      const selected = days.find((cell) => cell.date === preferredDate) || days.find((cell) => !cell.blank);
      this.setData({
        calendarDays: days,
        selectedWorkDate: selected?.date || "",
        selectedWorkDay: selectedWorkDay(selected),
        workLoadedMonth: month,
        serverToday: text(result.serverToday),
        employmentStartDate,
        workMonthTitle: monthTitle(month),
        ...monthNavigationState(month, maximum)
      });
      return true;
    } catch (error) {
      if (current(this, "_workRequestEpoch", epoch)) {
        this.setData({ ...(this.data.teamScope ? { staff: null, entitlements: [] } : {}), calendarDays: [], selectedWorkDay: null, workLoadedMonth: "", message: error.message || "考勤日报月历读取失败", error: true });
      }
      return false;
    } finally {
      if (current(this, "_workRequestEpoch", epoch)) this.setData({ workLoading: false });
    }
  },
  changeWorkMonth(event) {
    if (this.data.workLoading) return;
    const workMonth = shiftMonth(this.data.workMonth, Number(event.currentTarget.dataset.delta || 0));
    if (workMonth > this.data.workMonthPickerEnd) return;
    this.setData({ workMonth, workMonthTitle: monthTitle(workMonth), selectedWorkDate: "", selectedWorkDay: null, ...monthNavigationState(workMonth, this.data.workMonthPickerEnd) });
    this.loadWorkMonth({ month: workMonth });
  },
  chooseWorkMonth(event) {
    if (this.data.workLoading) return;
    const workMonth = text(event.detail?.value).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(workMonth) || workMonth > this.data.workMonthPickerEnd) return;
    this.setData({ workMonth, workMonthTitle: monthTitle(workMonth), selectedWorkDate: "", selectedWorkDay: null, ...monthNavigationState(workMonth, this.data.workMonthPickerEnd) });
    this.loadWorkMonth({ month: workMonth });
  },
  selectWorkDate(event) {
    const date = text(event.currentTarget.dataset.date);
    const cell = this.data.calendarDays.find((item) => item.date === date);
    if (!cell || cell.blank) return;
    this.setData({ selectedWorkDate: date, selectedWorkDay: selectedWorkDay(cell) });
  },
  choosePunch(event) { const kind = text(event.detail?.kind); if (["clockIn", "clockOut"].includes(kind)) this.setData({ punchKind: kind }); },
  openAttendanceMap(event) {
    const kind = text(event.currentTarget.dataset.kind);
    const record = this.data.selectedWorkDay && this.data.selectedWorkDay[kind];
    if (!record) return;
    const { mapReady, latitude, longitude } = attendanceMap(record);
    if (!mapReady) return;
    wx.openLocation({
      latitude, longitude, scale: 18,
      name: text(record.placeName) || `${kind === "clockIn" ? "上班" : "下班"}打卡位置`,
      address: text(record.formattedAddress) || `${record.latitude}, ${record.longitude}`
    });
  },
  faceChoosing(event) { this.setData({ facePicking: event.detail.busy }); },
  faceCaptureChange(event) { this.setData({ faceCaptureReady: Boolean(event.detail?.ready), faceConsent: false }); },
  faceConsentChange(event) { this.setData({ faceConsent: (event.detail.value || []).includes("consent") }); },
  showFaceResultToast(message, error = false) {
    if (this._faceResultToastTimer) clearTimeout(this._faceResultToastTimer);
    this.setData({ faceResultToast: message, faceResultToastError: error });
    this._faceResultToastTimer = setTimeout(() => {
      if (!this._unloaded) this.setData({ faceResultToast: "", faceResultToastError: false });
    }, error ? 4200 : 2800);
  },
  async replaceAttendanceFace() {
    if (this.data.teamScope || !requireSession(["hq"]) || this.data.mutating || this.data.facePicking || this.data.facePending ||
        this.data.profile.archived || !this.data.faceConsent || !this.data.faceCaptureReady) return;
    const teacherId = text(this.data.teacherId);
    const key = faceReplacementKey(teacherId);
    const capture = this.selectComponent("#attendance-face-capture")?.getCapture();
    if (!capture?.imageBase64) return this.setData({ message: "请先拍摄或选择老师本人正脸照片。", error: true });
    if (!await confirm(`确认用这张照片更新“${this.data.profile.name}”的考勤人脸档案？历史打卡不会改变。`, "确认重录")) return;
    if (this._unloaded || this.data.mutating || this.data.profile.archived || !this.data.faceConsent ||
        this.data.teamScope || !teacherId || text(this.data.teacherId) !== teacherId || this.data.facePicking ||
        this.selectComponent("#attendance-face-capture")?.getCapture()?.imageBase64 !== capture.imageBase64 ||
        !requireSession(["hq"]) || key !== faceReplacementKey(teacherId) || this.data.facePending) return;
    const epoch = bump(this, "_mutationRequestEpoch");
    const live = () => current(this, "_mutationRequestEpoch", epoch) && text(this.data.teacherId) === teacherId &&
      !this.data.teamScope && requireSession(["hq"]) && key === faceReplacementKey(teacherId);
    bump(this, "_faceViewEpoch");
    this.setData({ mutating: "face", faceProfileLoading: false, message: "正在检查照片并替换考勤人脸…", error: false });
    let clientRequestId;
    try {
      clientRequestId = faceReplacementRequestId(teacherId);
      if (!clientRequestId) return await this.loadFaceProfile(true);
      const result = await callTeacherCreate({
        action: "replaceTeacherAttendanceFace", teacherId,
        clientRequestId,
        consent: true, imageBase64: capture.imageBase64
      });
      if (!live() || wx.getStorageSync(key)?.clientRequestId !== clientRequestId) return;
      if (result?.attendanceFaceEnrolled !== true || (result.teacherId && text(result.teacherId) !== teacherId)) {
        return await this.loadFaceProfile(true);
      }
      wx.removeStorageSync(faceReplacementKey(teacherId));
      this.selectComponent("#attendance-face-capture")?.reset();
      await this.loadFaceProfile(true);
      if (!live()) return;
      this.setData({
        faceCaptureReady: false, faceConsent: false,
        message: result.cleanupPending ? "新考勤人脸已生效；旧外部档案正在等待清理。" : "考勤人脸已重新录入，历史打卡不受影响。",
        error: false
      });
      this.showFaceResultToast("重新扫脸成功，新的考勤人脸已生效");
      if (this.data.workLoadedMonth) this.loadWorkMonth();
    } catch (error) {
      if (!live()) return;
      if (clientRequestId && (error.submissionUncertain || error.transportUncertain ||
          !error.code || /UNCERTAIN|TIMEOUT|BUSINESS_REQUEST_FAILED/.test(error.code))) return await this.loadFaceProfile(true);
      if (clientRequestId && wx.getStorageSync(key)?.clientRequestId === clientRequestId) wx.removeStorageSync(key);
      const message = error.message || "照片保存失败";
      this.showFaceResultToast(message, true);
      this.setData({ message, error: true });
    } finally {
      if (current(this, "_mutationRequestEpoch", epoch)) this.setData({ mutating: "" });
    }
  },
  chooseConfigureProduct(event) { const index = Number(event.detail.value || 0); this.setData({ configureIndex: index, configureProductId: this.data.configureProducts[index] && this.data.configureProducts[index].id || "" }); },
  chooseRechargeProduct(event) { const index = Number(event.detail.value || 0); this.setData({ rechargeIndex: index, rechargeProductId: this.data.rechargeProducts[index] && this.data.rechargeProducts[index].productId || "" }); },
  input(event) { const field = event.currentTarget.dataset.field; this.setData({ [field]: event.detail.value }); },
  toggleNewPassword() {
    if (!this.data.profile.archived && !this.data.mutating && this.data.profile.authUid) this.setData({ newPasswordVisible: !this.data.newPasswordVisible });
  },
  syncRechargePending() {
    let intent = null;
    try { intent = rechargeIntent.read(); }
    catch (error) { this.setData({ rechargePending: true, message: error.message || "体验充值防重复提交锁读取失败", error: true }); return null; }
    this.setData({ rechargePending: Boolean(intent) });
    return intent;
  },
  async saveConfiguration() {
    if (this.data.mutating || this.data.profile.archived) return;
    const monthlyAllowance = Number(this.data.monthlyAllowance);
    if (!this.data.configureProductId || !Number.isInteger(monthlyAllowance) || monthlyAllowance < 0 || monthlyAllowance > 99999) return this.setData({ message: "请选择产品，并填写 0 至 99,999 的整数体验次数。", error: true });
    const request = Object.freeze({
      epoch: bump(this, "_mutationRequestEpoch"), teacherId: text(this.data.teacherId),
      productId: text(this.data.configureProductId), monthlyAllowance
    });
    this.setData({ mutating: "configure", message: "正在保存体验额度配置…", error: false });
    try {
      await callStaff("upsertTeacherExperienceEntitlement", Object.freeze({ teacherId: request.teacherId, productId: request.productId, monthlyAllowance: request.monthlyAllowance }));
      if (!current(this, "_mutationRequestEpoch", request.epoch)) return;
      if (!await this.loadExperience({ teacherId: request.teacherId })) return;
      if (!current(this, "_mutationRequestEpoch", request.epoch)) return;
      this.setData({ monthlyAllowance: "", message: `体验额度已保存并立即生效：当前可用 ${request.monthlyAllowance} 次。`, error: false });
    } catch (error) {
      if (current(this, "_mutationRequestEpoch", request.epoch)) this.setData({ message: error.message || "体验额度配置失败", error: true });
    } finally {
      if (current(this, "_mutationRequestEpoch", request.epoch)) this.setData({ mutating: "" });
    }
  },
  async recharge() {
    if (this.data.mutating || this.data.profile.archived || this.data.rechargePending) return;
    const unitCount = Number(this.data.rechargeCount);
    if (!this.data.rechargeProductId || !Number.isInteger(unitCount) || unitCount < 1 || unitCount > 99999) return this.setData({ message: "请选择已配置产品，并填写 1 至 99,999 的整数充值次数。", error: true });
    let intent;
    try {
      intent = rechargeIntent.begin({
        teacherId: text(this.data.teacherId), productId: text(this.data.rechargeProductId),
        unitCount, note: text(this.data.rechargeNote)
      });
    } catch (error) {
      this.syncRechargePending();
      this.setData({ message: error.message || "无法建立体验充值防重复提交锁", error: true });
      return;
    }
    this.setData({ rechargePending: true });
    await this.runRechargeIntent(intent, false);
  },
  async recoverRecharge() {
    if (this.data.mutating) return;
    const intent = this.syncRechargePending();
    if (!intent) return this.setData({ message: "当前没有待确认的体验充值。", error: false });
    await this.runRechargeIntent(intent, true);
  },
  async runRechargeIntent(intent, recovering) {
    const request = Object.freeze({
      epoch: bump(this, "_mutationRequestEpoch"), teacherId: text(intent.teacherId), productId: text(intent.productId),
      unitCount: Number(intent.unitCount), note: text(intent.note), clientRequestId: text(intent.clientRequestId)
    });
    if (!this._unloaded) this.setData({ mutating: "recharge", rechargePending: true, message: recovering ? "正在确认上次体验充值结果…" : "正在为老师充值体验次数…", error: false });
    try {
      const result = await callStaff("rechargeTeacherExperienceEntitlement", Object.freeze({
        teacherId: request.teacherId, productId: request.productId, unitCount: request.unitCount,
        note: request.note, clientRequestId: request.clientRequestId
      }));
      const proof = exactRechargeProof(result, request);
      rechargeIntent.confirm(request.clientRequestId, proof.rechargeId);
      const readback = await callStaff("getTeacherExperienceEntitlements", Object.freeze({ teacherId: request.teacherId }));
      if (text(readback && readback.teacher && (readback.teacher.id || readback.teacher.teacherId)) !== request.teacherId) {
        throw new Error("体验充值后的数据库回读老师不一致，防重复提交锁仍保留");
      }
      if (!(readback.entitlements || []).some((row) => text(row.productId, row.product_id) === request.productId)) {
        throw new Error("体验充值后的数据库回读产品不一致，防重复提交锁仍保留");
      }
      if (!rechargeIntent.acknowledge(request.clientRequestId, proof.rechargeId)) {
        throw new Error("体验充值已写入，但原请求确认信息不一致，防重复提交锁仍保留");
      }
      if (!this._unloaded && current(this, "_mutationRequestEpoch", request.epoch)) {
        if (text(this.data.teacherId) === request.teacherId) {
          const selected = { configureProductId: this.data.configureProductId, rechargeProductId: this.data.rechargeProductId };
          this.setData(experienceState(readback, this.data.products, selected));
        }
        this.setData({
          rechargeCount: "", rechargeNote: "", rechargePending: false,
          message: recovering ? "上次老师体验充值已从数据库确认；未重复增加次数。" : "老师体验次数已充值；客户余额未发生变化。",
          error: false
        });
      }
    } catch (error) {
      let pending = true;
      try {
        if (definitiveRechargeRejection(error)) {
          pending = !rechargeIntent.clearRejected(request.clientRequestId);
          if (pending) rechargeIntent.markUncertain(request.clientRequestId);
        } else {
          rechargeIntent.markUncertain(request.clientRequestId);
        }
      } catch (lockError) {
        error = lockError;
        pending = true;
      }
      if (!this._unloaded && current(this, "_mutationRequestEpoch", request.epoch)) {
        this.setData({
          rechargePending: pending,
          message: pending
            ? `${error.message || "体验充值结果暂时无法确认"}。请点击“确认上次充值结果”，不要重新充值。`
            : error.message || "体验次数充值未执行，请修改后重试。",
          error: true
        });
      }
    } finally {
      if (!this._unloaded && current(this, "_mutationRequestEpoch", request.epoch)) this.setData({ mutating: "" });
    }
  },
  async deleteConfiguration(event) {
    if (this.data.mutating || this.data.profile.archived) return;
    const productId = String(event.currentTarget.dataset.id || "");
    const row = this.data.entitlements.find((item) => item.productId === productId);
    if (!row || !await confirm(`确认删除“${row.productName}”的当前体验额度配置？历史记录仍会保留。`, "删除")) return;
    if (this._unloaded) return;
    const request = Object.freeze({ epoch: bump(this, "_mutationRequestEpoch"), teacherId: text(this.data.teacherId), productId, productName: row.productName });
    this.setData({ mutating: `delete:${productId}`, message: "正在删除体验额度配置…", error: false });
    try {
      await callStaff("deleteTeacherExperienceEntitlement", Object.freeze({ teacherId: request.teacherId, productId: request.productId }));
      if (!current(this, "_mutationRequestEpoch", request.epoch)) return;
      if (!await this.loadExperience({ teacherId: request.teacherId })) return;
      if (!current(this, "_mutationRequestEpoch", request.epoch)) return;
      this.setData({ message: "体验额度配置已删除，历史记录继续保留。", error: false });
    } catch (error) {
      if (current(this, "_mutationRequestEpoch", request.epoch)) this.setData({ message: error.message || "体验额度删除失败", error: true });
    } finally {
      if (current(this, "_mutationRequestEpoch", request.epoch)) this.setData({ mutating: "" });
    }
  },
  async resetPassword() {
    if (this.data.profile.archived) return wx.showToast({ title: "非活跃状态，无法修改", icon: "none" });
    if (this.data.mutating || !this.data.profile.authUid) return;
    if (!validPassword(this.data.newPassword)) return this.setData({ message: "新临时密码需为 8–32 位，以字母或数字开头，并至少包含三类字符。", error: true });
    if (!await confirm(`确认重置“${this.data.profile.name}”的临时密码？老师下次登录后仍需自行修改。`, "确认重置")) return;
    if (this._unloaded) return;
    const request = Object.freeze({
      epoch: bump(this, "_mutationRequestEpoch"), uid: text(this.data.profile.authUid),
      newPassword: String(this.data.newPassword), teacherId: text(this.data.teacherId), teacherRef: text(this.data.teacherRef)
    });
    this.setData({ mutating: "password", message: "正在保存新临时密码…", error: false });
    try {
      await callStaff("resetPassword", Object.freeze({ uid: request.uid, newPassword: request.newPassword }));
      if (!current(this, "_mutationRequestEpoch", request.epoch)) return;
      const refreshed = await this.refreshStaff();
      if (!refreshed || !current(this, "_mutationRequestEpoch", request.epoch)) return;
      this.setData({ newPassword: "", newPasswordVisible: false, message: "新临时密码已保存。", error: false });
    } catch (error) {
      if (current(this, "_mutationRequestEpoch", request.epoch)) this.setData({ message: error.message || "密码重置失败", error: true });
    } finally {
      if (current(this, "_mutationRequestEpoch", request.epoch)) this.setData({ mutating: "" });
    }
  },
  async toggleStatus() {
    if (this.data.mutating || !this.data.staff) return;
    const next = this.data.profile.archived ? "ACTIVE" : "ARCHIVED";
    const action = next === "ARCHIVED" ? "封存" : "激活";
    if (!await confirm(`确认${action}老师“${this.data.profile.name}”？历史业务和体验额度记录会完整保留。${next === "ARCHIVED" ? "将退出小组；如为组长，同时取消资格并释放全部组员。恢复后不自动归组。" : ""}`, action)) return;
    if (this._unloaded) return;
    const request = Object.freeze({
      epoch: bump(this, "_mutationRequestEpoch"), next, action, authUid: text(this.data.profile.authUid),
      phone: this.data.profile.phone === "未填写" ? "" : text(this.data.profile.phone), teacherId: text(this.data.teacherId)
    });
    bump(this, "_profileRequestEpoch");
    this.setData({ mutating: "status", message: `正在${action}老师…`, error: false });
    try {
      if (request.authUid) await callStaff("setStaffStatus", Object.freeze({ uid: request.authUid, phone: request.phone, status: request.next }));
      else await callStaff("setMasterStatus", Object.freeze({ teacherId: request.teacherId, status: request.next }));
      if (!current(this, "_mutationRequestEpoch", request.epoch)) return;
      const refreshed = await this.refreshStaff();
      if (!refreshed || !current(this, "_mutationRequestEpoch", request.epoch)) return;
      if (archived(refreshed) !== (next === "ARCHIVED")) throw new Error("数据库回读状态与本次操作不一致");
      if (!await this.loadExperience({ teacherId: request.teacherId })) return;
      if (!current(this, "_mutationRequestEpoch", request.epoch)) return;
      this.setData({ message: `老师已${request.action}。`, error: false });
    } catch (error) {
      if (current(this, "_mutationRequestEpoch", request.epoch)) this.setData({ message: error.message || `老师${request.action}失败`, error: true });
    } finally {
      if (current(this, "_mutationRequestEpoch", request.epoch)) this.setData({ mutating: "" });
    }
  }
});
