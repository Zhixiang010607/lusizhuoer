# 100 老师自助录脸与打卡前置

先只读核对环境与目标；通过 scripts/cloudbase-pg-change.js 完整备份并验证所有 public 基表和序列，再按顺序执行：

1. 100-01-teacher-self-face.sql：创建请求追踪字段与不可变人脸完成凭证。
2. 100-02-teacher-face-attendance-guard.sql：只为新增打卡恢复人脸档案存在前置，历史记录不更新。
3. 100-03-teacher-face-receipt-grants.sql：对已用初版100建立的审计表收紧默认继承的权限；更新后的01已包含同一收紧，重复执行03不改业务数据。

前两份文件均可完整复制进腾讯云SQL编辑器。若分开写入，每一份写入前都须新的完整备份；发布时可按顺序合并为一个门禁事务执行 canonical database/migrations/100_teacher_self_face.sql，二者业务SQL一致。不重复执行；执行状态见发布验收记录。2026-12-10 已经两次独立完整备份分别执行初版100及03修正，勿重复执行。

然后部署 teacherCreate v11（兼容照片相对签名地址）、faceRecognition v147，回读runtime及下载源码一致后再更新客户端。其他函数和Timer不重传。
