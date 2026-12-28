"use strict";

const assert = require("node:assert/strict");
const fs = require("./helpers/presentation-source");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");

test("mini-program shared controls stop scaling after the tablet breakpoint", () => {
  const wxss = read("miniprogram-app", "miniprogram", "app.wxss");
  assert.match(wxss, /@media \(min-width: 700px\) \{/);
  assert.match(wxss, /page \.page \{[^}]*max-width: 1120px;[^}]*padding: 20px 0 36px;/s);
  assert.match(wxss, /page \.input, page \.picker, page \.textarea \{[^}]*min-height: 48px;[^}]*font-size: 16px;/s);
  assert.match(wxss, /page \.primary, page \.secondary, page \.danger, page \.ghost \{[^}]*min-height: 48px;[^}]*font-size: 16px;/s);
  assert.match(wxss, /page \.button-row \{ gap: 12px; \}/,
    "tablet action rows must retain a physical gap between controls");
  assert.match(wxss, /page \.facts \{[^}]*grid-template-columns: repeat\(auto-fit, minmax\(180px, 1fr\)\);/s,
    "compact facts should fill available tablet columns without leaving a forced empty half");
});

test("login and password reset use bounded tablet forms", () => {
  const loginJs = read("miniprogram-app", "miniprogram", "pages", "login", "index.js");
  const loginWxml = read("miniprogram-app", "miniprogram", "pages", "login", "index.wxml");
  const login = read("miniprogram-app", "miniprogram", "pages", "login", "index.wxss");
  const reset = read("miniprogram-app", "miniprogram", "pages", "password-reset", "index.wxss");

  assert.match(login, /@media \(min-width: 600px\) \{/,
    "compact and full-size tablets must both enter the dedicated public-login layout");
  assert.match(login, /\.login-shell \{ max-width: 460px; padding-bottom: 0; \}/);
  assert.match(login, /\.login-card \{[^}]*padding: 28px 32px 26px;[^}]*border-radius: 20px;/s);
  assert.match(login, /\.login-card \.input \{[^}]*min-height: 48px;[^}]*font-size: 16px;/s);
  assert.match(login, /\.phone-quick-login \{[^}]*width: 100% !important;[^}]*height: 48px;/s);
  assert.match(login, /\.login-background \{[^}]*left: 0;[^}]*width: 100%;[^}]*margin-left: 0;/s,
    "tablet portrait login must not retain the narrow 520px image strip or side colour seam");
  assert.doesNotMatch(login, /width: 520px|margin-left: -260px/,
    "the retired fixed-width tablet artwork must not return");
  assert.match(login, /@media \(min-width: 600px\)[\s\S]*?\.login-page\.tablet-side-layout \.login-background\.tablet-art-landscape \{[^}]*width: 44vw;[^}]*height: 100%;/s,
    "landscape and short near-square tablets must reserve a complete uncropped artwork region beside the bounded form");
  assert.match(loginWxml, /wx:if="\{\{tabletLandscape\}\}" class="tablet-art-seam"/);
  assert.match(login, /\.login-page\.tablet-side-layout > \.tablet-art-seam \{[^}]*background: linear-gradient\(90deg, transparent 52%/s,
    "side-layout artwork must fade into the warm page instead of showing a differently coloured rectangle");
  assert.match(loginWxml, /mode="\{\{tabletLayout \? 'aspectFit' : 'widthFix'\}\}"/,
    "tablet rotation must switch the brand art to a complete landscape fit");
  assert.match(loginJs, /tabletLandscape: windowWidth >= 600 && windowHeight > 0[\s\S]*?windowWidth > windowHeight \|\| windowWidth \/ windowHeight >= 0\.86/,
    "other tablet widths, near-square foldables, and orientation changes must use the same login artwork contract");
  assert.match(reset, /@media \(min-width: 700px\) \{/);
  assert.match(reset, /\.reset-card \{[^}]*max-width: 540px;[^}]*padding: 42px 44px 36px;/s);
});

test("role homes use a bounded tablet dashboard instead of a magnified phone", () => {
  const js = read("miniprogram-app", "miniprogram", "pages", "home", "index.js");
  const wxml = read("miniprogram-app", "miniprogram", "pages", "home", "index.wxml");
  const wxss = read("miniprogram-app", "miniprogram", "pages", "home", "index.wxss");
  const context = read("PROJECT_CONTEXT.md");

  assert.match(wxss, /@media \(min-width: 700px\) \{/);
  assert.match(wxss, /\.workspace-main, \.role-teacher \.workspace-main \{[^}]*max-width: 1120px;[^}]*margin: 20px auto 0;/s);
  assert.match(wxss, /\.role-store \.workspace-main \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);[^}]*gap: 16px;/s);
  assert.match(wxss, /\.role-teacher \.workspace-main \{[^}]*grid-template-columns: minmax\(240px, \.72fr\) minmax\(0, 1\.28fr\);[^}]*gap: 16px;/s,
    "teacher profile and quota cards should use the available tablet width");
  assert.match(wxss, /\.role-store \.workspace-main > \.overview-panel,[\s\S]*?\.role-store \.workspace-main > \.customer-panel,[\s\S]*?grid-column: 1 \/ -1;/,
    "wide data tables stay full width while compact profile cards may use two columns");
  assert.match(wxss, /\.range-presets \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);[^}]*gap: 8px;/s);
  assert.match(wxss, /\.record-tabs \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);[^}]*gap: 8px;/s,
    "business tabs must not overlap or float over one another on iPad");
  assert.match(wxss, /\.summary-scroll \{ height: auto !important; \}/,
    "project summary height must follow its real tablet rows");
  assert.match(wxss, /\.record-scroll\[data-visible-rows="5"\], \.customer-scroll\[data-visible-rows="5"\] \{ height: 308px !important; \}/,
    "tablet lists retain compact per-row sizing, with ten-row extensions tested separately");
  assert.match(wxss, /\.summary-table, \.record-table, \.customer-table \{ width: auto; min-width: 100%; \}/,
    "tablet tables should size columns from their longest values and scroll only when needed");
  assert.match(wxss, /\.summary-table \.table-row > view, \.record-table \.table-row > view, \.customer-table \.table-row > view \{[^}]*height: 52px;[^}]*padding: 8px 12px;[^}]*font-size: 14px;/s,
    "tablet table cells should keep a compact, uniform typography");
  assert.match(wxss, /\.archived-section \{ border-color: #e1cfaf; background: #fffaf3; \}/,
    "the archived section must share the warm ivory card palette");
  assert.match(wxml, /class="table-scroll record-scroll" data-visible-rows="\{\{\(businessType === 'RECHARGE' \|\| businessType === 'REFUND'\) \? 'auto' : businessTabletVisibleRows\}\}"/);
  assert.match(wxml, /class="table-scroll customer-scroll" data-visible-rows="\{\{activeCustomers\.tabletVisibleRows\}\}"/);
  assert.match(js, /businessTabletVisibleRows: visibleRows/);
  assert.match(js, /tabletVisibleRows: Math\.min\(10, rows\.length\)/);
  assert.match(context, /小程序在平板（含 iPad）上不得把手机 `rpx` 版面按屏宽整体放大/);
});

