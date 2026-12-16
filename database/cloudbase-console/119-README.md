# 本店子账号同品牌转店

本规则取代 SQL 118 交付时“门店子账号不能转店”的限制。活跃子账号仅可转出实时绑定门店的活跃客户，目标仍限客户当前品牌商名下其他活跃门店。总部、既有维护权老师、品牌商及门店主账号权限保留。转店记录保留实际子账号 ID／姓名及原店、目标店和时间，默认收起，点击才显示。

顺序：只读预览目标环境及现有函数／触发器指纹 → 通过 scripts/cloudbase-pg-change.js 完整备份并校验 public 基表与序列 → 同门禁执行 [119-01-customer-transfer-subaccounts.sql](119-01-customer-transfer-subaccounts.sql) → 独立执行 [119-readonly-verify.sql](119-readonly-verify.sql) 并核对全部为 true。

迁移只替换 can_transfer_customer_v118 的门店账号范围判定，复用 store_account_bindings_v102；transfer_customer_store_v115、历史工单、余额、核销、照片及触发器均不替换。保留原确认、锁序、幂等、状态与进行中核销检查。不得修改旧 115／118 SQL。

运行中的 faceRecognition v161 已统一使用此数据库授权函数，现有小程序 0.3.102 可直接使用；本轮不改云函数或客户端源码，无须重新部署或上传。实际执行状态另见发布验证记录，不以文件存在代表执行成功。
