"use strict";

const assert = require("node:assert/strict");
const fs = require("./helpers/presentation-source");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");
const dashboard = require(path.join(root, "miniprogram-app", "miniprogram", "services", "home-dashboard.js"));

test("mini-program uses the shared mobile visual tokens and touch-sized controls", () => {
  const wxss = read("miniprogram-app", "miniprogram", "app.wxss");

  for (const token of ["#6f532e", "#a98243", "#607c6a", "#302a22", "#7c7062", "#dfcfb4", "#f3ede2"]) {
    assert.match(wxss, new RegExp(token, "i"), `missing shared mobile color token ${token}`);
  }
  assert.match(wxss, /\.input,\s*\.picker,\s*\.textarea\s*\{[^}]*min-height:\s*88rpx/s);
  assert.match(wxss, /\.picker\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s,
    "picker values must remain inside their rounded field on one line");
  assert.match(wxss, /\.primary,\s*\.secondary,\s*\.danger,\s*\.ghost\s*\{[^}]*min-height:\s*88rpx/s);
  assert.match(wxss, /\.action-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,/s,
    "mobile business actions should follow the compact two-column web layout");
  assert.match(wxss, /\.action\s+\.action-note\s*\{\s*display:\s*none;/,
    "redundant action explanations should stay hidden");
});

test("mini-program login is concise and keeps phone authorization and password entry", () => {
  const json = JSON.parse(read("miniprogram-app", "miniprogram", "pages", "login", "index.json"));
  const wxml = read("miniprogram-app", "miniprogram", "pages", "login", "index.wxml");
  const wxss = read("miniprogram-app", "miniprogram", "pages", "login", "index.wxss");
  const context = read("PROJECT_CONTEXT.md");
  const backgroundPath = path.join(root, "miniprogram-app", "miniprogram", "images", "login", "lusizhuoer-login-bg-v4.jpg");

  assert.equal(json.navigationStyle, "custom");
  const loginImageSources = [...wxml.matchAll(/<image\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(loginImageSources)], ["/images/login/lusizhuoer-login-bg-v4.jpg"],
    "the background and animated logo must reuse the refined brand artwork without adding a portrait");
  assert.match(wxml, /class="login-background \{\{tabletLandscape \? 'tablet-art-landscape' : ''\}\}" src="\/images\/login\/lusizhuoer-login-bg-v4\.jpg" mode="\{\{tabletLayout \? 'aspectFit' : 'widthFix'\}\}"/,
    "phones must retain widthFix while tablet landscape uses a complete, uncropped brand artwork");
  assert.doesNotMatch(wxml, /login-brand-image|brand-team\.jpg|OCEAN\s+WONDER/i,
    "the login page must not restore a portrait or the combined Ocean Wonder artwork");
  assert.ok(fs.existsSync(backgroundPath), "generated Lusizhuoer login background is missing");
  assert.ok(fs.statSync(backgroundPath).size < 250 * 1024, "login background must stay below 250 KB for the mini-program package");
  assert.match(wxml, /class="login-brand"><text>露思卓儿<\/text><\/view>/,
    "the exact four-character wordmark must remain native WXML text");
  assert.match(wxml, /class="login-card">[\s\S]*id="login-phone"[\s\S]*id="login-password"[\s\S]*id="login-submit"[\s\S]*id="login-phone-quick"[\s\S]*id="login-message"/,
    "all login controls and feedback must stay inside the bounded form panel");
  assert.match(wxml, /class="login-home"[^>]*hover-class="login-home-hover"[^>]*catchtap="returnToCompany"[^>]*>‹ 返回公司主页<\/button>/,
    "the separate staff login page must return to the public company home");
  assert.match(wxss, /\.login-home\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*20;[^}]*min-height:\s*76rpx;[^}]*pointer-events:\s*auto;/s,
    "the visible login return pill must own a foreground touch target");
  assert.doesNotMatch(wxml, /company-entry|project-entries|login-disclosure/,
    "the staff login page must not duplicate the public company or project home");
  assert.doesNotMatch(wxml, /brand-rule|login-divider|登录系统/,
    "the login must not restore decorative or explanatory template copy");
  assert.doesNotMatch(wxml, /login-system-mark/);
  assert.match(wxml, /open-type="getPhoneNumber"/);
  assert.match(wxml, />\s*<text>手机号快捷登录<\/text>\s*<\/button>/);
  assert.doesNotMatch(wxml, />\s*<text>[^<]*(?:微信|WeChat)[^<]*<\/text>/i,
    "visible phone authorization copy must not resemble an official WeChat login element");
  assert.match(wxml, /class="password-reset-row"><text class="password-reset-link" role="button" bindtap="openPasswordReset">修改密码<\/text><\/view>/);
  assert.match(wxml, /class="eye-icon \{\{passwordVisible \? 'visible' : ''\}\}"/);
  assert.doesNotMatch(wxml, /\{\{passwordVisible \? '隐藏' : '显示'\}\}/,
    "password visibility must use the eye icon instead of awkward text");
  assert.match(wxml, /id="login-phone"/);
  assert.match(wxml, /id="login-password"/);
  assert.match(wxml, /aria-label="\{\{passwordVisible \? '隐藏密码' : '显示密码'\}\}"/);
  assert.doesNotMatch(wxml, /安全工作台|统一入口|登录说明|温馨提示/,
    "login page should not reintroduce explanatory filler");
  assert.match(wxss, /\.login-page\s*\{[^}]*align-items:\s*flex-start[^}]*overflow-y:\s*auto[^}]*background:\s*#f3ede2/s);
  assert.match(wxss, /\.login-card\s*\{[^}]*background:\s*rgba\(255, 250, 243, \.96\)[^}]*border-radius:\s*32rpx/s,
    "the login form must keep the warm palette with restrained corners");
  assert.match(wxss, /\.login-brand text\s*\{[^}]*color:\s*#87662f[^}]*letter-spacing:\s*12rpx/s);
  assert.match(wxss, /\.login-mark\s*\{[^}]*border-radius:\s*18rpx;/s,
    "the emblem must use a soft rectangle instead of a circular crop that removes its corners");
  for (const color of ["#f3ede2", "#87662f", "#675b4b", "#302a22", "#a98243"]) {
    assert.match(wxss, new RegExp(color, "i"), `login palette is missing ${color}`);
  }
  assert.match(wxss, /\.phone-quick-login\s*\{[^}]*display:\s*flex[^}]*align-items:\s*center[^}]*justify-content:\s*center/s,
    "the phone quick login wording must be centered in both axes");
  assert.match(wxss, /\.phone-quick-login\s*\{[^}]*width:\s*100%\s*!important[^}]*min-width:\s*0[^}]*height:\s*96rpx[^}]*border-radius:\s*18rpx/s,
    "both login methods must align to the same full-width form geometry");
  assert.doesNotMatch(wxml, /alternate-line/, "phone quick login must not be squeezed between decorative divider lines");
  assert.match(wxml, /<view class="password-toggle" role="button"[^>]*bindtap="togglePassword">/,
    "the eye icon control must avoid the native button minimum width");
  assert.match(wxss, /\.password-toggle\s*\{[^}]*display:\s*flex[^}]*align-items:\s*center[^}]*justify-content:\s*center[^}]*width:\s*96rpx[^}]*height:\s*96rpx/s,
    "the eye icon must stay vertically centered at the right edge");
  assert.match(wxss, /\.password-reset-row\s*\{[^}]*justify-content:\s*flex-end/s,
    "the password reset entry belongs below the password field at the right edge");
  assert.doesNotMatch(wxss, /#16845b/i, "login must not reintroduce a saturated green button");
  assert.match(context, /暖象牙白、浅香槟金竖屏品牌图/);
  assert.match(context, /清晰可辨的标志轮廓/);
  assert.match(context, /整体颜色不能压得过深/);
});

