# 105 客户照片补录／替换完成回执

顺序：只读检查 → 完整备份门禁执行 `105-01-customer-face-receipts.sql` → 独立执行 `105-readonly-verify.sql` → faceRecognition v151 → 小程序0.3.85。

只新增不可变完成回执表、触发器、序列及服务端最小权限，不回填或删除任何既有客户、照片、人脸、余额、核销或工单。客户表的照片和人脸列已允许NULL，无需修改其约束。

必须通过 `scripts/cloudbase-pg-change.js --env rusizhuoer-d9gbcsgym07651694 --label customer_photo_105 --sql database/cloudbase-console/105-01-customer-face-receipts.sql --apply` 完成事务一致完整快照、逐表行数核验后执行；失败不得绕过。执行状态以发布验收为准；已执行后不要重复建表。

代码回退至旧版本不删除本表或回滚业务数据。旧版本不支持无照片建档或照片更新界面，新增无照片客户正常／体验核销须先补录；此限制不通过跳过刷脸解决。

本轮最终联动还包含106项目更名和107免拍照体验。实际执行统一使用 `105-107-apply.sql` 的单一事务，只运行组合文件一次，不再分别运行105／106／107。门禁参数 `--sql database/cloudbase-console/105-107-apply.sql`；先通过105和107只读核验，再部署v151。
