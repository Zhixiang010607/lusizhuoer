const { displayDateAny, displayDateTimeAny } = require("./query-tools");
const { formatCustomerAge } = require("./customer-age");

const RANGE_OPTIONS = Object.freeze([
  { value: "TODAY", label: "今天" },
  { value: "WEEK", label: "本周" },
  { value: "MONTH", label: "本月" },
  { value: "QUARTER", label: "本季度" },
  { value: "YEAR", label: "本年" },
  { value: "ALL", label: "全部" },
  { value: "CUSTOM", label: "自定义" }
]);

const HQ_PERIOD_OPTIONS = RANGE_OPTIONS;

const TYPE_CONFIG = Object.freeze({
  VERIFICATION: { label: "核销", recordType: "VERIFICATION", verificationType: "NORMAL" },
  RECHARGE: { label: "充值", recordType: "RECHARGE", rechargeType: "NEW" },
  EXPERIENCE: { label: "体验", recordType: "VERIFICATION", verificationType: "EXPERIENCE" },
  REFUND: { label: "退费", recordType: "RECHARGE", rechargeType: "REFUND" }
});

const METRIC_KEYS = Object.freeze(["verification", "recharge", "experience", "refund"]);
const EMPTY_TOTALS = Object.freeze({ verification: 0, recharge: 0, experience: 0, refund: 0 });