test("query and review pages use compact tablet filters and ten-row result viewports", () => {
  const customersWxml = read("miniprogram-app", "miniprogram", "pages", "customers", "index.wxml");
  const customersWxss = read("miniprogram-app", "miniprogram", "pages", "customers", "index.wxss");
  const recordsWxml = read("miniprogram-app", "miniprogram", "pages", "records", "index.wxml");
  const recordsWxss = read("miniprogram-app", "miniprogram", "pages", "records", "index.wxss");
  const reviewsWxml = read("miniprogram-app", "miniprogram", "pages", "reviews", "index.wxml");
  const reviewsWxss = read("miniprogram-app", "miniprogram", "pages", "reviews", "index.wxss");
  const directoryWxml = read("miniprogram-app", "miniprogram", "pages", "hq-directory", "index.wxml");
  const directoryWxss = read("miniprogram-app", "miniprogram", "pages", "hq-directory", "index.wxss");

  for (const wxss of [customersWxss, recordsWxss, reviewsWxss, directoryWxss]) {
    assert.match(wxss, /@media \(min-width: 700px\) \{/,
      "every query surface must stop scaling its phone rpx layout on an iPad");
  }
  for (const wxss of [customersWxss, recordsWxss]) {
    assert.match(wxss, /@media \(min-width: 700px\)[\s\S]*?\.query-grid \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/s,
      "tablet query conditions should use four compact columns before wrapping");
    assert.match(wxss, /@media \(min-width: 700px\)[\s\S]*?\.query-grid \.query-wide \{ grid-column: auto; \}/,
      "phone-wide fields should share compact columns only on tablets");
  }
  assert.match(reviewsWxml, /class="filter-switches \{\{recordType === 'RECHARGE' \? 'has-review-types' : ''\}\}"/,
    "review type and query mode switches must belong to one filter workbench");
  assert.doesNotMatch(reviewsWxml, /class="fixed-type"/,
    "review type already comes from the active review tab and must not be repeated as an odd filter tile");
  assert.match(reviewsWxss, /\.filter-switches\.has-review-types \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/s);
  assert.match(reviewsWxss, /\.review-filter-grid \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/s,
    "review store, status, and query must be three equal outer columns on tablets");
  assert.match(reviewsWxss, /\.filter-card \.review-type-tabs button, \.filter-card \.mode-tabs button \{[^}]*height: 36px;[^}]*min-height: 36px;[^}]*font-size: 14px;/s,
    "review switches must stop at one compact tablet height");
  assert.match(reviewsWxss, /\.review-filter-grid \.field > \.field-label \{[^}]*font-size: 24rpx;[^}]*font-weight: 700;/s,
    "phone review labels must use the same 24rpx query typography as customer and record queries");
  assert.match(reviewsWxss, /@media \(min-width: 700px\)[\s\S]*?\.review-filter-grid \.field > \.field-label \{[^}]*font-size: 14px;[^}]*font-weight: 700;/s,
    "tablet review labels must use the same 14px query typography as customer and record queries");
  assert.match(reviewsWxss, /\.field input, \.field textarea, \.picker,\s*\.review-filter-grid \.field input, \.review-filter-grid \.picker \{[^}]*min-height: 38px;[^}]*height: 38px;[^}]*font-size: 14px;/s,
    "the tablet override must match the earlier high-specificity review picker rule so fields really align on one compact physical baseline");
  assert.match(reviewsWxss, /\.review-action-cell \{ grid-column: auto; align-self: start; margin-top: 0; \}/,
    "each review action must occupy one direct tablet grid cell from the same top baseline");
  assert.match(reviewsWxss, /\.review-filter-grid \.field > \.field-label \{[^}]*font-size: 14px;[^}]*font-weight: 700;/s,
    "the tablet override must match the earlier high-specificity review label rule and reuse the established query label typography");
  assert.match(reviewsWxss, /\.review-action-cell::before \{[^}]*height: 16px;[^}]*margin-bottom: 5px;/s,
    "review actions must reserve the same label line so their controls align with the picker top edge");
  assert.match(reviewsWxss, /\.filter-card \.review-action-cell button \{[^}]*width: 100%;[^}]*height: 38px;[^}]*min-height: 38px;[^}]*font-size: 14px;/s,
    "review query actions must exactly match the adjacent filter field height");
  assert.doesNotMatch(reviewsWxml, /button-row review-query-actions/,
    "review query actions must not be nested into a separate two-column wrapper");
  assert.match(reviewsWxss, /\.review-table \{[^}]*width: auto;[^}]*min-width: 100%;[^}]*display: inline-table;[^}]*table-layout: auto;/s,
    "review columns must derive their width from the longest visible value");
  assert.match(reviewsWxss, /\.review-row \{[^}]*display: table-row;/s,
    "review rows must use the shared adaptive table layout");
  assert.match(reviewsWxss, /\.review-row > text, \.review-row > view \{[^}]*display: table-cell;[^}]*padding: 10rpx 18rpx;[^}]*font-size: 24rpx;[^}]*white-space: nowrap;/s,
    "review cells must use one readable phone size, equal gutters, and no wrapping");
  assert.match(reviewsWxss, /@media \(min-width: 700px\)[\s\S]*?\.review-row > text, \.review-row > view \{[^}]*padding: 6px 12px;[^}]*font-size: 14px;/s,
    "tablet review cells must keep the same readable size and equal gutters");
  assert.match(reviewsWxss, /\.review-type-tabs button \{[^}]*width: 100%;[^}]*min-width: 0;/s,
    "recharge and refund review tabs should fill their two balanced tablet columns");
  assert.match(directoryWxss, /\.search-fields \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/s);
  assert.match(directoryWxss, /\.search-fields label > text \{[^}]*font-size: 24rpx;/s,
    "store and teacher directory query labels must match the established phone query typography");
  assert.match(directoryWxss, /\.search-fields input \{[^}]*font-size: 26rpx;/s,
    "store and teacher directory query values must remain as readable as other phone query fields");
  assert.match(directoryWxss, /\.search-actions button \{[^}]*font-size: 24rpx;/s,
    "store and teacher directory query actions must not use a smaller phone label");
  assert.match(directoryWxss, /\.data-table \{[^}]*width: auto;[^}]*min-width: 100%;[^}]*display: inline-table;[^}]*table-layout: auto;/s,
    "directory columns must be content-driven rather than fixed by one role-specific grid");
  assert.match(directoryWxss, /\.table-row \{[^}]*display: table-row;/s,
    "directory rows must share the adaptive table layout");
  assert.match(directoryWxss, /\.table-row > text \{[^}]*display: table-cell;[^}]*padding: 10rpx 18rpx;[^}]*font-size: 24rpx;[^}]*white-space: nowrap;/s,
    "directory cells must keep one size and scroll instead of shrinking or wrapping");

  assert.match(customersWxml, /data-visible-rows="\{\{customers\.length > 10 \? 10 : customers\.length\}\}"/);
  assert.match(recordsWxml, /data-visible-rows="\{\{recordType === 'RECHARGE' \? 'auto' : \(records\.length > 10 \? 10 : records\.length\)\}\}"/);
  assert.match(reviewsWxml, /data-visible-rows="\{\{recordType === 'RECHARGE' \? 'auto' : \(rows\.length > 10 \? 10 : rows\.length\)\}\}"/);
  assert.equal((directoryWxml.match(/data-visible-rows=/g) || []).length, 3,
    "search, active and archived directory tables each own a ten-row page");
  assert.match(customersWxss, /\.customer-table-scroll\[data-visible-rows="5"\] \{ height: 344px; \}/);
  assert.match(recordsWxss, /\.record-scroll\[data-visible-rows="5"\] \{ height: 344px; \}/);
  assert.match(reviewsWxss, /\.table-scroll\[data-visible-rows="5"\] \{ height: 308px; \}/);
  assert.match(directoryWxss, /\.table-scroll\[data-visible-rows="5"\] \{ height: 332px; \}/);
  assert.match(customersWxss, /@media \(min-width: 700px\)[\s\S]*?\.search-card \.query-modes button \{ min-height: 38px; font-size: 14px; \}/s,
    "customer query mode controls must use the same compact tablet density as the other query pages");
  assert.match(customersWxss, /@media \(min-width: 700px\)[\s\S]*?\.query-grid \.input, \.query-grid \.picker \{[^}]*min-height: 42px;[^}]*font-size: 14px;/s,
    "customer query filter controls must not retain magnified phone geometry on iPad");
  assert.doesNotMatch(customersWxss, /\.customer-summary|\.summary-stages/,
    "the removed customer summary must not retain tablet-only layout rules");
  assert.match(customersWxss, /\.customer-table \{[^}]*width: auto;[^}]*min-width: 100%;[^}]*display: inline-table;[^}]*table-layout: auto;/s,
    "customer query columns must derive their widths from the current page values");
  assert.match(customersWxss, /\.customer-row \{[^}]*display: table-row;/s,
    "customer results must use the shared adaptive table layout");
  assert.match(customersWxss, /\.customer-row text \{[^}]*display: table-cell;[^}]*padding: 10rpx 18rpx;[^}]*font-size: 24rpx;[^}]*white-space: nowrap;/s,
    "customer result cells must keep one size, equal gutters, and no wrapping");
  assert.match(recordsWxss, /@media \(min-width: 700px\)[\s\S]*?\.summary-grid \.summary-value \{[^}]*font-size: 17px;/s,
    "record query totals must use a compact tablet numeral size");
  assert.match(recordsWxss, /\.record-table, \.verification-table, \.product-purchase-table \{[^}]*width: auto;[^}]*min-width: 100%;[^}]*display: inline-table;[^}]*table-layout: auto;/s,
    "recharge, refund, verification, and product queries must share content-driven widths");
  assert.match(recordsWxss, /\.record-row \{[^}]*display: table-row;/s,
    "all record query rows must use the shared adaptive table layout");
  assert.match(recordsWxss, /\.record-row text \{[^}]*display: table-cell;[^}]*padding: 10rpx 18rpx;[^}]*font-size: 24rpx;[^}]*white-space: nowrap;/s,
    "record result cells must keep one size and scroll instead of shrinking or wrapping");
  assert.match(recordsWxml, /class="button-row query-actions \{\{mode === 'browse' && !customRange \? 'inline-query-actions' : ''\}\}"/);
  assert.match(recordsWxss, /@media \(min-width: 700px\)[\s\S]*?\.filter-card \{ padding: 16px 18px; \}/s,
    "record query cards should use compact tablet padding instead of magnifying the phone surface");
  assert.match(recordsWxss, /\.filter-card \.query-modes button \{ min-height: 38px;[^}]*font-size: 14px; \}/,
    "record query mode switches must stay compact while remaining tappable on tablets");
  assert.match(recordsWxss, /\.query-grid \.input, \.query-grid \.picker \{ min-height: 42px;[^}]*font-size: 14px; \}/,
    "recharge, verification, and product filter controls must share one compact tablet height");
  assert.match(recordsWxss, /\.query-actions button \{ min-height: 42px;[^}]*font-size: 14px; \}/,
    "record query and reset actions must align to the same compact control height");
  assert.match(recordsWxss, /\.query-grid \.query-time \{ grid-column: 1; \}/);
  assert.match(recordsWxss, /\.query-actions\.inline-query-actions \{ grid-column: 2 \/ -1; align-self: end; \}/,
    "recharge, verification, and product searches should share the time-range row on tablets");
});

