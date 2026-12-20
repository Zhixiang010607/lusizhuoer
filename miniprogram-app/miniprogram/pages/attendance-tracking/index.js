const { requireTeamAccess, teacherUrl } = require("../../services/teacher-team");
const { callStaff } = require("../../services/api");
const { waitForStartupSession, requireSession } = require("../../services/session");
const { formatShanghaiTimestamp } = require("../../services/business-time");
const PAGE_SIZE = 20;
function pad(v) { return String(v).padStart(2, "0"); }
function today() { const d = new Date(Date.now() + 8 * 3600000); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
function monthShift(month, n) { const [y, m] = month.split("-").map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; }
function cells(month, selected, serverToday) { const [y, m] = month.split("-").map(Number), total = new Date(Date.UTC(y, m, 0)).getUTCDate(), blanks = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, out = Array.from({ length: blanks }, (_, i) => ({ key: `b${i}`, blank: true })); for (let d = 1; d <= total; d += 1) { const date = `${month}-${pad(d)}`; out.push({ key: date, date, day: d, selected: date === selected, today: date === serverToday, future: date > serverToday }); } return out; }
function durationText(seconds) { const value = Number(seconds); if (!Number.isFinite(value) || value < 0) return "—"; const minutes = Math.floor(value / 60), hours = Math.floor(minutes / 60), rest = minutes % 60; if (hours && rest) return `${hours}小时${rest}分钟`; if (hours) return `${hours}小时`; return `${rest}分钟`; }
function punch(row, teacherName, label) { if (!row) return null; const latitude = Number(row.latitude), longitude = Number(row.longitude), placeName = String(row.placeName || ""), formattedAddress = String(row.formattedAddress || ""); return { ...row, latitude, longitude, placeName, formattedAddress, accuracy: Number(row.accuracy), checkedTime: formatShanghaiTimestamp(row.checkedInAt), punchLabel: label, coordinateText: `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`, markers: [{ id: label === "下班打卡" ? 2 : 1, latitude, longitude, title: placeName || `${teacherName}${label}位置`, width: 28, height: 28 }] }; }
function teacher(row) {
  const clockIn = punch(row.clockIn, row.teacherName, "上班打卡");
  const clockOut = punch(row.clockOut, row.teacherName, "下班打卡");
  const duration = row.workDurationSeconds;
  return {
    teacherId: String(row.teacherId), teacherName: row.teacherName || "未命名老师", phone: row.phone || "未登记",
    clockIn, clockOut, clockInTime: clockIn?.checkedTime.slice(11) || "—", clockOutTime: clockOut?.checkedTime.slice(11) || "—",
    workDurationText: clockIn && clockOut && duration != null && duration !== "" ? durationText(duration) : "—"
  };
}
Page({
  exportFile(event) {
    if (!this._exportPayload) return;
    const snapshot = JSON.stringify(this._exportPayload), epoch = this._requestEpoch ?? this._epoch ?? this._dayEpoch;
    return require("../../services/query-report-export").exportPage(this, "ATTENDANCE", {...this._exportPayload}, {team:this.data.teamScope === true,format:event.currentTarget.dataset.format,valid:()=>snapshot === JSON.stringify(this._exportPayload) && epoch === (this._requestEpoch ?? this._epoch ?? this._dayEpoch)});
  },
  data: { exporting:false, exportReady:false, teamScope:false, authorized: false, loading: true, serverToday: "", visibleMonth: "", selectedDate: "", pendingDate: "", canNextMonth: false, calendarCells: [], counts: {}, status: "completed", rows: [], page: 1, totalPages: 1, message: "", error: false, detailOpen: false, detail: {} },
  async onLoad(options = {}) { this._unloaded = false; const date = today(); this.setData({ serverToday: date, visibleMonth: date.slice(0, 7), selectedDate: date, pendingDate: date, calendarCells: cells(date.slice(0, 7), date, date) }); await waitForStartupSession(); if(options.scope === "TEAM") { this.setData({teamScope:true});try{await requireTeamAccess();}catch(error){if(!this._unloaded)this.setData({loading:false,message:error.message,error:true});return;} } else { if (!requireSession(["hq"])) return; }
    if(this._unloaded)return; this.setData({ authorized: true }); await this.loadDay(date); this._teamMounted=true; },
  onShow(){if(this.data.teamScope && this._teamMounted){this.setData({authorized:true});this.loadDay(this.data.selectedDate);}},
  onUnload() { this._unloaded = true; this._groups = this._exportPayload = null; this._epoch = (this._epoch || 0) + 1; },
  onPullDownRefresh() { this.loadDay(this.data.selectedDate).finally(() => wx.stopPullDownRefresh()); },
  back() { if (getCurrentPages().length > 1) wx.navigateBack(); else wx.reLaunch({ url: "/pages/home/index" }); },
  async loadDay(attendanceDate) {
    if (!this.data.authorized || this._unloaded) return;
    const epoch = this._epoch = (this._epoch || 0) + 1;
    this._exportPayload = null;
    this._groups = null;
    this.setData({ loading: true, exportReady: false, rows: [], counts: {}, message: "", error: false, detailOpen: false, detail: {} });
    try {
      const result = this.data.teamScope ? await callStaff("getTeamAttendanceTrackingDay", { attendanceDate }) : await callStaff("getHqAttendanceTrackingDay", { attendanceDate });
      if (this._unloaded || epoch !== this._epoch) return;
      const serverToday = String(result.serverToday || this.data.serverToday);
      const selectedDate = String(result.attendanceDate || attendanceDate), visibleMonth = selectedDate.slice(0, 7);
      const groups = {
        completed: result.completed || [], clockInOnly: result.clockInOnly || [],
        clockOutOnly: result.clockOutOnly || [], missing: result.missing || result.incomplete || []
      };
      const counts = {};
      for (const status of Object.keys(groups)) counts[status] = groups[status].length;
      this._groups = groups;
      if (selectedDate !== this.data.selectedDate) this._pages = {};
      this._exportPayload = { attendanceDate: selectedDate };
      this.setData({
        exportReady: true, serverToday, selectedDate, pendingDate: selectedDate, visibleMonth, counts,
        canNextMonth: monthShift(visibleMonth, 1) <= serverToday.slice(0, 7),
        calendarCells: cells(visibleMonth, selectedDate, serverToday)
      });
      this.showGroup(this.data.status);
    } catch (error) {
      if (!this._unloaded && epoch === this._epoch) {
        this._exportPayload = this._groups = null;
        this.setData({ authorized: !this.data.teamScope, exportReady: false, counts: {}, rows: [],
          message: error.message || "打卡追踪读取失败", error: true });
      }
    } finally {
      if (!this._unloaded && epoch === this._epoch) this.setData({ loading: false });
    }
  },
  // Keep the authorized day locally. Paging never requests or exports a partial day.
  showGroup(status, requested) {
    const group = this._groups?.[status];
    if (!Array.isArray(group)) return;
    if (!this._pages) this._pages = {};
    const totalPages = Math.max(1, Math.ceil(group.length / PAGE_SIZE));
    const page = Math.min(totalPages, Math.max(1, requested ?? this._pages[status] ?? 1));
    const start = (page - 1) * PAGE_SIZE;
    this._pages[status] = page;
    this.setData({ status, page, totalPages, rows: group.slice(start, start + PAGE_SIZE).map(teacher) });
  },
  changeList(event) {
    if (!this._groups || this.data.loading || this._unloaded || !this.data.authorized) return;
    const { status, step } = event.currentTarget.dataset;
    const change = Number(step);
    if (status ? !Array.isArray(this._groups[status]) : ![1, -1].includes(change)) return;
    if (!status && (this.data.page + change < 1 || this.data.page + change > this.data.totalPages)) return;
    this.showGroup(status || this.data.status, status ? undefined : this.data.page + change);
    if (!status) wx.pageScrollTo({ selector: ".list-card", duration: 0 });
  },
  selectDate(event) { const date = String(event.currentTarget.dataset.date || ""); if (date && date <= this.data.serverToday && !this.data.loading) return this.loadDay(date); },
  previousMonth() { if (!this.data.loading) return this.loadDay(`${monthShift(this.data.visibleMonth, -1)}-01`); },
  nextMonth() { const month = monthShift(this.data.visibleMonth, 1); if (!this.data.loading && month <= this.data.serverToday.slice(0, 7)) return this.loadDay(month === this.data.serverToday.slice(0, 7) ? this.data.serverToday : `${month}-01`); },
  chooseMonth(event) { const month = String(event.detail.value || "").slice(0, 7); if (/^\d{4}-\d{2}$/.test(month) && month <= this.data.serverToday.slice(0, 7)) return this.loadDay(month === this.data.serverToday.slice(0, 7) ? this.data.serverToday : `${month}-01`); },
  chooseDate(event) { const date = String(event.detail.value || ""); if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date <= this.data.serverToday) this.setData({ pendingDate: date }); },
  confirmDate() { const date = String(this.data.pendingDate || ""); if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date <= this.data.serverToday && !this.data.loading) return this.loadDay(date); },
  today() { if (!this.data.loading) return this.loadDay(this.data.serverToday); },
  openTeacher(event) { const id = String(event.currentTarget.dataset.id || ""); if (id && this.data.authorized && this.data.rows.some(row => row.teacherId === id)) wx.navigateTo({ url: this.data.teamScope ? teacherUrl(id) : `/pages/teacher-detail/index?teacherRef=${encodeURIComponent(id)}` }); },
  openDetail(event) {
    const {id, kind} = event.currentTarget.dataset;
    if (!["clockIn","clockOut"].includes(kind) || this.data.loading || !this.data.authorized) return;
    const person = this.data.rows.find(row => row.teacherId === String(id));
    if (person?.[kind]) this.setData({ detailOpen: true, detail: {
      teacherId: person.teacherId, teacherName: person.teacherName, phone: person.phone, kind, attendance: person[kind]
    }});
  },
  closeDetail() { this.setData({ detailOpen: false, detail: {} }); },
  openLocation() { const a = this.data.detail.attendance; if (a) wx.openLocation({ latitude: a.latitude, longitude: a.longitude, scale: 18, name: a.placeName || `${this.data.detail.teacherName}${a.punchLabel}位置`, address: a.formattedAddress || `定位精度约 ${a.accuracy} 米` }); }, noop() {}
});
