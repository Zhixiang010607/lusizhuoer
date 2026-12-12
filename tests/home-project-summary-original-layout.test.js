"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("./helpers/presentation-source");
const path = require("node:path");
const vm = require("node:vm");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");

test("Mini Program home summary fully expands the original five-column table without paging", () => {
  const web = read("index.html").split('<section class="panel hq-project-summary-card"')[1].split("</section>")[0];
  assert.equal((web.match(/role="columnheader"/g) || []).length, 5);
  assert.match(web, /hq-project-summary-total/);
  assert.doesNotMatch(web, /序号|跳至第|productSummaryPageInput|productSummaryJump/);
  const home = read("miniprogram-app/miniprogram/pages/home/index.wxml");
  const hqBusiness = read("miniprogram-app/miniprogram/components/hq-business-dashboard/index.wxml");
  const mini = hqBusiness.split('<view class="web-panel hq-project-summary-panel">')[1].split('<view class="web-panel business-panel">')[0];
  assert.match(home, /<hq-business-dashboard id="hqBusinessDashboard"/);
  assert.match(mini, /<project-summary id="hq-project-summary"/);
  assert.doesNotMatch(mini, /list-row-number|跳至第|jumpHqProductSummaryPage/);
  assert.doesNotMatch(mini, /hq-project-summary-pagination|上一页|下一页|跳至/);
  assert.doesNotMatch(read("miniprogram-app/miniprogram/pages/team-dashboard/index.wxml"), /hq-project-summary-pagination|HqProductSummaryPage/);
  const component = read("miniprogram-app/miniprogram/components/project-summary/index.wxml");
  assert.doesNotMatch(component, /list-row-number|序号|跳至第/);
  assert.match(component, /summary-total/);
  assert.match(home, /businessPage\.total > 0/);
  assert.match(home, /class="list-row-number">序号/);
  assert.match(home, /jumpHqPage/);
});

test("Web summary hides single-page controls without changing displayed projects or totals", () => {
  const source = read("app.js");
  const start = source.indexOf("  function renderProductSummary()");
  const end = source.indexOf("\n  function limited(", start);
  assert.ok(start >= 0 && end > start);
  const render = source.slice(start, end);
  for (const total of [0, 1, 3, 10, 11, 21]) {
    const nodes = new Map();
    const $ = (id) => {
      if (!nodes.has(id)) nodes.set(id, {});
      return nodes.get(id);
    };
    const rows = Array.from({ length: Math.min(total, 10) }, (_, i) => ({ name: `样例项目${i + 1}`, verification: i, recharge: i, experience: i, refund: 0 }));
    const totals = { verification: 12, recharge: 24, experience: 6, refund: 0 };
    const totalPages = Math.max(1, Math.ceil(total / 10));
    vm.runInNewContext(render + ";renderProductSummary();", {
      $, state: { productSummary: { rows, total, totalPages, pageNumber: 1 }, data: { totals }, productSummaryLoading: false },
      fmt: new Intl.NumberFormat("zh-CN"), escapeHtml: String, finiteCount: Number, finiteNumber: Number
    });
    assert.equal($("productSummaryPager").hidden, total <= 10);
    assert.equal($("productSummaryPrevious").disabled, true);
    assert.equal($("productSummaryNext").disabled, totalPages === 1);
    assert.equal($("productSummaryRecharge").textContent, "24");
    assert.equal($("productSummaryVerification").textContent, "12");
    assert.equal(($("productSummaryBody").innerHTML.match(/role="row"/g) || []).length, rows.length);
    assert.equal(nodes.has("productSummaryPageInput"), false);
    assert.equal(nodes.has("productSummaryJump"), false);
  }
  assert.doesNotMatch(source, /jumpSummary|productSummaryJump|productSummaryPageInput/);
  assert.doesNotMatch(read("miniprogram-app/miniprogram/pages/home/index.js"), /hqProjectSummaryInput|jumpHqProductSummaryPage/);
  assert.match(source, /const RANKING_PAGE_SIZE = 10;/);
});
