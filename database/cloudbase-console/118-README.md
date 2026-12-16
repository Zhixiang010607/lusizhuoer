> 历史说明：SQL 119 已按用户新决定开放本店子账号转店，下文记录 SQL 118 当时的交付边界；现行规则见 119-README.md 和 PROJECT_CONTEXT.md。

# 总部与独立老师同品牌转店

仅扩展客户转店角色和审计角色，不修改业务订单、余额、核销函数或既有工单归属触发器。老师沿用现有客户维护范围：本人建档或可信且审核通过的业务关系。仅查询他人客户无转店权。门店子账号无转店权，全部角色仅可转入客户当前品牌商名下其他活跃门店。

执行顺序：

1. 只读预览实际环境、现有转店函数、审计约束、表计数及所有既有 public 函数指纹。
2. 用 scripts/cloudbase-pg-change.js 对完整 public 基表和序列建立一致性备份、确认计数零不匹配，再通过同一门禁执行 [118-01-customer-transfer-roles.sql](118-01-customer-transfer-roles.sql)。不能绕开备份门禁。
3. 独立执行 [118-readonly-verify.sql](118-readonly-verify.sql)，四项应全部为 true；比较迁移前后指纹，仅 transfer_customer_store_v115 改变，并新增 can_transfer_customer_v118。既有表行数据不得变化。
4. 部署 faceRecognition v161 并核验 health、配置和下载源码。其余函数版本见 docs/releases/current-cloud-versions.json。

现有 0.3.102 客户端可使用原变更门店入口，不需新页面或重新上传。保留原确认、进行中的核销阻断、幂等、原店及版本校验。余次、照片和留言保留客户 ID；历史工单不改。转店记录默认收起，点击入口后才显示。

实际生产执行状态以本轮独立发布验证记录为准，文件存在不代表已执行。