test("operational core queries keep compact tablet controls and independent result sections", () => {
  const inactiveWxml = read("miniprogram-app", "miniprogram", "pages", "inactive-customers", "index.wxml");
  const inactiveWxss = read("miniprogram-app", "miniprogram", "pages", "inactive-customers", "index.wxss");
  const balanceWxml = read("miniprogram-app", "miniprogram", "pages", "low-balance-customers", "index.wxml");
  const balanceWxss = read("miniprogram-app", "miniprogram", "pages", "low-balance-customers", "index.wxss");
  const ratingWxml = read("miniprogram-app", "miniprogram", "pages", "rating-analysis", "index.wxml");
  const ratingWxss = read("miniprogram-app", "miniprogram", "pages", "rating-analysis", "index.wxss");

  for (const wxss of [inactiveWxss, balanceWxss, ratingWxss]) {
    assert.match(wxss, /@media \(min-width: 700px\) \{/,
      "every operational query must replace magnified rpx geometry with physical tablet sizes");
    assert.match(wxss, /\.result-export \{[^}]*grid-template-columns: minmax\(0, 1fr\) 310px;/s,
      "export text and the two format buttons must occupy separate tablet columns");
    assert.match(wxss, /\.export-buttons \{ gap: 8px; \}/,
      "PDF and Excel buttons must remain separated on an iPad");
  }
  for (const [wxml, wxss, tableClass] of [
    [inactiveWxml, inactiveWxss, "inactive"],
    [balanceWxml, balanceWxss, "low-balance"]
  ]) {
    assert.equal((wxml.match(/class="result-section"/g) || []).length, 2,
      "each warning query must render its two result categories as separate sections");
    assert.match(wxss, new RegExp(`\\.${tableClass}-table \\{[^}]*width: auto;[^}]*min-width: 100%;[^}]*display: inline-table;[^}]*table-layout: auto;`, "s"),
      "tablet columns must size from their contents and scroll only inside their own table");
    assert.match(wxss, new RegExp(`@media \\(min-width: 700px\\)[\\s\\S]*?\\.${tableClass}-table-scroll\\[data-visible-rows="5"\\] \\{ height: 344px; \\}`, "s"),
      "each category keeps a bounded five-row tablet viewport");
  }
  assert.match(inactiveWxml, /class="query-grid"[\s\S]*门店范围[\s\S]*核销间隔至少多少天[\s\S]*class="button-row query-action-cell[^\"]*"[\s\S]*开始查询[\s\S]*<\/view>/,
    "active-warning fields and its query action must share one grid container");
  assert.match(inactiveWxss, /\.query-action-cell \{[^}]*grid-column: 1 \/ -1;/,
    "the active-warning query action must remain a full-width row on phones");
  assert.match(inactiveWxss, /@media \(min-width: 700px\)[\s\S]*?\.query-grid \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);[\s\S]*?\.query-action-cell \{[^}]*grid-column: 3;[^}]*grid-row: 1;/s,
    "store scope, inactivity threshold, and query action must share one aligned iPad row");
  assert.match(inactiveWxss, /\.query-action-cell::before \{[^}]*height: 16px;[^}]*margin-bottom: 5px;/,
    "the iPad query action must reserve the same label line as its adjacent fields");
  assert.match(ratingWxss, /\.chart-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/,
    "rating charts remain side by side without overlap on an iPad");
  assert.match(ratingWxml, /导出 PDF[\s\S]*导出 Excel/,
    "rating analysis exposes both export formats in the same responsive workbench");
});