test("mini-program keeps the company brand in native navigation without duplicating the HQ content title", () => {
  const json = JSON.parse(read("miniprogram-app", "miniprogram", "pages", "home", "index.json"));
  const wxml = read("miniprogram-app", "miniprogram", "pages", "home", "index.wxml");
  const context = read("PROJECT_CONTEXT.md");

  assert.equal(json.navigationBarTitleText, "露思卓儿", "the native mini-program title keeps the brand visible above every role home");
  assert.match(wxml, /class="workspace-topbar"/);
  assert.match(wxml, /<view wx:if="\{\{reportReader\}\}"><text class="topbar-role hq-page-title">\{\{roleTitle\}\}<\/text><\/view>/,
    "HQ content must match the web page title without a duplicate brand heading");
  assert.match(wxml, /<view wx:else><text class="topbar-eyebrow">[\s\S]*class="topbar-title">露思卓儿<\/text>/,
    "teacher/store content keeps the brand structure while their web parity is retained");
  assert.match(wxml, /class="topbar-role">\{\{roleTitle\}\}<\/text>/,
    "the role-specific home title must remain a subtitle of the brand");
  assert.match(context, /小程序登录页不显示人物照/);
  assert.match(context, /微信原生导航栏统一显示文字品牌名“露思卓儿”/);
  assert.match(context, /小程序不得再叠加一遍品牌大标题/);
});

