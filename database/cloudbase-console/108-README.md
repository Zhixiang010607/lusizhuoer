# 108 体验落单锁顺序候选修复

状态：仅隔离 PostgreSQL 17.12 验证，尚未执行生产。等待用户对核销数据库函数修改的明确确认；当前客户端和云函数发布不执行本SQL。

仅将107最终落单函数的项目事务锁提前，客户锁由共享锁改为更新锁，避免同一客户并发体验落单在余额刷新时升级锁形成死锁。人脸模式、设备状态2条件、授权归属、幂等、额度计算、工单字段均保持。旧函数体和新函数体MD5门禁拒绝未知版本。

执行顺序（批准以后）：

1. 通过只读执行器运行108-preview.sql，baseline_matches必须为true（已执行时candidate_already_installed为true）。
2. 只通过scripts/cloudbase-pg-change.js以108-01-experience-finalization-lock-order.sql创建全public表与序列一致性备份、验证行数，然后执行。
3. 独立运行108-readonly-verify.sql及database/audits/001-business-statistics-readonly.sql。

复现与修复测试：tests/critical-concurrency-postgres.check.cjs，独立多连接PostgreSQL，合成数据，不访问生产。旧107同一客户两个落单请求产生一次40P01；保留原授权重试成功且只扣一次；候选108同一客户8个并发全部成功且余额正确。该测试同时覆盖正常扣次数据库边界、同项目/跨项目预留、手机号并发唯一性。