function count(value) { return Number(value || 0); }
function two(value) { return String(value).padStart(2, "0"); }
function dateText(date) { return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`; }
function dateFrom(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
}
function addDays(value, amount) {
  const date = dateFrom(value);
  if (!date) return "";
  date.setUTCDate(date.getUTCDate() + amount);
  return dateText(date);
}
function today() { return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10); }
function rangeDays(startDate, endDate) {
  const start = dateFrom(startDate);
  const end = dateFrom(endDate);
  return start && end ? Math.floor((end - start) / 86400000) + 1 : 0;
}

function scopedRange(preset, custom = {}) {
  const currentText = today();
  const current = dateFrom(currentText);
  const year = current.getUTCFullYear();
  const month = current.getUTCMonth();
  if (preset === "ALL") return { startDate: "", endDate: "" };
  if (preset === "CUSTOM") return { startDate: custom.startDate || "", endDate: custom.endDate || "" };
  if (preset === "TODAY") return { startDate: currentText, endDate: currentText };
  if (preset === "WEEK") return { startDate: addDays(currentText, 1 - (current.getUTCDay() || 7)), endDate: currentText };
  if (preset === "QUARTER") return { startDate: dateText(new Date(Date.UTC(year, Math.floor(month / 3) * 3, 1))), endDate: currentText };
  if (preset === "YEAR") return { startDate: `${year}-01-01`, endDate: currentText };
  return { startDate: dateText(new Date(Date.UTC(year, month, 1))), endDate: currentText };
}

function hqRange(period, custom = {}) {
  return scopedRange(period, custom);
}

function payload(startDate, endDate) { return startDate && endDate ? { startDate, endDate } : {}; }
function totals(source = {}) {
  return Object.fromEntries(METRIC_KEYS.map((key) => [key, count(source[key])]));
}
function tabs(source = {}, activeType = "VERIFICATION") {
  return Object.entries(TYPE_CONFIG).map(([type, config]) => ({
    type, label: config.label, total: count(source[type.toLowerCase()]), active: type === activeType
  }));
}
function products(items = []) {
  return (Array.isArray(items) ? items : []).map((item) => ({
    productId: String(item.productId || item.product_id || ""),
    productCode: String(item.productCode || item.product_code || ""),
    productName: String(item.productName || item.product_name || "未命名项目"),
    verification: count(item.verification), recharge: count(item.recharge),
    experience: count(item.experience), refund: count(item.refund)
  }));
}
function rechargeLabel(item) {
  const name = String(item.productName || "—");
  const total = count(item.unitCount);
  const line = (product, units) => `${product} × ${units} 次`;
  const parts = [];
  if (Array.isArray(item.orderItems) && item.orderItems.length) {
    for (const entry of item.orderItems) {
      parts.push({ name: entry?.productName, units: Number(entry?.unitCount) });
    }
  } else {
    // The browse API returns SQL 121's order_summary. A name can itself contain 、.
    const fields = name.split(/ × ([1-9]\d{0,2})次(?:、|$)/);
    if (fields.length >= 5 && fields[fields.length - 1] === "") {
      for (let i = 0; i < fields.length - 1; i += 2) {
        parts.push({ name: fields[i], units: Number(fields[i + 1]) });
      }
    }
  }
  if (parts.length && parts.every(p => p.name && Number.isInteger(p.units) && p.units > 0 && p.units <= 999)
    && parts.reduce((sum, p) => sum + p.units, 0) === total) {
    return parts.map(p => line(p.name, p.units)).join("\n");
  }
  return line(name, total);
}
function records(items = [], type = "VERIFICATION") {
  return (Array.isArray(items) ? items : []).map((item) => ({
    id: String(item.id || ""), type, category: type, recordCode: String(item.recordCode || "—"),
    storeName: String(item.storeName || "—"), storeCode: String(item.storeCode || ""),
    customerName: String(item.customerName || "—"), customerCode: String(item.customerCode || ""),
    productName: String(item.productName || "—"), unitCount: count(item.unitCount),
    ...(type === "RECHARGE" ? { rechargeLabel: rechargeLabel(item) } : {}),
    submittedAt: displayDateTimeAny(
      item.submittedAt, item.submitted_at, item.originalSubmittedAt, item.original_submitted_at,
      item.applicationTime, item.application_time, item.createdAt, item.created_at
    )
  }));
}
function storeFacts(store = {}) {
  const region = [store.province, store.city, store.district].filter(Boolean).join(" · ") || "未填写";
  return [
    { label: "地区", value: region, wide: true },
    { label: "详细地址", value: String(store.address_detail || "未填写"), wide: true },
    { label: "联系人", value: String(store.contact_name || "未填写") },
    { label: "联系电话", value: String(store.contact_phone || store.phone || "未填写") }
  ];
}
function teacherFacts(profile = {}, session = {}) {
  return [
    { label: "老师姓名", value: String(profile.teacherName || session.staffName || "—") },
    { label: "联系电话", value: String(profile.teacherPhone || profile.phone || session.phone || "—") }
  ];
}
function hqRows(items = [], dimension = "store") {
  const label = { store: "门店", teacher: "老师", project: "项目" }[dimension] || "对象";
  const rows = (Array.isArray(items) ? items : []).map((row, index) => {
    const name = String(row.entityName || row.name || row.entity_name || "未指定对象");
    const code = String(row.entityCode || row.code || row.entity_code || "");
    const recharge = count(row.recharge !== undefined ? row.recharge : row.recharge_count);
    const verification = count(row.verification !== undefined ? row.verification : row.verification_count);
    const experience = count(row.experience !== undefined ? row.experience : row.experience_count);
    const refund = count(row.refund !== undefined ? row.refund : row.refund_count);
    return {
      rank: index + 1, entityId: String(row.entityId || row.entity_id || ""),
      entityName: name,
      entityCode: code,
      // 门店／老师编号只用于内部定位、筛选和接口传参；总部主页排名及导出只显示名称。
      name,
      dimensionLabel: label, recharge, verification, experience, refund,
      businessTotal: recharge + verification + experience + refund
    };
  });
  const maximum = Math.max(1, ...rows.map((row) => row.businessTotal));
  const barMetrics = ["recharge", "verification", "experience", "refund"];
  const metricMaximum = Math.max(1, ...rows.flatMap((row) => barMetrics.map((metric) => row[metric])));
  return rows.map((row) => ({
    ...row,
    barWidth: `${Math.max(4, row.businessTotal / maximum * 100).toFixed(1)}%`,
    bars: barMetrics.map((metric) => ({
      metric, value: row[metric], height: `${Math.max(row[metric] ? 3 : 0, row[metric] / metricMaximum * 100).toFixed(1)}%`
    }))
  }));
}

function flexibleAxis(maxValue, targetIntervals = 5) {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return { max: 5, step: 1, ticks: [0, 1, 2, 3, 4, 5] };
  const roughStep = maxValue / targetIntervals;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const normalized = roughStep / magnitude;
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  const step = factor * magnitude;
  const max = Math.ceil(maxValue / step) * step;
  return { max, step, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, index) => index * step) };
}

function signedAxis(values = []) {
  const minimum = Math.min(0, ...values.map(count));
  const maximum = Math.max(0, ...values.map(count));
  if (minimum >= 0) {
    const positive = flexibleAxis(maximum);
    return { min: 0, max: positive.max, step: positive.step, ticks: positive.ticks };
  }
  const positive = flexibleAxis(Math.max(Math.abs(minimum), maximum), 4);
  const ticks = [];
  for (let tick = -positive.max; tick <= positive.max; tick += positive.step) ticks.push(tick);
  return { min: -positive.max, max: positive.max, step: positive.step, ticks };
}

function hqChart(items = [], dimension = "store") {
  const rows = hqRows(items, dimension);
  const metrics = ["recharge", "verification", "experience", "refund"];
  const axis = signedAxis(rows.flatMap((row) => metrics.map((metric) => row[metric])));
  const range = Math.max(1, axis.max - axis.min);
  const positions = [5, 29, 53, 77];
  return {
    rows: rows.map((row) => ({
      ...row,
      bars: metrics.map((metric, index) => {
        const value = row[metric];
        const top = (axis.max - Math.max(value, 0)) / range * 100;
        const height = Math.abs(value) / range * 100;
        const valueTop = value < 0 ? top + height : top;
        return {
          metric, value, left: `${positions[index]}%`, top: `${top.toFixed(2)}%`,
          height: `${height.toFixed(2)}%`, valueTop: `${valueTop.toFixed(2)}%`,
          valueClass: value < 0 ? "negative" : value === 0 ? "zero" : "positive"
        };
      })
    })),
    axis: {
      ...axis,
      ticks: [...axis.ticks].reverse().map((value) => ({
        value, label: String(value), top: `${((axis.max - value) / range * 100).toFixed(2)}%`,
        zero: value === 0
      }))
    }
  };
}
function customers(items = []) {
  return (Array.isArray(items) ? items : []).map((item) => ({
    customerId: String(item.customerId || item.customer_id || ""),
    customerCode: String(item.customerCode || item.customer_code || ""),
    customerName: String(item.customerName || item.customer_name || "未命名客户"),
    storeName: String(item.storeName || item.store_name || "—"),
    birthDate: displayDateAny(item.birthDate, item.birth_date),
    ageLabel: formatCustomerAge(displayDateAny(item.birthDate, item.birth_date)),
    rechargeCount: count(item.rechargeCount !== undefined ? item.rechargeCount : item.total_recharge_count),
    verificationCount: count(item.verificationCount !== undefined ? item.verificationCount : item.total_verification_count)
  }));
}
function customerGroup(group = {}) {
  const total = count(group.total);
  const pageSize = Math.max(1, count(group.pageSize || group.page_size) || 10);
  const page = Math.max(1, count(group.page) || 1);
  return { rows: customers(group.records), total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}
function storeCustomerGroups(store = {}) {
  const withStore = (items) => (Array.isArray(items) ? items : []).map((item) => ({
    ...item, store_name: item.store_name || store.store_name || store.storeName || "—"
  }));
  return {
    active: customerGroup({ records: withStore(store.customers), total: store.customer_total, page: store.customer_page, pageSize: store.customer_page_size }),
    archived: customerGroup({ records: withStore(store.archived_customers), total: store.archived_customer_total, page: store.archived_customer_page, pageSize: store.archived_customer_page_size })
  };
}
function periodLabel(preset, startDate, endDate) {
  if (preset === "ALL") return "全部时间";
  const label = RANGE_OPTIONS.find((item) => item.value === preset)?.label || "自定义";
  return `${label} · ${startDate === endDate ? startDate : `${startDate} 至 ${endDate}`}`;
}
function pageState(page = {}) {
  const total = count(page.total);
  const pageSize = Math.max(1, count(page.pageSize) || 10);
  const number = Math.max(1, count(page.page) || 1);
  return { total, page: number, pageSize, totalPages: Math.max(1, count(page.totalPages) || Math.ceil(total / pageSize)) };
}

// Keep transport batches internal: the home shows one complete project table.
async function readAllProjectSummaryPages(readPage, isCurrent = () => true) {
  const rows = [], ids = new Set();
  let first;
  for (let pageNumber = 1; ; pageNumber += 1) {
    if (!isCurrent()) return null;
    const payload = await readPage(pageNumber);
    if (!isCurrent()) return null;
    const summary = payload?.productSummary;
    if (!summary || !Array.isArray(summary.rows)) throw new Error("项目汇总读取不完整，请重新读取");
    const total = Number(summary.total), pageSize = Number(summary.pageSize), totalPages = Number(summary.totalPages);
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(pageSize) || pageSize < 1
      || totalPages !== Math.max(1, Math.ceil(total / pageSize)) || Number(summary.pageNumber) !== pageNumber
      || summary.rows.length !== Math.min(pageSize, Math.max(0, total - (pageNumber - 1) * pageSize))) {
      throw new Error("项目汇总读取不完整，请重新读取");
    }
    if (first && (total !== first.total || pageSize !== first.pageSize || totalPages !== first.totalPages)) {
      throw new Error("项目列表已变化，请重新读取");
    }
    first = { total, pageSize, totalPages };
    for (const row of summary.rows) {
      const id = String(row.entityId || row.entity_id || row.productId || "");
      if (!id || ids.has(id)) throw new Error("项目列表已变化，请重新读取");
      ids.add(id);
      rows.push(row);
    }
    if (pageNumber === totalPages) {
      return { productSummary: { rows, total, pageNumber: 1, pageSize: Math.max(1, total), totalPages: 1 } };
    }
  }
}

module.exports = {
  RANGE_OPTIONS, HQ_PERIOD_OPTIONS, TYPE_CONFIG, METRIC_KEYS, EMPTY_TOTALS,
  count, today, rangeDays, scopedRange, hqRange, payload, totals, tabs, products,
  records, storeFacts, teacherFacts, hqRows, hqChart, flexibleAxis, signedAxis,
  customerGroup, storeCustomerGroups, periodLabel, pageState, readAllProjectSummaryPages
};