test("all three mini-program homes preserve business content in the refreshed brand layout", () => {
  const js = read("miniprogram-app", "miniprogram", "pages", "home", "index.js");
  const wxml = read("miniprogram-app", "miniprogram", "pages", "home", "index.wxml");
  const wxss = read("miniprogram-app", "miniprogram", "pages", "home", "index.wxss");
  const storeDetailWxml = read("miniprogram-app", "miniprogram", "pages", "store-detail", "index.wxml");
  const context = read("PROJECT_CONTEXT.md");

  for (const action of ["getTeacherWorkspace", "getTeacherBusinessCustomers", "getStoreDashboard",
    "getStoreBusinessAnalytics", "queryStoreBusinessRecords", "getHqDashboard"]) {
    assert.match(js, new RegExp(action), `home must load ${action}`);
  }
  for (const heading of ["我的工作台", "门店全局视图", "总部数据看板", "业务汇总",
    "本人业务明细", "本门店业务明细", "活跃用户", "封存用户", "完整排名"]) {
    assert.match(`${js}\n${wxml}`, new RegExp(heading), `missing mobile-web heading ${heading}`);
  }
  assert.match(wxml, /class="workspace-rail"[^>]*scroll-x/);
  assert.match(wxss, /\.role-teacher \.rail-current, \.role-teacher \.rail-link\s*\{[^}]*width:\s*92px;[^}]*flex:\s*0 0 92px;/s,
    "teacher iPad navigation items must stay equally compact instead of stretching the highlighted overview tab");
  assert.match(wxss, /\.role-teacher \.rail-logout\s*\{[^}]*width:\s*72px;[^}]*margin-left:\s*auto;/s,
    "the teacher logout action must remain compact and right aligned on iPad");
  assert.match(wxml, /<project-summary id="role-project-summary"[^>]*rows="\{\{summaryRows\}\}"[^>]*totals="\{\{totals\}\}"/,
    "teacher and store homes must use the shared project-summary component");
  for (const layout of [wxml, storeDetailWxml]) {
    assert.doesNotMatch(layout,/detail-anchor-nav/);
    assert.equal((layout.match(/bindtap="selectStoreSection"/g)||[]).length,3);
    assert.match(layout,/store-page-tabs[^]*?>门店信息<[^]*?>业务汇总<[^]*?>客户名单</);
  }
  assert.match(read("miniprogram-app", "miniprogram", "components", "hq-business-dashboard", "index.wxml"), /<project-summary[^>]*rows="\{\{summaryRows\}\}"/,
    "HQ summary delegates geometry to the measured native component");
  const summaryComponent = read("miniprogram-app", "miniprogram", "components", "project-summary", "index.js");
  assert.match(summaryComponent, /boundingClientRect/,
    "wrapped summary rows must use measured height rather than an obsolete fixed row estimate");
  assert.match(wxml, /session\.role === 'teacher'/);
  assert.match(wxml, /session\.role === 'store'/);
  assert.match(wxml, /reportReader/);
  assert.match(wxss, /\.record-tabs\s*\{[^}]*grid-template-columns:\s*repeat\(4,/s);
  assert.match(wxss, /\.hq-ranking-control-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*\.85fr\)\s+minmax\(0,\s*1\.15fr\)[^}]*align-items:\s*end/s,
    "the standard-phone HQ filter card must use a compact two-by-two grid instead of four tall rows");
  assert.match(wxss, /\.hq-ranking-control-grid \.hq-dimension-tabs,\s*\.hq-ranking-control-grid \.hq-product-filter\s*\{\s*margin-bottom:\s*0;/,
    "the two-by-two HQ controls must not carry desktop-only bottom gaps");
  assert.match(wxss, /\.hq-ranking-control-grid \.filter-picker\s*\{[^}]*color:\s*#5f4a2f;[^}]*background:\s*#f5ead8;[^}]*border-color:\s*#d8c5a3;/s,
    "the time and project pickers must share the warm champagne filter palette");
  assert.match(wxss, /\.hq-ranking-control-grid \.hq-dimension-tabs\s*\{[^}]*height:\s*64rpx;[^}]*min-height:\s*64rpx;[^}]*padding:\s*6rpx;/s,
    "the mobile segmented controls must have the exact same outer height as the pickers");
  assert.match(wxss, /\.hq-ranking-control-grid \.hq-dimension-tabs button\s*\{[^}]*height:\s*52rpx;[^}]*min-height:\s*0;/s,
    "the inner buttons must fit inside the shared 64rpx control height instead of enlarging it");
  assert.match(wxss, /\.hq-filters \.hq-filter-grid label > text,\s*\.hq-filters \.hq-control-label,\s*\.hq-filters \.filter-picker,\s*\.hq-filters \.hq-dimension-tabs button\s*\{\s*font-size:\s*24rpx;/s,
    "HQ filter labels and selected values must match the 24rpx project-summary table typography");
  assert.match(wxss, /\.hq-custom-dates\s*\{[^}]*grid-column:\s*1 \/ -1;/s,
    "a custom HQ date range must remain full width below the compact controls");
  assert.match(wxml, /class="hq-control-field hq-product-filter"[\s\S]*class="hq-control-heading"[\s\S]*项目范围/);
  assert.doesNotMatch(wxml, /bindtap="resetHqRange"|恢复默认/,
    "HQ filters no longer expose a redundant reset action");
  assert.doesNotMatch(wxss, /\.hq-inline-reset/);
  assert.doesNotMatch(wxml, /class="hq-filter-actions"/);
  assert.doesNotMatch(wxml, /class="metric-grid"|hq-analysis-card|分类统计|前 10 名/,
    "the compact HQ home must not restore the redundant six metrics or duplicate Top 10 card");
  assert.match(wxss, /\.range-presets\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)[^}]*overflow:\s*hidden[^}]*background:\s*#eee3d2/s);
  assert.match(wxss, /\.range-button\s*\{[^}]*width:\s*100%\s*!important[^}]*max-width:\s*100%[^}]*align-items:\s*center[^}]*justify-content:\s*center/s);
  assert.match(wxss, /\.range-button\.active\s*\{[^}]*background:\s*#fffaf3[^}]*border-color:\s*#d9bd8c/s);
  assert.doesNotMatch(wxss, /\.range-presets\s*\{[^}]*background:\s*#edf2f8/s);
  assert.match(wxss, /\.summary-table, \.record-table, \.customer-table\s*\{[^}]*width:\s*auto;[^}]*min-width:\s*100%;[^}]*display:\s*inline-table;[^}]*table-layout:\s*auto;/s,
    "home tables must derive each column from the longest visible header or value");
  assert.match(wxss, /\.store-page-tabs\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s);
  assert.doesNotMatch(wxss, /\.anchor-inner|\.detail-anchor-nav/);
  assert.match(wxss, /\.summary-scroll\s*\{[^}]*box-sizing:\s*border-box/s);
  assert.match(js, /function businessRecordsView\(items, type\)[\s\S]*businessViewportHeight:\s*64 \+ \(visibleRows \? visibleRows \* 72 : 104\)[\s\S]*businessScrollable:\s*businessRecords\.length > 10/,
    "business detail must grow for one to ten full rows without vertical table scrolling");
  assert.match(wxml, /class="table-scroll record-scroll"[^>]*scroll-x[^>]*show-scrollbar="\{\{false\}\}"[^>]*style="height: \{\{\(businessType === 'RECHARGE' \|\| businessType === 'REFUND'\) \? 'auto' : businessViewportHeight \+ 'rpx'\}\}"/,
    "only single-line business types may use the row-count height");
  assert.doesNotMatch(wxml, /record-scroll-hint|可在表格内上下滑动/,
    "ten-row pages must not retain the retired vertical scrolling hint");
  assert.match(wxss, /\.record-scroll\s*\{[^}]*box-sizing:\s*border-box;[^}]*overflow:\s*auto;/s,
    "business detail scrolling must stay clipped inside its rounded table card");
  assert.match(wxss, /\.summary-table \.table-row, \.record-table \.table-row, \.customer-table \.table-row\s*\{[^}]*display:\s*table-row;/s);
  assert.match(wxss, /\.summary-table \.table-row > view, \.record-table \.table-row > view, \.customer-table \.table-row > view\s*\{[^}]*display:\s*table-cell;[^}]*padding:\s*10rpx 18rpx;[^}]*font-size:\s*24rpx;[^}]*white-space:\s*nowrap;/s,
    "every home table cell must share one readable font and equal horizontal spacing");
  assert.match(wxss, /\.detail-info-item text\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s,
    "profile facts must not split identifiers and phone numbers across lines");
  assert.match(wxss, /\.hq-ranking-list\s*\{[^}]*width:\s*auto;[^}]*min-width:\s*100%;[^}]*display:\s*inline-table;[^}]*table-layout:\s*auto;/s,
    "the mobile HQ ranking must use the same content-sized table contract");
  assert.match(wxss, /\.hq-ranking-row\s*\{[^}]*display:\s*table-row;/s);
  assert.match(wxss, /\.hq-ranking-row > text\s*\{[^}]*display:\s*table-cell;[^}]*white-space:\s*nowrap;/s,
    "rank, name, and all four metrics must stay readable and horizontally scroll together");
  assert.match(wxss, /\.hq-ranking-table-head\s*\{[^}]*font-size:\s*24rpx;/s,
    "the complete-ranking header must match the project-summary header size");
  assert.match(wxss, /\.hq-ranking-card > text\s*\{[^}]*font-size:\s*24rpx;/s,
    "complete-ranking values must match the project-summary data size");
  assert.match(wxss, /\.hq-ranking-name\s*\{[^}]*font-size:\s*24rpx\s*!important;[^}]*font-weight:\s*500;[^}]*line-height:\s*1\.35;/s,
    "store and teacher names must use the same explicit typography as project-summary values");
  const projectSummaryWxml = read("miniprogram-app", "miniprogram", "components", "project-summary", "index.wxml");
  const projectSummaryWxss = read("miniprogram-app", "miniprogram", "components", "project-summary", "index.wxss");
  assert.match(projectSummaryWxml, /<view>项目<\/view>/,
    "the shared summary component must use the service-project label");
  assert.match(projectSummaryWxss, /\.summary-row > \.summary-name\s*\{[^}]*text-align:\s*center;/s);
  assert.match(projectSummaryWxss, /\.summary-name text\s*\{[^}]*margin:\s*0 auto;[^}]*text-align:\s*center;/s,
    "project names must use the same visual center line as the shared 项目 header");
  assert.match(wxss, /\.table-pagination > text\s*\{[^}]*text-align:\s*center;[^}]*white-space:\s*nowrap;/s,
    "previous, page summary, and next must stay on one centered row");
  assert.match(storeDetailWxml, /data-code="\{\{item\.customerCode\}\}" bindtap="openCustomer">\{\{item\.customerName\}\}<\/view>/);
  assert.doesNotMatch(storeDetailWxml, /\{\{item\.customerName\}\}\s*·\s*\{\{item\.customerCode\}\}/);
  assert.match(context, /旧的“只改登录与首页”和“与网页版手机端逐项像素一致”约定已经退役，模块顺序、表单顺序与业务语义仍保持/);
  assert.match(context, /微信原生状态栏、右上角胶囊、导航栏与浏览器自身地址栏属于平台边界/);
});

