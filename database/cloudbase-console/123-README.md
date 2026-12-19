# 123 培训资料私有封面

1. 在目标环境先只读执行 [123-preview.sql](123-preview.sql)，核对环境及资料数量。三个布尔值应为真，私有桶为 2，首次封面列为 0。遇到已存在的列先核对结构。
2. 通过 scripts/cloudbase-pg-change.js 做完整备份并核对全部 public 表计数、序列和回执。任何差异立即停止。通过同一备份门禁执行 [123-01-training-covers.sql](123-01-training-covers.sql)。
3. 独立只读执行 [123-readonly-verify.sql](123-readonly-verify.sql)。布尔项全真，原资料数量不因迁移而变化。保留备份和私有回执。
4. 先部署 staffAccount v122 完整包并验收，再更新 training-picker 和小程序。未变更的旧版客户端仍可用。回退应用时保留两个可空列，避免丢失已生成的预览。