test("store and teacher workflows use bounded two-column tablet surfaces", () => {
  const createWxml = read("miniprogram-app", "miniprogram", "pages", "customer-create", "index.wxml");
  const createWxss = read("miniprogram-app", "miniprogram", "pages", "customer-create", "index.wxss");
  const rechargeWxml = read("miniprogram-app", "miniprogram", "pages", "recharge", "index.wxml");
  const rechargeWxss = read("miniprogram-app", "miniprogram", "pages", "recharge", "index.wxss");
  const purchaseWxml = read("miniprogram-app", "miniprogram", "pages", "product-purchase", "index.wxml");
  const purchaseWxss = read("miniprogram-app", "miniprogram", "pages", "product-purchase", "index.wxss");
  const verificationWxml = read("miniprogram-app", "miniprogram", "pages", "verification", "index.wxml");
  const verificationWxss = read("miniprogram-app", "miniprogram", "pages", "verification", "index.wxss");
  const pickerWxss = read("miniprogram-app", "miniprogram", "components", "customer-picker", "index.wxss");
  const cameraWxss = read("miniprogram-app", "miniprogram", "components", "camera-capture", "index.wxss");

  for (const wxss of [createWxss, rechargeWxss, purchaseWxss, verificationWxss, pickerWxss, cameraWxss]) {
    assert.match(wxss, /@media \(min-width: 700px\) \{/,
      "every store/teacher workflow surface must stop scaling rpx at the tablet breakpoint");
  }
  assert.match(createWxml, /class="create-workspace"/);
  assert.match(createWxss, /\.create-workspace \{[^}]*grid-template-columns: minmax\(0, \.82fr\) minmax\(0, 1\.18fr\);/s);
  for (const wxml of [rechargeWxml, purchaseWxml, verificationWxml]) {
    assert.match(wxml, /class="workflow-grid"/);
    assert.match(wxml, /workflow-wide/);
  }
  for (const wxss of [rechargeWxss, purchaseWxss, verificationWxss]) {
    assert.match(wxss, /\.workflow-grid \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/s);
  }
  assert.match(read("miniprogram-app", "miniprogram", "components", "query-customer-search", "index.wxss"), /@media \(min-width: 700px\)[\s\S]*height: 72px/);
  assert.match(cameraWxss, /\.preview, \.placeholder \{ height: 300px;/,
    "the shared camera preview must not become a giant rpx panel on iPad");
});

test("store and teacher customer/order details use compact adaptive tablet workspaces", () => {
  const customerWxml = read("miniprogram-app", "miniprogram", "pages", "customer-detail", "index.wxml");
  const customerWxss = read("miniprogram-app", "miniprogram", "pages", "customer-detail", "index.wxss");
  const orderWxml = read("miniprogram-app", "miniprogram", "pages", "order-detail", "index.wxml");
  const orderWxss = read("miniprogram-app", "miniprogram", "pages", "order-detail", "index.wxss");

  assert.match(customerWxml, /class="customer-communication-grid"/);
  assert.match(customerWxml, /class="customer-summary-grid"/);
  assert.match(customerWxml, /<view wx:if="\{\{balances\.length\}\}" class="balance-table">/);
  assert.doesNotMatch(customerWxss, /\.balance-scroll\b/);
  assert.match(customerWxml, /class="retail-summary-scroll" data-visible-rows="\{\{retailProductSummary\.length > 5 \? 5 : retailProductSummary\.length\}\}"/);
  assert.match(customerWxml, /class="table-scroll record-scroll [^"]*project-scroll[^"]*"[^\n]*data-visible-rows="\{\{\(historyType === 'RECHARGE' \|\| historyType === 'REFUND'\) \? 'auto' : visibleHistory\.length\}\}"/);
  assert.doesNotMatch(customerWxml.match(/<scroll-view[^\n]*record-scroll[^\n]*/)?.[0] || "", /scroll-y=/);
  assert.match(customerWxss, /@media \(min-width: 700px\)[\s\S]*?\.customer-summary-grid \{[^}]*grid-template-columns: minmax\(min-content, 1fr\) minmax\(0, 1fr\);/s);
  assert.match(customerWxss, /\.customer-summary-grid > \.card \{ min-width: 0; height: 100%; margin: 0; \}/,
    "paired customer cards must be allowed to shrink inside either tablet column");
  assert.match(customerWxss, /@media \(min-width: 700px\)[\s\S]*?\.retail-summary-table, \.record-table \{ width: auto; min-width: 100%; \}/s);
  assert.match(customerWxss, /@media \(min-width: 700px\)[\s\S]*?\.balance-table-row text \{ padding: 6px 2px; \}/,
    "leave room for all five columns even when the tablet summary is half-width");
  assert.match(customerWxss, /\.balance-table-row\s*\{[^}]*display:\s*table-row;/s,
    "customer balance rows must use the intrinsic table layout");
  assert.match(customerWxss, /\.record-row\s*\{[^}]*display:\s*table-row;/s,
    "customer history rows must use the intrinsic table layout");
  assert.match(customerWxss, /\.balance-table-row text, \.retail-summary-row text, \.record-row text\s*\{[^}]*height:\s*52px;[^}]*padding:\s*8px 12px;[^}]*font-size:\s*14px;/s,
    "customer tablet cells should use the same compact typography");
  assert.match(customerWxss, /\.customer-communication-grid > \.card \{ display: flex; flex-direction: column;/);
  assert.match(customerWxss, /@media \(min-width: 700px\)[^]*?\.customer-communication-grid \{ height: calc\(100vh - 128px/);
  assert.match(customerWxss, /\.customer-communication-grid \.notes-input, \.customer-communication-grid \.message-list \{[^}]*flex: 1/);
  assert.match(customerWxss, /\.record-scroll\[data-visible-rows="5"\] \{ height: 308px; \}/);
  assert.match(orderWxml, /class="order-secondary-grid"/);
  assert.match(orderWxss, /@media \(min-width: 700px\)[\s\S]*?\.order-hero \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto;/s,
    "recharge, refund, normal verification, and experience verification must share a compact horizontal tablet header");
  assert.match(orderWxss, /@media \(min-width: 700px\)[\s\S]*?\.fact-grid \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/s);
  assert.match(orderWxml, /class="detail-time"/);
  assert.match(orderWxml, /detail-grid-three/,
    "a three-field verification detail must not reserve an empty fourth tablet column");
  assert.match(orderWxml, /'detail-grid-three' : 'detail-grid-reviewed'/,
    "recharge, refund, and supplement details must use dedicated reviewed-order time columns");
  assert.match(orderWxss, /\.detail-grid\.detail-grid-reviewed\s*\{[^}]*grid-template-columns:\s*minmax\(96px, \.62fr\) minmax\(72px, \.5fr\) repeat\(2, minmax\(190px, 1\.44fr\)\);/s,
    "submitted and reviewed timestamps must receive wider tablet columns than type and count");
  assert.match(orderWxss, /\.detail-grid\.detail-grid-three\s*\{[^}]*grid-template-columns:\s*minmax\(0, \.8fr\) minmax\(0, \.65fr\) minmax\(260px, 2\.5fr\);/s,
    "the verification submission time must receive the remaining tablet width");
  assert.match(orderWxss, /\.detail-grid \.detail-time \.detail-value \{[^}]*width: max-content;[^}]*max-width: none;[^}]*overflow: visible;[^}]*text-overflow: clip;[^}]*white-space: nowrap;/s,
    "tablet work-order timestamps must remain complete instead of becoming an ellipsis");
  assert.match(orderWxss, /\.order-secondary-grid \{[^}]*grid-template-columns: repeat\(auto-fit, minmax\(300px, 1fr\)\);/s,
    "optional gifts and work-order notes should fill one or two tablet columns without an empty forced column");
  assert.match(orderWxss, /\.photo-grid \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/,
    "the four visible work-order photos share one compact tablet row");
  assert.match(orderWxss, /\.photo-frame \{ height: clamp\(180px, 24vw, 230px\);/,
    "evidence photos should respond to the tablet width without becoming giant cards");
  assert.doesNotMatch(orderWxss, /\.photo-card:nth-child\(4\) \{[^}]*grid-column:\s*1\s*\/\s*-1;/,
    "the fourth and final visible work-order photo must not stretch into a giant full-width iPad card");
  assert.match(orderWxss, /\.export-card \{[^}]*grid-template-columns: minmax\(180px, \.42fr\) minmax\(0, 1fr\);/s,
    "export actions should use a compact horizontal tablet row");
});