test("mobile management controls stay centered without breaking data into characters", () => {
  const customers = read("miniprogram-app", "miniprogram", "pages", "customers", "index.wxss");
  const reviews = read("miniprogram-app", "miniprogram", "pages", "reviews", "index.wxss");
  const teacher = read("miniprogram-app", "miniprogram", "pages", "teacher-detail", "index.wxss");

  assert.match(customers, /\.pager text\s*\{[^}]*text-align:\s*center;[^}]*white-space:\s*nowrap;/s);
  for (const selector of ["review-type-tabs button", "mode-tabs button", "review-action button"]) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(reviews, new RegExp(`\\.${escaped}\\s*\\{[^}]*display:\\s*(?:inline-)?flex;[^}]*align-items:\\s*center;[^}]*justify-content:\\s*center;[^}]*white-space:\\s*nowrap;`, "s"),
      `${selector} must center its label in both axes`);
  }
  assert.match(teacher, /\.quota-grid\s*\{[^}]*display:\s*table;[^}]*table-layout:\s*auto;/s,
    "configured projects must use one compact shared-header table instead of oversized cards");
  assert.match(teacher, /\.quota-card\s*\{[^}]*height:\s*52px;[^}]*font-size:\s*24rpx;/s);
  assert.match(teacher, /\.history-row text\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s);
  assert.match(teacher, /\.history-row > view:first-child text:nth-child\(3\)\s*\{[^}]*overflow-wrap:\s*anywhere;[^}]*white-space:\s*normal;/s,
    "only a free-form history note may wrap; dates, counts, names, and codes stay intact");
  assert.match(teacher, /\.teacher-profile-hero, \.security-panel, \.experience-panel\s*\{[^}]*border-color:\s*#e1cfaf;[^}]*background:\s*#fffaf3/s,
    "HQ teacher profile, account, and quota panels must use the same card palette as other pages");
  assert.match(teacher, /\.monthly-overview-scroll\s*\{[^}]*max-width:\s*100%;[^}]*border:\s*1px solid #dfcfb4;/s);
  assert.match(teacher, /\.monthly-overview-grid\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*650rpx;/s,
    "monthly summary columns must stay complete inside their own scroll view");
  assert.match(teacher, /\.monthly-overview-header, \.monthly-overview-card\s*\{[^}]*display:\s*table-row;/s,
    "one shared header and every project row must use the table's intrinsic column tracks");
  assert.match(teacher, /\.monthly-overview-card\s*\{[^}]*height:\s*56px;/s,
    "monthly project rows use the compact height chosen for phone and tablet");
  assert.match(teacher, /\.monthly-project-head\s*\{[^}]*background:\s*#f9efdf/s);
  assert.doesNotMatch(teacher, /\.monthly-(?:project-head|metric)[^{]*\{[^}]*text-overflow:\s*ellipsis/s,
    "monthly counts and project names must never become ellipses");
  assert.doesNotMatch(teacher, /#f4dfba|#eef3e9|#f2ebf0|#f8ead7/,
    "teacher detail must not mix several unrelated card background colors");
  assert.doesNotMatch(teacher, /\.monthly-overview-card\s*\{[^}]*background:\s*#fff;/s);
  assert.doesNotMatch(teacher, /\.summary-item\s*\{[^}]*background:\s*#fff;/s);
  assert.doesNotMatch(teacher, /\.quota-card\s*\{[^}]*background:\s*#fff;/s);
  const teacherWxml = read("miniprogram-app", "miniprogram", "pages", "teacher-detail", "index.wxml");
  const teacherJs = read("miniprogram-app", "miniprogram", "pages", "teacher-detail", "index.js");
  assert.doesNotMatch(teacherWxml, /返回老师管理/,
    "HQ teacher detail omits the return caption at the user's request");
  assert.match(teacherWxml, /<button wx:if="\{\{teamScope\}\}" class="back-button"[^>]*>[\s\S]*?返回管理名单/,
    "the distinct team-management return action remains scoped to the team view");
  assert.match(teacherWxml, /wx:if="\{\{!teamScope && activeSection === 'basic'\}\}" class="web-panel teacher-face-profile-panel"/,
    "the face profile card belongs only to basic information");
  assert.doesNotMatch(teacherWxml, /class="ghost back-button"/,
    "the teacher-management return action must not appear as an isolated boxed card");
  assert.match(teacher, /\.back-button \{[^}]*background:\s*transparent;[^}]*border:\s*0;/s,
    "the teacher-management return action must remain a lightweight text control");
  assert.match(teacherWxml, /<teacher-workspace[^>]*teacher-name="\{\{profile\.name\}\}"[^>]*teacher-phone="\{\{profile\.phone\}\}"/,
    "the teacher home identifies the teacher by name and unique phone after the basic profile card is retired");
  assert.doesNotMatch(teacherWxml, /class="web-panel profile-hero teacher-profile-hero team-role-hero"/);
  const accountActions = teacherWxml.match(/class="teacher-edit-actions"[^>]*>([\s\S]*?)<\/view>/)[1];
  assert.deepEqual([...accountActions.matchAll(/<button\b[^>]*bindtap="([^"]+)"/g)].map(match => match[1]),
    ["toggleStatus", "toggleTeamLeader", "editProfile"]);
  assert.doesNotMatch(accountActions, /<input|<text/);
  assert.match(teacher, /\.teacher-edit-actions \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(teacher, /\.teacher-edit-actions button \{[^}]*min-width: 0;[^}]*align-items: center;[^}]*justify-content: center;[^}]*white-space: nowrap;/);
  assert.doesNotMatch(teacherWxml, /profile\.code|老师编号|老师短编号/);
  assert.doesNotMatch(teacherWxml, /class="web-panel teacher-record-panel"|<text class="panel-title">老师档案<\/text>/,
    "the redundant standalone teacher profile panel must be removed");
  assert.doesNotMatch(`${teacherWxml}\n${teacherJs}`, /密码状态|passwordStatus/,
    "HQ teacher profile must not repeat a derived password status above the password-management form");
  assert.match(teacherWxml, /class="quota-table-head"><text>项目<\/text><text>当前可用<\/text><text>每月基础<\/text><text>本月体验<\/text><text>操作<\/text>/);
  assert.doesNotMatch(teacherWxml, /class="quota-(?:table-head|card)"[^>]*>[\s\S]{0,500}productCode|class="monthly-project-head"[^>]*>[\s\S]{0,100}productCode/,
    "teacher project configuration keeps internal project codes out of all compact tables");
  assert.match(teacherWxml, /class="monthly-overview-grid"[\s\S]*monthlyRechargeCount[\s\S]*monthlyExperienceCount[\s\S]*availableCount/,
    "the former aggregate overview must become one monthly summary card per configured project");
  assert.match(teacherWxml, /<text class="subsection-title">单独充值体验次数<\/text>/,
    "removing summary facts must not remove the actual top-up workflow");
  assert.match(teacherWxml, /class="history-list"[^>]*scroll-y[^>]*>[\s\S]*wx:for="\{\{history\}\}"/,
    "quota ledger stays inside its own vertical scrolling region");
  assert.match(teacher, /\.history-list\s*\{[^}]*max-height:\s*680rpx;[^}]*box-sizing:\s*border-box;[^}]*overflow-y:\s*auto;/s);
  assert.doesNotMatch(teacherWxml, /查看全部|收起记录|bindtap="toggleHistory"/);
  assert.doesNotMatch(teacherJs, /historyExpanded|visibleHistory|toggleHistory/,
    "the page must not expand the entire quota ledger into the document");
});

