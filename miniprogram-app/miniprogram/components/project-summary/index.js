// Derive display rows from the caller's already-scoped result only.
// Never feed subtotals or expanded rows back into business totals or exports.
function seriesRows(rows, expanded) {
  const order = [], groups = new Map();
  for (const [index, row] of rows.entries()) {
    const name = String(row.productName || "").trim();
    const match = /^(海洋之韵|露思康辰)\s*[-－—–]\s*(.+)$/.exec(name);
    const line = { ...row, displayKey: "item-" + index };
    if (!match) { order.push(line); continue; }
    const series = match[1];
    if (!groups.has(series)) {
      const group = { displayKey: series, series, productName: series, children: [],
        verification: 0, recharge: 0, experience: 0, refund: 0 };
      groups.set(series, group);
      order.push(group);
    }
    const group = groups.get(series);
    group.children.push({ ...line, productName: match[2], detail: true });
    for (const key of ["verification", "recharge", "experience", "refund"]) {
      group[key] += Number(row[key] || 0);
    }
  }
  const result = [];
  for (const entry of order) {
    if (!entry.children) { result.push(entry); continue; }
    const { children, ...summary } = entry;
    const open = expanded.has(entry.series);
    result.push({ ...summary, open, size: children.length });
    if (open) result.push(...children);
  }
  return result;
}

Component({
  properties: {
    rows: { type: Array, value: [] },
    totals: { type: Object, value: {} },
    totalsReady: { type: Boolean, value: false },
    loading: { type: Boolean, value: true },
    error: { type: String, value: "" }
  },
  data: { tableHeight: 0, displayRows: [] },
  observers: {
    "rows"() { if (this._attached) this.renderSeries(); },
    "totals, totalsReady, loading, error"() { this.measureTable(); }
  },
  lifetimes: {
    attached() { this._attached = true; this._expanded = new Set(); this.renderSeries(); },
    detached() { this._attached = false; this._measureEpoch = (this._measureEpoch || 0) + 1; }
  },
  pageLifetimes: { resize() { this.measureTable(); }, show() { this.measureTable(); } },
  methods: {
    renderSeries() {
      const displayRows = seriesRows(this.data.rows || [], this._expanded);
      this.setData({ displayRows, tableHeight: 0 }, () => this.measureTable());
    },
    toggleSeries(event) {
      const key = event.currentTarget.dataset.series;
      if (!key || !this._attached || !this.data.displayRows.some(row => row.series === key)) return;
      if (this._expanded.has(key)) this._expanded.delete(key);
      else this._expanded.add(key);
      this.renderSeries();
    },
    measureTable() {
      if (!this._attached) return;
      const epoch = this._measureEpoch = (this._measureEpoch || 0) + 1;
      if (this.data.loading || this.data.error || !this.data.rows.length) {
        if (this.data.tableHeight) this.setData({ tableHeight: 0 });
        return;
      }
      wx.nextTick(() => {
        if (!this._attached || epoch !== this._measureEpoch) return;
        this.createSelectorQuery().select(".summary-table").boundingClientRect((rect) => {
          if (!this._attached || epoch !== this._measureEpoch || !rect || !(rect.height > 0)) return;
          const tableHeight = Math.ceil(rect.height);
          if (tableHeight !== this.data.tableHeight) this.setData({ tableHeight });
        }).exec();
      });
    },
    retry() { this.triggerEvent("retry"); }
  }
});
