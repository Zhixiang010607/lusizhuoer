const { callFace } = require("../../services/api");
const { displayDateAny } = require("../../services/query-tools");

// Read-only HQ query chooser. Includes archived customers and uses the existing
// scoped query cursor, rather than the active-only business/customer picker.
Component({
  properties: { disabled: { type: Boolean, value: false, observer: "reset" }, nameOnly: { type: Boolean, value: false }, activeOnly: { type: Boolean, value: false }, storeId: { type: String, value: "", observer: "reset" } },
  data: { keyword: "", expanded: false, matches: [], loading: false, error: "", hasMore: false, selectedCode: "", tablet: false },
  lifetimes: {
    attached() { this._alive = true; this.resize(); },
    detached() { this._alive = false; this.cancel(); }
  },
  pageLifetimes: { resize(event) { this.resize(event); } },
  methods: {
    resize(event) { this.setData({ tablet: Number((event?.size || wx.getWindowInfo()).windowWidth) >= 700 }); },
    cancel() { clearTimeout(this._timer); this._epoch = Number(this._epoch || 0) + 1; },
    reset() {
      this.cancel(); this._cursor = null; this._loaded = false; this._name = "";
      this.setData({ keyword: "", selectedCode: "", matches: [], loading: false, error: "", hasMore: false, expanded: false });
    },
    focus() { if (this.data.disabled) return; this.setData({ expanded: true }); if (!this._loaded && !this.data.loading) this.fetch(false); },
    toggle() { if (this.data.disabled) return; if (this.data.expanded) this.setData({ expanded: false }); else this.focus(); },
    input(event) {
      if (this.data.disabled) return;
      this.cancel(); this._name = String(event.detail.value || "").trim(); this._cursor = null; this._loaded = false;
      this.setData({ keyword: event.detail.value, selectedCode: "", expanded: true, matches: [], hasMore: false, error: "", loading: true });
      this.triggerEvent("change", { customerName: "", birthDate: "" });
      this._timer = setTimeout(() => this.fetch(false), 250);
    },
    clear() { this.input({ detail: { value: "" } }); },
    async fetch(append) {
      if (this.data.disabled) return;
      const epoch = Number(this._epoch || 0) + 1; this._epoch = epoch;
      const payload = { mode: "manual", name: this._name || "", limit: 20 };
      if (this.data.storeId) payload.storeId = this.data.storeId;
      if (this.data.activeOnly && !this.data.storeId) { this.setData({ loading: false, error: "请先选择门店" }); return; }
      if (append && this._cursor) Object.assign(payload, { cursorCreatedAt: this._cursor.createdAt, cursorId: this._cursor.id });
      this.setData({ loading: true, error: "" });
      try {
        let action = "queryStoreCustomers";
        if (this.data.activeOnly) {
          action = "listActiveStoreCustomers";
          delete payload.mode; delete payload.name;
          if (this._name) { payload.customerName = this._name; payload.nameMatch = "contains"; }
          delete payload.cursorCreatedAt; delete payload.cursorId;
          if (append && this._cursor) payload.cursor = { ...this._cursor };
        }
        const result = await callFace(action, payload);
        if (!this._alive || epoch !== this._epoch) return;
        const rows = (result.customers || []).map(row => ({
          customerCode: String(row.customerCode || ""), customerName: String(row.customerName || ""),
          birthDate: displayDateAny(row.birthDate), storeName: String(row.storeName || ""),
          archived: row.customerStatus === "ARCHIVED",
          ...(typeof row.hasProfilePhoto === "boolean" ? { hasProfilePhoto: row.hasProfilePhoto } : {})
        })).filter(row => row.customerCode && row.customerName);
        const unique = new Map((append ? this.data.matches : []).map(row => [row.customerCode, row]));
        rows.forEach(row => unique.set(row.customerCode, row));
        const next = result.nextCursor || null;
        if (result.hasMore === true && (!next || JSON.stringify(next) === JSON.stringify(this._cursor))) throw new Error("Invalid cursor");
        this._cursor = next; this._loaded = true;
        this.setData({ matches: [...unique.values()], hasMore: result.hasMore === true && !!this._cursor });
      } catch (_) {
        if (this._alive && epoch === this._epoch) this.setData({ error: "客户列表读取失败，请重试" });
      } finally {
        if (this._alive && epoch === this._epoch) this.setData({ loading: false });
      }
    },
    more() { if (!this.data.loading && this.data.hasMore && !this.data.error) return this.fetch(true); },
    retry() { return this.fetch(this.data.matches.length > 0 && !!this._cursor); },
    choose(event) {
      if (this.data.disabled) return;
      const row = this.data.matches.find(item => item.customerCode === String(event.currentTarget.dataset.code || ""));
      if (!row) return;
      this.cancel();
      this.setData({ selectedCode: row.customerCode, keyword: this.data.nameOnly ? row.customerName : `${row.customerName} · ${row.birthDate}`, expanded: false, loading: false });
      this.triggerEvent("change", { customerName: row.customerName, birthDate: this.data.nameOnly ? "" : row.birthDate, customer: { ...row, storeId: this.data.storeId } });
    }
  }
});
