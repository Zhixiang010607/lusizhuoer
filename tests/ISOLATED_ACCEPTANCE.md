# 全局验收入口

普通全仓测试之外，独立 SQL 夹具也必须在全局验收中运行。只通过
`*.test.js` 不能代表实际 SQL、触发器组合及数据库并发已经验收。

```sh
node --test tests/*.test.js
node scripts/run-isolated-sql-acceptance.cjs /absolute/path/to/@electric-sql/pglite .codex-private/acceptance/sql
```

第二条命令只使用本地 PGlite，固定运行 11 份合成夹具，不接受生产数据库
地址或云环境。逐份保留日志和 `summary.json`，任何一份失败均返回非零退出码。
PGlite 运行依赖由本地测试环境提供，不打入小程序或云函数。

| 检查组 | 覆盖内容 |
| --- | --- |
| 门店及子账号资料 | 改号、跨角色占号、BLOCKED 身份占号、超时恢复、归属保持、封存和激活 |
| 客户照片及体验 | 照片可选、后补替换、原子保存、免人脸体验仍须设备工作回执 |
| 门店产品查询 | 购买与赠品、条件筛选、汇总和导出、跨店精确工单拒绝 |
| 业务统计 | 充值、退款、正常、补录、体验分开计次；各端统计与原始业务一致 |
| 提交恢复 | 原提交人、门店、工单种类、授权和审计精确匹配，不重复写入 |
| 日报、小组及打卡 | 查询/导出范围、跨组访问拒绝、封存权限、不可变考勤记录 |

真实多连接并发另运行 `critical-concurrency-postgres.check.cjs`。它只连接
`127.0.0.1:55486`，使用 `audit` / `local-audit-only` 和全新空白数据库
`phone_audit`、`verification_audit`；运行前必须准备独立、可丢弃的本地
PostgreSQL 集群，不能复用生产或已有业务数据库。角色也必须为全新环境。

```sh
PG_MODULE=/absolute/path/to/pg node tests/critical-concurrency-postgres.check.cjs
```

该检查先复现已退役 107 的锁顺序死锁，随后安装 108 并验证修复；预期复现的
旧版本失败不是当前线上故障。最终要求 108 同客户并发全部成功、余额正确、
相同授权只落一单。合成并发不等于生产云函数吞吐量或真实手机登录压测。

页面验收必须同时检查角色矩阵、全部路由和事件绑定，以及真实微信模拟器。
源码未变化的多尺寸证据可引用已验证基线，但必须注明复用范围，不能声称本轮
重跑了全部尺寸。相机、活体、人脸比对、BLE 和厂家固件仍须现场真机验收。

当前完整执行结果见 [全局验收记录](../docs/reviews/2026-12-12-global-acceptance.md)。
