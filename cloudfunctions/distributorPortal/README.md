# distributorPortal v8 多项目退费

当前版本：`v8`，交付包 `distributorPortal-v8.zip`。health 示例 `{"version": "v8"}`。

品牌商客户历史按退费主单计数，查询返回项目快照，沿用原有只读权限。

先预检、备份并执行 [SQL 125](../../database/cloudbase-console/125-README.md)，独立核验后按 staffAccount v125、distributorPortal v8、faceRecognition v168 的顺序部署。使用包内 Linux 依赖，关闭在线安装。核验运行版本、配置、定时器及下载文件，再上传小程序开发版覆盖体验版，不提审。

## 历史版本

# distributorPortal v7 客户查询按建档老师筛选

当前版本：`v7`，交付包 `distributorPortal-v7.zip`。health 示例 `{"version": "v7"}`。

客户查询按当前授权门店读取建档老师，支持全部、未指定和指定老师。保留旧版业务阶段筛选。门店建档不关联业务老师，转店不改变建档人。无数据库迁移或核销改动。

核对原包和配置备份后依次部署 distributorPortal v7、faceRecognition v167，使用包内 Linux 依赖，关闭远程 npm 安装。核对 health、配置、定时器及回下载字节，再上传小程序开发版 0.3.115。其他版本见 docs/releases/current-cloud-versions.md。

# distributorPortal v6 多项目充值

历史版本：`v6`，交付包 `distributorPortal-v6.zip`。health 示例 `{"version": "v6"}`。

品牌商仅在已授权门店查询充值主单和项目明细，统计继续按项目实际次数计算。

完整备份并验收 SQL 121 后部署 staffAccount v119、distributorPortal v6、faceRecognition v165。包内使用已核验的原 Linux 依赖目录，关闭云端重新安装。验证运行版本、下载文件及新发送路径后单独移除 send-hq-review-sms，每月额度和每小时照片清理保持。上传小程序开发版 0.3.109，不提审。其余版本见 docs/releases/current-cloud-versions.md。

## 历史版本（以下定时器配置仅供追溯，禁止恢复分钟轮询）

# distributorPortal v5 体验核销方式

历史版本：`v5`，交付包 `distributorPortal-v5.zip`。仅在已授权名下门店的体验工单中读取不开机标记，品牌商没有办理权限。

备份并执行 SQL 120，经独立验证后依次部署 faceRecognition v164 和 distributorPortal v5，核验 health 和下载字节，再上传小程序 0.3.107。其余函数见 docs/releases/current-cloud-versions.md。

锁文件与依赖版本约束沿用本次变更前已验收的运行包。验证下载源码时，同时检查依赖目录和原有定时器。两种体验核销均直接完成，不进入审核。

## 历史版本

# distributorPortal v3 退费冻结

历史版本：`v3`，交付包 `distributorPortal-v3.zip`。先备份并执行 SQL 117，独立验收后部署 faceRecognition v156 和 distributorPortal v3，核对运行版本和下载字节，再上传小程序。其余函数见 docs/releases/current-cloud-versions.json。

项目剩余为已审核账面余额。frozenCount 为该客户该项目待审退费次数，usableCount 为扣除冻结后的可用次数。仅返回现有权限内的客户资料。数据库按工单状态冻结与释放，并在交易中保护已预留的正常核销。

## 历史版本

# distributorPortal v2 客户资料五页

历史版本：`v2`，交付包 `distributorPortal-v2.zip`。先经完整备份执行 SQL 112，再核对两列及原备注，部署 faceRecognition v154 和 distributorPortal v2，核对 health 与下载文件后上传小程序 0.3.93。其余函数版本见 docs/releases/current-cloud-versions.json。

客户主页新增独立的 carePlan 和 operationSteps。品牌商始终限名下门店只读。原备注接口和留言保持兼容。

getStoreSubaccountRoster 仅限当前归属门店，单次读取活跃和封存两组子账号，分别分页。只展示姓名、手机尾号与状态，不提供账号写操作。

## 历史记录

2026-12-12 最新候选联动：faceRecognition v153与小程序0.3.90新增任意两字母设备编号兼容，先备份门禁执行并验收SQL110，再只部署faceRecognition v153及上传客户端。本函数运行代码／版本保持，不重传；下方旧矩阵是历史记录。

# 经销商只读查询

历史版本：`v1`；交付包 `distributorPortal-v1.zip`；package `1.0.0`。

此函数只提供经销商名下门店的查询、统计、详情、照片及导出读取。原正常／体验／补录核销、人脸、BLE、扣次、工单写入和审核函数完全保留。证据原图读取沿用 `VIEW_ORIGINAL` 审计，唯一附带写入是该访问日志；没有业务写入接口。

每次按 CloudBase 当前 UID 读取活跃账号和当前门店分配。客户端的角色和门店归属不能授权；不分配门店即返回空结果。接口使用动作白名单，每一条事实查询都追加实时范围，精确编号、姓名搜索、目录、统计、排名、照片和完整导出相同。返回前再次复核账号及分配，变化时拒绝发送旧结果；分配摘要还包含持久ASSIGN完成次数，防止请求期间先扩围再恢复原名单的ABA变化漏检。经销商不能选择其他经销商；总部只有传入明确经销商编号并经实时总部鉴权后，才能查看该经销商的汇总，归属范围与本人一致。

先以完整备份门禁执行 `database/cloudbase-console/109-01-distributor-accounts.sql` 并独立验证，再部署本函数和 `staffAccount v114`，然后更新小程序。其他运行函数维持 `faceRecognition v152`、`verificationPhoto v15`（共享 `v14`）、`customerRating v11`、`teacherCreate v11`。部署目标矩阵在 `docs/releases/current-cloud-versions.json`。

环境变量沿用当前函数可信管理凭证和同一 CloudBase 环境。私有读取另需 `CLOUDBASE_APIKEY`（或 `CLOUDBASE_SERVICE_ROLE_KEY`），私有桶默认 `customer-photos`、`verification-photos`、`product-templates`，可通过对应桶配置变量覆盖。签名只接受本环境 HTTPS 网关、精确桶和对象，短链 120 秒；文件代理不跟随重定向，限制大小及读取时间。

`health` 返回 `{"ok":true,"version":"v1","readOnly":true}`。完成上传必须核验该版本、回下载代码比对及独立权限测试；源代码包不表示已经部署。

管理 SDK 密码修改仅在明确收到 `Data.Success === true` 时确认，丢失回执保留原请求、不自动重发。返回字段按[腾讯云用户管理 API](https://docs.cloudbase.net/api-reference/manager/node/user)核对。
