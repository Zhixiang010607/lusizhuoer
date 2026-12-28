"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const mini = path.resolve(__dirname, "../miniprogram-app/miniprogram");
const tables = [
  "pages/customer-detail/index", "pages/records/index", "pages/reviews/index",
  "components/hq-business-dashboard/index", "pages/home/index",
  "pages/store-detail/index", "pages/teacher-detail/teacher-workspace"
];

// Evaluate the actual scroll-view bindings without loading the shared WXSS.
// An order count cannot predict the number of lines in a recharge or refund.
for (const name of tables) {
  test(`${name} lets multi-project orders grow without relying on a CSS override`, () => {
    const source = fs.readFileSync(path.join(mini, name + ".wxml"), "utf8");
    const cell = source.indexOf("item.rechargeLabel");
    assert.ok(cell > 0);
    const start = source.lastIndexOf("<scroll-view", cell);
    const tag = source.slice(start, cell).match(/^<scroll-view(?:[^">]|"[^"]*")*>/)[0];
    assert.match(tag, /\bscroll-x\b/);
    assert.doesNotMatch(tag, /\bscroll-y\b/);
    if (name === "pages/customer-detail/index") {
      // Auto height must not make a table appear for an empty history.
      assert.ok(tag.includes('wx:if="{{visibleHistory.length}}"'));
    }
    for (const n of [1, 2, 10]) {
      for (const type of ["RECHARGE", "REFUND", "VERIFICATION", "EXPERIENCE"]) {
        const multi = type === "RECHARGE" || type === "REFUND";
        const rows = { length: n };
        const data = {
          businessType: type, historyType: type,
          // Query and review use the same record type for refunds and recharges.
          recordType: multi ? "RECHARGE" : "VERIFICATION",
          rows, records: rows, visibleHistory: rows, businessRecords: rows,
          visibleRows: n, businessVisibleRows: n, businessTabletVisibleRows: n,
          businessViewportHeight: 64 + 72 * n, viewportHeight: 64 + 72 * n,
          tableHeight: 345
        };
        const attr = key => {
          const value = tag.match(new RegExp(' ' + key + '="([^"]*)"'))?.[1] || "";
          return value.replace(/\{\{([^}]+)\}\}/g, (_, expr) => vm.runInNewContext(expr, data));
        };
        const style = attr("style").replace(/\s/g, "");
        if (name.startsWith("components/")) {
          assert.equal(style, multi ? "height:auto;--tablet-height:auto"
            : `height:${data.businessViewportHeight}rpx;--tablet-height:${48 + n * 52}px`);
        } else {
          const expected = multi ? "auto" : String(n);
          assert.equal(attr("data-visible-rows"), expected);
          if (attr("class").includes("visible-rows-")) {
            assert.ok(attr("class").split(" ").includes("visible-rows-" + expected));
            const single = name.includes("teacher-workspace") ? "345px" : data.viewportHeight + "rpx";
            assert.equal(style, "height:" + (multi ? "auto" : single));
          } else {
            assert.equal(style, "");
          }
        }
      }
    }
  });
}
