const { callStaff } = require("../../services/api");
const { requireSession } = require("../../services/session");

const META = Object.freeze({
  hq: { title: "总部管理", noun: "总部人员", action: "listStaff", unit: "人" },
  store: { title: "门店管理", noun: "门店", action: "listStores", unit: "家" },
  teacher: { title: "老师管理", noun: "老师", action: "listStaff", unit: "人" }
});
function text(...values) {
  const value = values.find((item) => item !== undefined && item !== null && String(item).trim());
  return String(value || "").trim();
}
function normalizedPhone(value) { return String(value || "").replace(/\D/g, ""); }
function archived(item) {
  return [item.store_status, item.account_status, item.teacher_status, item.status]
    .map((value) => text(value).toUpperCase()).includes("ARCHIVED");
}
function storeView(item) {
  const address = [item.province, item.city, item.district, item.address_detail].map((value) => text(value)).filter(Boolean).join(" ");
  return {
    id: text(item.id), ref: text(item.id, item.store_code, item.auth_uid), code: text(item.store_code),
    name: text(item.store_name, item.name) || "未命名门店", contact: text(item.contact_name, item.staff_name) || "—",
    phone: text(item.contact_phone, item.phone) || "—", address: address || "未填写地址", authUid: text(item.auth_uid),
    province: text(item.province), city: text(item.city), district: text(item.district),
    archived: archived(item)
  };
}
function teacherView(item) {
  const authoritative = [item.account_status, item.teacher_status].map((value) => text(value).toUpperCase())
    .filter((value) => ["ACTIVE", "ARCHIVED"].includes(value));
  return {
    id: text(item.id), teacherId: text(item.teacher_id, item.teacherId), ref: text(item.auth_uid, item.teacher_id, item.id),
    name: text(item.staff_name, item.teacher_name, item.name) || "未命名老师",
    phone: text(item.phone) || "—", authUid: text(item.auth_uid),
    archived: authoritative.length ? authoritative.includes("ARCHIVED") : archived(item)
  };
}
Page({
  data: {
    type: "store", title: "门店管理", noun: "门店", unit: "家", loading: true, message: "", error: false,
    rows: [], activeRows: [], archivedRows: [], searched: false, searchRows: [], searchName: "", searchPhone: "",
    activePageRows: [], archivedPageRows: [], searchPageRows: [],
    activePage: 1, archivedPage: 1, searchPage: 1,
    activePages: 1, archivedPages: 1, searchPages: 1,
    activePageInput: "1", archivedPageInput: "1", searchPageInput: "1",
    storePage: "all", regionQueried: false,
    regionProvince: "", regionCity: "", regionDistrict: "", provinceIndex: 0, cityIndex: 0, districtIndex: 0,
    provinceOptions: ["全部省份"], cityOptions: ["全部城市"], districtOptions: ["全部区县"], regionScopeLabel: "全部门店", regionTotal: 0, regionDataReady: false
  },
  onLoad(options) {
    if (!requireSession(["hq"])) return;
    this._unloaded = false;
    if (options.type === "project") {
      this._redirecting = true;
      wx.redirectTo({ url: "/pages/product-management/index" });
      return;
    }
    if (options.type === "product") {
      this._redirecting = true;
      wx.redirectTo({ url: "/pages/retail-product-management/index" });
      return;
    }
    const type = META[options.type] ? options.type : "store";
    const meta = META[type];
    this.setData({ type, title: meta.title, noun: meta.noun, unit: meta.unit });
    wx.setNavigationBarTitle({ title: "露思卓儿" });
  },
  onShow() {
    if (this._redirecting || !requireSession(["hq"]) || !META[this.data.type]) return;
    this.load();
  },
  onUnload() {
    this._unloaded = true;
    this._requestEpoch = (this._requestEpoch || 0) + 1;
  },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },
  async load() {
    const type = this.data.type;
    const meta = META[type];
    if (this._unloaded || !meta) return;
    const epoch = (this._requestEpoch || 0) + 1;
    this._requestEpoch = epoch;
    const request = Object.freeze({ epoch, type, action: meta.action, noun: meta.noun });
    this.setData({ loading: true, message: "", error: false });
    try {
      const payload = request.type !== "store" ? Object.freeze({ role: request.type }) : Object.freeze({});
      const result = await callStaff(request.action, payload);
      if (this._unloaded || request.epoch !== this._requestEpoch || request.type !== this.data.type) return;
      const source = request.type === "store" ? result.stores : result.staff;
      const rows = (source || []).map(item => request.type === "store" ? storeView(item) : request.type === "hq" ? { ...teacherView(item), ref: text(item.id), name: text(item.staff_name) || "未命名总部人员" } : teacherView(item));
      this.setData({ rows, regionDataReady: true }, () => this.refreshRegion());
    } catch (error) {
      if (this._unloaded || request.epoch !== this._requestEpoch || request.type !== this.data.type) return;
      this.setData({ regionDataReady: false, regionTotal: 0, rows: [], activeRows: [], archivedRows: [], searchRows: [], message: error.message || `${request.noun}数据读取失败`, error: true }, () => this.syncDirectoryPages(true));
    } finally {
      if (!this._unloaded && request.epoch === this._requestEpoch && request.type === this.data.type) this.setData({ loading: false });
    }
  },
  scopedRows() {
    const d = this.data;
    return d.type !== "store" || d.storePage !== "region" || !d.regionQueried ? d.rows : d.rows.filter(r =>
      (!d.regionProvince || r.province === d.regionProvince) &&
      (!d.regionCity || r.city === d.regionCity) && (!d.regionDistrict || r.district === d.regionDistrict));
  },
  refreshRegion() {
    const d = this.data;
    const names = (key, rows, selected) => [...new Set(rows.map(r => r[key]).filter(Boolean).concat(selected ? [selected] : []))].sort((a,b) => a.localeCompare(b,"zh-CN"));
    const provinces = names("province", d.rows, d.regionProvince);
    const cities = d.regionProvince ? names("city", d.rows.filter(r => r.province === d.regionProvince), d.regionCity) : [];
    const districts = d.regionProvince && d.regionCity ? names("district", d.rows.filter(r => r.province === d.regionProvince && r.city === d.regionCity), d.regionDistrict) : [];
    const scoped = this.scopedRows();
    const name = text(d.searchName).toLocaleLowerCase("zh-CN"), phone = normalizedPhone(d.searchPhone);
    this.setData({ provinceOptions: ["全部省份", ...provinces], cityOptions: ["全部城市", ...cities], districtOptions: ["全部区县", ...districts],
      provinceIndex: Math.max(0,provinces.indexOf(d.regionProvince)+1), cityIndex: Math.max(0,cities.indexOf(d.regionCity)+1), districtIndex: Math.max(0,districts.indexOf(d.regionDistrict)+1),
      regionScopeLabel: [d.regionProvince,d.regionCity,d.regionDistrict].filter(Boolean).join(" · ") || "全部门店", regionTotal: scoped.length,
      activeRows: scoped.filter(r => !r.archived), archivedRows: scoped.filter(r => r.archived),
      searchRows: d.searched ? scoped.filter(r => (!name || r.name.toLocaleLowerCase("zh-CN").includes(name)) && (!phone || normalizedPhone(r.phone).includes(phone))) : []
    }, () => this.syncDirectoryPages(true));
  },
  switchStorePage(event) {
    const page = event.currentTarget.dataset.page;
    if (this.data.type !== "store" || !["query", "region", "all"].includes(page) || page === this.data.storePage) return;
    this.setData({ storePage: page, message: "", error: false }, () => this.refreshRegion());
  },
  runRegionSearch() {
    if (this.data.loading || this.data.type !== "store" || this.data.storePage !== "region") return;
    this.setData({ regionQueried: true }, () => this.refreshRegion());
  },
  chooseRegionProvince(event) {
    if (this.data.loading || this.data.type !== "store") return;
    const index = Number(event.detail.value); if (!Number.isInteger(index) || !this.data.provinceOptions[index]) return;
    this.setData({ regionProvince: index ? this.data.provinceOptions[index] : "", regionCity: "", regionDistrict: "", regionQueried: false }, () => this.refreshRegion());
  },
  chooseRegionCity(event) {
    if (this.data.loading || this.data.type !== "store" || !this.data.regionProvince) return;
    const index = Number(event.detail.value); if (!Number.isInteger(index) || !this.data.cityOptions[index]) return;
    this.setData({ regionCity: index ? this.data.cityOptions[index] : "", regionDistrict: "", regionQueried: false }, () => this.refreshRegion());
  },
  chooseRegionDistrict(event) {
    if (this.data.loading || this.data.type !== "store" || !this.data.regionProvince || !this.data.regionCity) return;
    const index = Number(event.detail.value); if (!Number.isInteger(index) || !this.data.districtOptions[index]) return;
    this.setData({ regionDistrict: index ? this.data.districtOptions[index] : "", regionQueried: false }, () => this.refreshRegion());
  },
  allStores() {
    if (this.data.loading || this.data.type !== "store") return;
    this.setData({ regionProvince: "", regionCity: "", regionDistrict: "", regionQueried: true }, () => this.refreshRegion());
  },
  inputSearchName(event) { this.setData({ searchName: event.detail.value }); },
  inputSearchPhone(event) { this.setData({ searchPhone: event.detail.value }); },
  runSearch() {
    const name = text(this.data.searchName).toLocaleLowerCase("zh-CN");
    const phone = normalizedPhone(this.data.searchPhone);
    if (!name && !phone) {
      this.setData({ searched: false, searchRows: [] }, () => this.syncDirectoryPages(true));
      return;
    }
    this.applySearch();
  },
  applySearch() {
    const name = text(this.data.searchName).toLocaleLowerCase("zh-CN");
    const phone = normalizedPhone(this.data.searchPhone);
    const rows = this.scopedRows().filter((item) =>
      (!name || item.name.toLocaleLowerCase("zh-CN").includes(name))
      && (!phone || normalizedPhone(item.phone).includes(phone)));
    this.setData({ searched: true, searchRows: rows }, () => this.syncDirectoryPages(true));
  },
  syncDirectoryPages(reset = false) {
    const patch = {};
    for (const kind of ["active", "archived", "search"]) {
      const rows = this.data[`${kind}Rows`] || [];
      const pages = Math.max(1, Math.ceil(rows.length / 10));
      const page = reset ? 1 : Math.min(Math.max(1, this.data[`${kind}Page`] || 1), pages);
      patch[`${kind}Pages`] = pages;
      patch[`${kind}Page`] = page;
      patch[`${kind}PageInput`] = String(page);
      patch[`${kind}PageRows`] = rows.slice((page - 1) * 10, page * 10);
    }
    this.setData(patch);
  },
  inputDirectoryPage(event) {
    const kind = event.currentTarget.dataset.kind;
    if (["active", "archived", "search"].includes(kind)) this.setData({ [`${kind}PageInput`]: event.detail.value });
  },
  directoryPage(event) {
    if (this.data.loading) return;
    const { kind, direction } = event.currentTarget.dataset;
    if (!["active", "archived", "search"].includes(kind)) return;
    const raw = direction ? String(this.data[`${kind}Page`] + Number(direction)) : String(this.data[`${kind}PageInput`] || "").trim();
    const page = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(page) || page < 1 || page > this.data[`${kind}Pages`]) {
      this.setData({ message: `请输入 1 到 ${this.data[`${kind}Pages`]} 的整数页码`, error: true }); return;
    }
    this.setData({ [`${kind}Page`]: page, message: "", error: false }, () => this.syncDirectoryPages());
  },
  openCreate() {
    if (this.data.type === "hq") {
      const owner = requireSession(["hq"])?.uid;
      if (!owner) return;
      wx.navigateTo({
        url: "/pages/hq-directory/create",
        events: {
          hqCreated: ({ phone }) => {
            if (!this._unloaded && requireSession(["hq"])?.uid === owner) {
              this.setData({ searchName: "", searchPhone: phone, searched: true, searchRows: [], searchPageRows: [] });
            }
          }
        }
      });
      return;
    }
    wx.navigateTo({ url: this.data.type === "store" ? "/pages/store-create/index" : "/pages/teacher-create/index" });
  },
  openDetail(event) {
    const ref = String(event.currentTarget.dataset.ref || "");
    if (!ref) return;
    if (this.data.type === "hq") {
      wx.navigateTo({ url: `/pages/hq-sms-settings/index?staffAccountId=${encodeURIComponent(ref)}` });
      return;
    }
    const route = this.data.type === "store" ? "store-detail/index?storeRef" : "teacher-detail/index?teacherRef";
    wx.navigateTo({ url: `/pages/${route}=${encodeURIComponent(ref)}` });
  }
});