test("headquarters creation and project-template forms use compact tablet grids", () => {
  const storeCreateWxml = read("miniprogram-app", "miniprogram", "pages", "store-create", "index.wxml");
  const storeCreateWxss = read("miniprogram-app", "miniprogram", "pages", "store-create", "index.wxss");
  const productCreateWxml = read("miniprogram-app", "miniprogram", "pages", "product-create", "index.wxml");
  const productCreateWxss = read("miniprogram-app", "miniprogram", "pages", "product-create", "index.wxss");
  const retailCreateWxss = read("miniprogram-app", "miniprogram", "pages", "retail-product-create", "index.wxss");
  const teacherCreateWxml = read("miniprogram-app", "miniprogram", "pages", "teacher-create", "index.wxml");
  const teacherCreateWxss = read("miniprogram-app", "miniprogram", "pages", "teacher-create", "index.wxss");
  const productDetailWxml = read("miniprogram-app", "miniprogram", "pages", "product-detail", "index.wxml");
  const productDetailWxss = read("miniprogram-app", "miniprogram", "pages", "product-detail", "index.wxss");

  assert.match(storeCreateWxml, /class="store-create-grid"/);
  assert.match(storeCreateWxml, /class="store-fields"/);
  assert.match(storeCreateWxss, /@media \(min-width: 700px\)[\s\S]*?\.store-create-grid \{[^}]*padding: 18px;[^}]*background: #fffaf3;[^}]*border: 1px solid #dfcfb4;/s,
    "the tablet store form should use one compact shared surface instead of two stretched half-width cards");
  assert.match(storeCreateWxss, /\.store-create-grid \.panel \{[^}]*padding: 0;[^}]*background: transparent;[^}]*border: 0;/s);
  assert.match(storeCreateWxss, /\.store-data-panel \.store-fields \{[^}]*grid-template-columns: minmax\(130px, \.65fr\) minmax\(230px, 1\.25fr\) minmax\(230px, 1\.2fr\);/s,
    "store name, full region, and address should occupy one content-weighted tablet row");
  assert.match(storeCreateWxss, /\.contact-data-panel \.store-fields \{[^}]*grid-template-columns: minmax\(140px, \.7fr\) minmax\(190px, \.95fr\) minmax\(260px, 1\.35fr\);/s,
    "contact name, phone, and password should occupy one content-weighted tablet row");
  assert.match(storeCreateWxss, /\.field-wide \{ grid-column: auto; \}/,
    "address and password must join their respective tablet row instead of forcing empty second rows");

  assert.match(productCreateWxml, /class="project-fields"/);
  assert.match(productCreateWxml, /class="field field-description"/);
  assert.match(productCreateWxss, /@media \(min-width: 700px\)[\s\S]*?\.project-fields \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/s,
    "project name and category should share a compact tablet row");
  assert.match(productCreateWxss, /\.field-description \{ grid-column: 1 \/ -1; \}/);
  assert.match(productCreateWxss, /\.field textarea \{ min-height: 128px;/,
    "the optional project description must not retain the magnified phone height");

  assert.match(retailCreateWxss, /@media \(min-width: 700px\)[\s\S]*?\.page \{[^}]*max-width: 900px;/s,
    "the one-field retail-product form must use a bounded tablet workspace");
  assert.match(retailCreateWxss, /\.panel \{[^}]*grid-template-columns: minmax\(150px, \.32fr\) minmax\(0, 1fr\);/s,
    "the retail product heading and its sole field should share one compact row");

  assert.match(teacherCreateWxml, /class="teacher-fields"/);
  assert.match(teacherCreateWxss, /@media \(min-width: 700px\)[\s\S]*?\.teacher-fields \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/s,
    "name, phone, and initial password should occupy one readable tablet row");
  assert.match(teacherCreateWxss, /\.rule-panel \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/,
    "teacher creation rules should use three equal tablet cards");

  assert.match(productDetailWxml, /class="instruction-grid"/);
  assert.match(productDetailWxss, /@media \(min-width: 700px\)[\s\S]*?\.instruction-grid \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/s,
    "verification and recharge receipt instructions should share the tablet width");
  assert.match(productDetailWxss, /\.logo-editor \{ grid-template-columns: 110px minmax\(0, 1fr\);/,
    "the shared receipt logo must stay compact instead of scaling with the iPad");
  assert.match(productDetailWxss, /\.instruction-field textarea \{ min-height: 320px;/);
});

test("HQ teacher detail uses a real tablet workspace instead of a magnified stack", () => {
  const wxml = read("miniprogram-app", "miniprogram", "pages", "teacher-detail", "index.wxml");
  const wxss = read("miniprogram-app", "miniprogram", "pages", "teacher-detail", "index.wxss");

  assert.match(wxml, /class="teacher-detail-grid"/);
  assert.match(wxml, /class="teacher-detail-sidebar"/);
  assert.match(wxml, /experience-overview-panel/);
  assert.match(wxml, /experience-project-panel/);
  assert.match(wxml, /experience-operations-panel/);
  assert.match(wxss, /@media \(min-width: 700px\)[\s\S]*?\.teacher-detail-grid \{[^}]*grid-template-columns: minmax\(0, 1fr\);/s,
    "medium tablets give complete monthly records the full workspace width");
  assert.match(wxss, /@media \(min-width: 1100px\)[\s\S]*?\.teacher-detail-grid \{[^}]*grid-template-columns: minmax\(280px, \.7fr\) minmax\(0, 1\.3fr\);/s,
    "profile/account and overview split only when there is room for both");
  assert.match(wxss, /\.experience-project-panel, \.experience-operations-panel \{ grid-column: 1 \/ -1; \}/);
  assert.match(wxss, /\.monthly-overview-grid \{[^}]*display: table;[^}]*table-layout: auto;/s,
    "all monthly rows must share intrinsic column widths so full project names cannot overlap quota numbers");
  assert.match(wxss, /\.quota-grid \{[^}]*display: table;[^}]*table-layout: auto;/s);
  assert.match(wxss, /\.monthly-overview-header, \.monthly-overview-card \{[^}]*display: table-row;/s);
  assert.match(wxml, /class="monthly-overview-scroll"[^>]*scroll-x[^>]*height: \{\{entitlements\.length \* 56 \+ 44\}\}px;/,
    "native horizontal scroll view includes the compact header, actual project rows and outer borders");
  assert.match(wxml, /class="quota-action"><button class="ghost delete-configuration"/,
    "the action keeps its own table cell instead of displacing the neighbouring data column");
  assert.match(wxss, /\.experience-project-panel \{[^}]*grid-template-columns: minmax\(0, 1fr\);/s);
  assert.match(wxss, /\.quota-grid \{[^}]*min-width: 680px;/s);
  assert.match(wxss, /\.forms-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
});