test("home dashboard mapper preserves web metric and profile column semantics", () => {
  const js = read("miniprogram-app", "miniprogram", "pages", "home", "index.js");
  const wxss = read("miniprogram-app", "miniprogram", "pages", "home", "index.wxss");
  const storeDetailWxml = read("miniprogram-app", "miniprogram", "pages", "store-detail", "index.wxml");
  const rows = dashboard.hqRows([{ entityId: "1", entityName: "中心店", entityCode: "S001",
    recharge: 12, verification: 9, experience: 3, refund: 2 }], "store");
  assert.deepEqual(rows[0].bars.map((bar) => bar.metric), ["recharge", "verification", "experience", "refund"]);
  assert.equal(rows[0].businessTotal, 26);
  assert.equal(rows[0].name, "中心店");
  assert.equal(rows[0].entityCode, "S001");
  const teacherRows = dashboard.hqRows([{ entityId: "2", entityName: "苗苗", entityCode: "TCHF420",
    recharge: 1, verification: 2, experience: 3, refund: 4 }], "teacher");
  assert.equal(teacherRows[0].name, "苗苗", "teacher ranking keeps the code internally but displays only the teacher name");
  assert.equal(teacherRows[0].entityCode, "TCHF420");
  const storeFacts = dashboard.storeFacts({
    auth_uid: "uid-demo", store_code: "S001", store_name: "中心店", province: "江西省",
    city: "南昌市", district: "红谷滩区", address_detail: "测试路", store_status: "ACTIVE",
    contact_name: "联系人", contact_phone: "13900000000"
  });
  assert.deepEqual(storeFacts.map((fact) => fact.label), ["地区", "详细地址", "联系人", "联系电话"]);
  assert.deepEqual(storeFacts.map((fact) => Boolean(fact.wide)), [true, true, false, false],
    "region and detailed address must use safe full-width cards while contact facts remain compact");
  assert.match(js, /rangePreset:\s*"TODAY", rangeOptions:\s*readyRangeOptions\("TODAY"\)/,
    "teacher and store role homes must default to today");
  assert.match(storeDetailWxml, /<text class="profile-type">门店<\/text>[\s\S]*\{\{storeHero\.name\}\}/);
  assert.doesNotMatch(storeDetailWxml, /业务编号|storeHero\.code/,
    "the store hero displays the name and status without internal identifiers");
  assert.match(storeDetailWxml, /class="panel-title">联系与地址<\/text>[\s\S]*class="detail-info-grid store-profile-facts"/,
    "the store profile must not repeat identity facts already present in the hero");
  assert.match(wxss, /\.store-profile-facts\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)[^}]*background:\s*transparent/s,
    "the four store contact facts use the shared compact warm layout");
  assert.match(wxss, /\.store-profile-facts \.store-address-fact\s*\{[^}]*grid-column:\s*1\s*\/\s*-1[^}]*\}/s,
    "store addresses must span the full contact grid instead of being truncated in a half-width card");
  assert.match(wxss, /\.store-profile-facts \.store-address-fact text:last-child\s*\{[^}]*white-space:\s*normal[^}]*word-break:\s*break-all/s,
    "long store addresses must remain completely readable");
  assert.match(storeDetailWxml, /class="detail-info-item \{\{item\.wide \? 'store-address-fact' : ''\}\}"/,
    "store detail must apply the safe address layout marker from the shared mapper");
  assert.equal(dashboard.storeCustomerGroups({ store_name: "中心店", customers: [{ customer_code: "C001" }], customer_total: 1 }).active.rows[0].storeName, "中心店");
  assert.equal(dashboard.records([{ submitted_at: "2026-08-27 12:34:56+00" }])[0].submittedAt, "2026-08-27 20:34",
    "business detail accepts PostgreSQL snake-case timestamps and renders Shanghai wall time");
  assert.equal(dashboard.records([{ application_time: { $date: "2026-08-27T12:34:56.000Z" } }])[0].submittedAt, "2026-08-27 20:34",
    "business detail accepts wrapped CloudBase timestamps from alternate query paths");
});

test("customer data views use deliberate horizontal tables on narrow screens", () => {
  for (const page of ["customers", "customer-detail"]) {
    const wxml = read("miniprogram-app", "miniprogram", "pages", page, "index.wxml");
    const wxss = read("miniprogram-app", "miniprogram", "pages", page, "index.wxss");
    assert.match(wxml, /<scroll-view\b[^>]*\bscroll-x\b/,
      `${page} must expose horizontal scrolling instead of crushing table columns`);
    assert.match(wxss, /(?:min-)?width:\s*\d+rpx/,
      `${page} must retain an explicit table width for predictable mobile columns`);
  }
});

test("cross-client context records visual parity without coupling source trees", () => {
  const context = read("PROJECT_CONTEXT.md");
  const isolation = read("tests", "client-isolation-contract.test.js");

  assert.match(context, /小程序.*网页版.*手机端|网页版.*手机端.*小程序/);
  assert.match(context, /小程序继续使用原生 WXML／WXSS／小程序会话和微信能力/);
  assert.match(isolation, /miniprogram-app/);
  assert.match(isolation, /native-app/);
});
