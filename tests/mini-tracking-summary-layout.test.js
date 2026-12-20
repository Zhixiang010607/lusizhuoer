"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

for (const route of ["attendance-tracking", "daily-report-tracking"]) {
  test(`${route}: date stays complete and counts cannot force a phone-wide row`, () => {
    const css = fs.readFileSync(path.join(__dirname, "..", "miniprogram-app/miniprogram/pages", route, "index.wxss"), "utf8");
    const columns = route === "attendance-tracking" ? 4 : 2;
    assert.match(css, /\.result-summary \{[^}]*display: flex;[^}]*flex-wrap: wrap;/);
    assert.match(css, /\.result-summary \.section-title \{ white-space: nowrap; \}/);
    assert.ok(css.includes(".summary-counts { display: grid; grid-template-columns: repeat(" + columns + ", minmax(0, 1fr));"));
    assert.match(css, /\.status-tab, \.pager-button \{[^}]*min-width: 0/);
    assert.match(css, /@media \(min-width: 700px\)[\s\S]*\.status-tab \{[^}]*flex-wrap: wrap;/);
    assert.doesNotMatch(css, /\.result-summary[^}]*overflow:\s*hidden|overflow-x:\s*(scroll|auto)|display:\s*inline-table/);
  });
}