test("product purchase detail uses a compact tablet information layout", () => {
  const wxml = read("miniprogram-app", "miniprogram", "pages", "product-purchase-detail", "index.wxml");
  const wxss = read("miniprogram-app", "miniprogram", "pages", "product-purchase-detail", "index.wxss");
  const context = read("PROJECT_CONTEXT.md");

  assert.match(wxml, /class="detail-layout"[\s\S]*class="card purchase-card"[\s\S]*class="card notes"/s);
  assert.match(wxss, /@media \(min-width: 700px\)[\s\S]*?\.hero \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto;/s,
    "the work-order hero must become a compact horizontal tablet header");
  assert.match(wxss, /@media \(min-width: 700px\)[\s\S]*?\.page \.facts \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/s,
    "customer, product, store, and teacher should share one tablet row");
  assert.match(wxss, /\.detail-layout \{ display: grid; grid-template-columns: minmax\(0, 1\.35fr\) minmax\(260px, \.75fr\);/,
    "purchase facts and notes should use the tablet width instead of stacking oversized cards");
  assert.match(context, /全部工单详情在平板上必须使用紧凑横向工单头/);
});

test("HQ project management uses compact adaptive tablet cards", () => {
  const wxss = read("miniprogram-app", "miniprogram", "pages", "product-management", "index.wxss");
  const context = read("PROJECT_CONTEXT.md");

  assert.match(wxss, /@media \(min-width: 700px\)[\s\S]*?\.page \{[^}]*max-width: 1040px;/s,
    "project management must stay inside a bounded tablet workspace");
  assert.match(wxss, /\.product-list \{[^}]*grid-template-columns: repeat\(auto-fit, minmax\(300px, 1fr\)\);/s,
    "tablet width should automatically choose two or three compact project cards per row");
  assert.match(context, /项目按可用宽度自动使用两列或三列独立卡片/);
});

test("HQ retail product management uses compact adaptive tablet cards", () => {
  const wxml = read("miniprogram-app", "miniprogram", "pages", "retail-product-management", "index.wxml");
  const wxss = read("miniprogram-app", "miniprogram", "pages", "retail-product-management", "index.wxss");
  const context = read("PROJECT_CONTEXT.md");

  assert.match(wxml, /wx:elif="\{\{products\.length\}\}" class="product-list"/);
  assert.match(wxss, /@media \(min-width: 700px\)[\s\S]*?\.page \{[^}]*max-width: 1040px;/s,
    "retail product management must stay inside a bounded tablet workspace");
  assert.match(wxss, /\.product-list \{[^}]*grid-template-columns: repeat\(auto-fill, minmax\(260px, 1fr\)\);/s,
    "tablet width should automatically choose two or three compact retail product cards per row");
  assert.match(wxss, /\.product-head \{ display: none; \}/,
    "the compact phone table header must retire on tablets");
  assert.match(wxss, /\.status-button \{[^}]*width: 82px !important;[^}]*height: 38px;/s,
    "product status actions must remain compact and separate from card text");
  assert.match(context, /产品按可用宽度自动使用两列或三列卡片展示名称、状态和操作/);
  assert.doesNotMatch(wxml, /产品编号|product-code|item\.code/);
  assert.doesNotMatch(wxss, /grid-row:\s*3|product-code/,
    "removing the product code must also remove the empty tablet grid row");
});

