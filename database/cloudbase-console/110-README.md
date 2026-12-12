# 110：任意两字母设备编号兼容

状态：2026-12-12 已通过新完整备份门禁执行并独立验收，56张表／1881行，计数不一致0，原public函数总指纹未变。以下为本次执行顺序记录，不要重复执行。先运行110-preview.sql，只读确认环境、旧LA/NCM约束及历史兼容行数。通过scripts/cloudbase-pg-change.js新的完整public表／序列备份和逐表计数门禁后，执行110-01-two-letter-ble-device-prefix.sql；独立运行110-readonly-verify.sql，676种前缀可用，NCM保留，原数据库函数总指纹与预检一致。失败则保留备份及回执，不绕过门禁。

只扩大verification_ble_authorizations.qr_sn检查约束；不改任何历史行、设备编号、次数、资格、授权、扣次、工单或函数。原066／069及所有既有迁移不可修改或重跑。客户端和云端仍逐项校验完整编号、同前缀广播名、项目类型、状态及nonce；本约束不替代业务鉴权。

先执行并验收110，再只部署faceRecognition v153并核验运行版本、回下载代码及原配置，最后上传小程序0.3.90。其他服务不重传。原LA/NCM继续兼容，未启用13项目的待确认数字指令。

回退优先恢复0.3.89／faceRecognition v152并保留已扩展约束、历史新前缀行和所有备份。不要为了恢复旧检查删除LS等新前缀记录，也不要直接收紧约束造成历史数据不满足。源码／云包、SQL执行及开发上传分别留证。

本地隔离验收：`node --test tests/*.test.js`；另安装`@electric-sql/pglite`后运行`node --test tests/ble-two-letter-prefix-sql.check.cjs`（可用`PGLITE_MODULE`指向已安装模块）。后者只在本地新建内存数据库，覆盖676前缀插入、旧记录与旧函数保留、非法格式／大次数拒绝及迁移重跑拒绝，不使用任何生产连接。
