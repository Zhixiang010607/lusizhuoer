"use strict";

const assert = require("node:assert/strict");
const fs = require("./helpers/presentation-source");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, "miniprogram-app", "miniprogram", "pages", "home", file), "utf8");

test("teacher profile uses one warm two-column row without login identity or changing the store grid", () => {
  const wxml = read("index.wxml");
  const wxss = read("index.wxss");
  const dashboard = fs.readFileSync(path.join(root, "miniprogram-app", "miniprogram", "services", "home-dashboard.js"), "utf8");

  assert.match(wxml, /session\.role === 'teacher'[\s\S]*class="web-panel detail-section teacher-profile-panel"[\s\S]*class="detail-info-grid teacher-profile-row"/);
  assert.match(wxml, /session\.role === 'store'[\s\S]*class="detail-info-grid store-profile-facts">/);
  assert.match(wxss, /\.teacher-profile-panel\s*\{[^}]*border-color:\s*#e1cfaf;[^}]*background:\s*#fffaf3;/s);
  assert.match(wxss, /\.teacher-profile-row\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)[^}]*#dfcfb4/s);
  assert.match(wxss, /\.teacher-profile-row \.detail-info-item\s*\{[^}]*align-items:\s*center[^}]*justify-content:\s*center[^}]*text-align:\s*center[^}]*background:\s*#fff8ec;/s);
  assert.match(wxss, /\.detail-info-item text\s*\{[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/s);
  assert.match(dashboard, /老师姓名[\s\S]{0,180}联系电话/);
  assert.doesNotMatch(dashboard, /老师短编号/);
  assert.doesNotMatch(dashboard, /登录身份|老师本人/);
  assert.doesNotMatch(wxml, /身份由当前登录账号|>老师本人<\/text>/);
});

test("each teacher quota is one compact horizontal row with protected single-line cells", () => {
  const wxml = read("index.wxml");
  const wxss = read("index.wxss");

  assert.match(wxml, /class="quota-identity">\{\{item\.productName\}\}<\/text>/);
  assert.doesNotMatch(wxml, /item\.productCode/);
  for (const label of ["可用", "每月基础", "本月已用"]) assert.match(wxml, new RegExp(`>${label}<\\/text>`));
  assert.match(wxss, /\.teacher-quota-card\s*\{[^}]*min-height:\s*96rpx[^}]*display:\s*grid[^}]*grid-template-columns:\s*minmax\(0, 1\.75fr\) repeat\(3, minmax\(92rpx, \.72fr\)\)/s);
  assert.match(wxss, /\.quota-identity\s*\{[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/s);
  assert.match(wxss, /\.quota-identity\s*\{[^}]*align-items:\s*center;[^}]*justify-content:\s*center;[^}]*text-align:\s*center;/s,
    "project names must be centered in their own quota cell on phone and tablet, including expanded rows");
  assert.match(wxss, /\.quota-metric text\s*\{[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/s);
  assert.doesNotMatch(wxml, /quota-name|quota-code|quota-facts/);
});

test("teacher home popover delegates store selection to business pages", () => {
  const js = read("index.js");
  const wxml = read("index.wxml");

  assert.doesNotMatch(wxml, /popover-store|bindchange="selectStore"|storeLabels|loadingStores|selectedStore/);
  assert.doesNotMatch(js, /getTeacherBusinessContext|setSelectedStore|loadingStores|businessContextReady|selectedStore|storeLabels|selectStore\s*\(/);
  assert.match(js, /ensureBusinessStore\(\)\s*\{\s*if \(this\.data\.session\.role === "teacher"\) return true;/s);
  assert.match(js, /openCustomerCreate\(\)\s*\{\s*this\.closeMenus\(\);\s*if \(this\.ensureBusinessStore\(\)\) wx\.navigateTo\(\{ url: "\/pages\/customer-create\/index" \}\);\s*\}/s);
  assert.match(js, /openRecharge\(event\)\s*\{\s*this\.closeMenus\(\);\s*if \(this\.ensureBusinessStore\(\)\) wx\.navigateTo/s);
  assert.match(js, /openVerification\(event\)\s*\{\s*this\.closeMenus\(\);\s*if \(this\.ensureBusinessStore\(\)\) wx\.navigateTo/s);
  assert.match(js, /const store = getSelectedStore\(this\.data\.session\);[\s\S]*当前登录门店读取失败/,
    "store role must retain its fixed-session-store fail-closed guard");
});

test("teacher and store business tables hide internal project codes and use standard typography", () => {
  const wxml = read("index.wxml");
  const wxss = read("index.wxss");
  const summaryWxml = fs.readFileSync(path.join(root, "miniprogram-app", "miniprogram", "components", "project-summary", "index.wxml"), "utf8");

  assert.match(wxml, /<project-summary id="role-project-summary"[^>]*rows="\{\{summaryRows\}\}"/);
  assert.doesNotMatch(summaryWxml, /productCode/);
  assert.match(wxml, /<view>\{\{item\.productName\}\}<\/view><view>\{\{item\.unitCount\}\} 次<\/view>/,
    "teacher business detail must continue to display the project name without an internal project code");
  assert.match(wxss, /\.summary-table \.table-row > view, \.record-table \.table-row > view, \.customer-table \.table-row > view\s*\{[^}]*font-size:\s*24rpx;/s);
});

test("teacher phone profile reserves space for the title and two equally sized actions", () => {
  const wxml = read("index.wxml");
  const wxss = read("index.wxss");
  const header = wxml.split("teacher-profile-panel")[1].split("teacher-profile-row")[0];
  assert.match(header, /我的基础信息[\s\S]*openTeacherFace">人脸档案[\s\S]*editSelf">修改资料/);
  assert.equal((header.match(/teacher-face-entry/g) || []).length, 2);
  assert.match(wxss, /\.teacher-profile-panel \.panel-heading\s*\{[^}]*display:\s*grid;[^}]*minmax\(0, 1fr\) repeat\(2, 26%\)/);
  assert.match(wxss, /\.teacher-profile-panel \.teacher-face-entry\s*\{[^}]*width:\s*100% !important;[^}]*min-width:\s*0;[^}]*white-space:\s*nowrap;/);
});