test("HQ ranking uses one compact table and shows all four business metrics", () => {
  const homeWxml = read("miniprogram-app", "miniprogram", "pages", "home", "index.wxml");
  const homeWxss = read("miniprogram-app", "miniprogram", "pages", "home", "index.wxss");
  const homeJs = read("miniprogram-app", "miniprogram", "pages", "home", "index.js");
  const context = read("PROJECT_CONTEXT.md");

  assert.match(homeWxml, /class="hq-ranking-row hq-ranking-table-head"[\s\S]*充值[\s\S]*核销[\s\S]*体验[\s\S]*退费/);
  for (const metric of ["recharge", "verification", "experience", "refund"]) {
    assert.match(homeWxml, new RegExp(`\\{\\{item\\.${metric}\\}\\} 次`));
  }
  assert.doesNotMatch(homeWxml, /class="hq-ranking-selected-metric"|\{\{item\.share\}\}/,
    "ranking rows must not repeat a selected-only card or percentage");
  assert.doesNotMatch(homeJs, /selectedMetricLabel|selectedMetricValue|share:\s*`/,
    "the obsolete selected-only ranking card mapping must remain retired");
  assert.match(homeWxss, /\.hq-ranking-row \{[^}]*display: table-row;/s);
  assert.match(homeWxss, /\.hq-ranking-row > text\s*\{[^}]*display:\s*table-cell;/s);
  assert.match(homeWxss, /@media \(min-width: 700px\)[\s\S]*?\.hq-ranking-row > text\s*\{[^}]*height:\s*46px;[^}]*padding:\s*8px 12px;[^}]*font-size:\s*14px;/s);
  assert.match(homeWxss, /@media \(min-width: 700px\)[\s\S]*?\.hq-ranking-name\s*\{[^}]*font-size:\s*14px\s*!important;/s,
    "store and teacher names must use the same explicit compact tablet size as ranking metrics");
  const summaryWxss = read("miniprogram-app", "miniprogram", "components", "project-summary", "index.wxss");
  assert.match(summaryWxss, /\.summary-row > \.summary-name\s*\{[^}]*text-align:\s*center;/s,
    "project names and the global total label must share the centered summary alignment");
  assert.doesNotMatch(homeWxss, /\.hq-ranking-name \{[^}]*justify-content: flex-start|\.hq-ranking-name \{[^}]*text-align: left/s,
    "ranking entity names must align with the shared centered table columns");
  assert.doesNotMatch(homeWxss, /\.hq-ranking-list \{[^}]*grid-template-columns:\s*repeat\(2,/s,
    "the complete ranking must not split into two tablet columns");
  assert.match(context, /门店和老师编号只作为内部识别数据保留/,
    "complete ranking must show entity names without repeating internal store or teacher codes");
  assert.match(context, /小程序完整排名使用单列紧凑表格/);
});

test("HQ tablet filters use a balanced two-by-two control grid", () => {
  const homeWxml = read("miniprogram-app", "miniprogram", "pages", "home", "index.wxml");
  const homeWxss = read("miniprogram-app", "miniprogram", "pages", "home", "index.wxss");

  assert.match(homeWxml, /class="hq-filter-grid hq-ranking-control-grid"/);
  assert.match(homeWxml, /class="hq-control-field"/);
  assert.match(homeWxml, /class="hq-control-field hq-product-filter"[\s\S]*项目范围/);
  assert.doesNotMatch(homeWxml, /bindtap="resetHqRange"|恢复默认/);
  assert.doesNotMatch(homeWxml, /排序指标<\/text><button class="hq-inline-reset"/);
  assert.doesNotMatch(homeWxml, /class="hq-filter-actions"/);
  assert.match(homeWxss, /\.hq-ranking-control-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
  assert.match(homeWxss, /\.hq-ranking-control-grid \.hq-dimension-tabs \{[^}]*height: 46px;[^}]*min-height: 46px;[^}]*padding: 4px;/s);
  assert.match(homeWxss, /\.hq-ranking-control-grid \.hq-dimension-tabs button \{[^}]*height: 38px;[^}]*min-height: 0;/s);
  assert.match(homeWxss, /@media \(min-width: 700px\)[\s\S]*?\.hq-filters \.hq-filter-grid label > text,\s*\.hq-filters \.hq-control-label,\s*\.hq-filters \.filter-picker,\s*\.hq-filters \.hq-dimension-tabs button\s*\{\s*font-size:\s*14px;/s,
    "tablet HQ filter labels and values must match the 14px project-summary table typography");
  assert.doesNotMatch(homeWxss, /\.hq-inline-reset/);
});
