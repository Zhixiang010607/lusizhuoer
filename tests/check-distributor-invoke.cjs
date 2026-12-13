"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const config = require("../miniprogram-app/miniprogram/config/env");

function checkInvocation(response) {
  assert.equal(response.meta.target.envId, config.envId, "请核对目标环境");
  assert.equal(response.data.AclTag, "CUSTOM");
  const rules = JSON.parse(response.data.Rule);
  assert.equal(rules["*"]?.invoke, false, "保留默认拒绝");
  const staffRule = rules[config.staffFunction]?.invoke;
  assert.equal(staffRule, "auth.loginType != 'ANONYMOUS' && auth != null");
  assert.equal(rules[config.distributorFunction]?.invoke, staffRule, "品牌商查询服务须允许非匿名登录调用");
}

if (require.main === module) {
  checkInvocation(JSON.parse(fs.readFileSync(process.argv[2], "utf8")));
  console.log("品牌商调用规则核对通过");
}
module.exports = checkInvocation;
