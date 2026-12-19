# 121 多项目充值与按单提醒

1. 只读执行 [121-preview.sql](121-preview.sql)，核实目标库、零个新增列、五个前置触发器、无重名函数及 RI 编号，工单编号字段至少 25 位。留存私有汇总。
2. 仅用 `scripts/cloudbase-pg-change.js` 指定已核对的环境和 [121-01-recharge-order-items.sql](121-01-recharge-order-items.sql)，在一致快照覆盖全部 public 表及序列且行数核对通过后执行一次。无法验证时停止。禁止重跑 096 或在控制台绕过备份。
3. 独立只读执行 [121-readonly-verify.sql](121-readonly-verify.sql)，确认四列、七个触发器、服务角色权限及原工单、赠品、余额和短信状态。保留备份与私有回执。
4. 依次部署 staffAccount v119、distributorPortal v6、faceRecognition v165。逐个核验线上版本、配置与回下载内容。用户后续要求立即暂停全部审核短信，替代原切换方案。已移除 staffAccount 的 send-hq-review-sms，在独立新备份后执行 [097-02](097-02-disable-hq-review-sms.sql)。暂停状态下 reviewEventReady 和 reviewSmsDeliveryReady 都应为 false。禁止为测试而重新开启。复查老师月度额度及照片清理任务。最后上传小程序 0.3.110 开发版。
5. 旧单与退费仍按原规则处理。多项目仅主单可见和可审，RI 明细沿用各项目余额计算。短信总开关已暂停。将来如获授权恢复，仅在提交后按新单逐一处理，发送结果不明不得自动重发。若切换失败，保留既有数据和兼容读取，检查私有队列和运行版本，勿删除记账列或重复提交工单。
