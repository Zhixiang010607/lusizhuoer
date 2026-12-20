# 当前云函数部署联动

本文件与current-cloud-versions.json是当前跨函数部署基线；各旧ZIP内README的日期矩阵是该包发布时的历史快照，不为更新矩阵而重新上传未变更函数。

老师本人修改资料须先预检、备份、执行并独立验收 [SQL 124](../../database/cloudbase-console/124-README.md)，再部署 staffAccount v124，使用包内 Linux 依赖，关闭在线安装。核对运行版本和下载文件后上传微信开发版。其余函数、网页、审核短信与定时器保持原状。

交付目标为 staffAccount v124、distributorPortal v7、faceRecognition v167、verificationPhoto v15（共享实现 v14）、customerRating v11、teacherCreate v11。

客户查询新增建档老师筛选。已核对备份并依次部署 distributorPortal v7 和 faceRecognition v167。运行版本、配置、定时器及回下载的 22,662 个文件核对通过，旧版业务阶段协议和原有数据权限保留。未执行 SQL。小程序 0.3.115 已上传开发版，未提审。总部和老师组长的打卡、日报追踪按状态切换，每页最多 20 人，名单不显示电话。总部可点老师姓名查看老师主页。课件改为小程序内阅读，视频和课件的本地水印每分钟刷新。[部署记录](2026-12-20-training-creator-115.json)

PDF 首页修复已部署 staffAccount v123，沿用 SQL 123。核对运行版本、配置、IM 和回下载的 9,558 个文件均通过。经备份校验后已为一份已发布的 PDF 补上封面，并独立回读。开发版 0.3.114 已上传，未提审。培训资料阅读和播放在支持的设备上请求隐藏截屏和录屏内容。iOS 截图和微信原生阅读器需注意平台限制。[部署记录](2026-12-20-training-114.json)

培训封面已按 [SQL 123 指引](../../database/cloudbase-console/123-README.md) 完成预检、备份、迁移和独立核验。staffAccount v122 已部署，健康检查和 IM 检查通过，配置保持不变，下载的 9,558 个文件与交付包一致。已更新并回读 training-picker 两个文件。微信开发版 0.3.113 已上传，未提审。手机本地文件夹入口仍待微信业务域名校验。其他云函数和核销链路未改动。[部署记录](2026-12-20-training-123.json)

前一版培训学习已按 [SQL 122 指引](../../database/cloudbase-console/122-README.md) 预检、备份、迁移并独立核验，已部署 staffAccount v121，核对运行版本、配置与下载文件。内嵌页单独发布并回读。微信开发版 0.3.112 已上传，未提审。手机本地文件入口待微信业务域名校验，聊天 PDF 和相册视频可先试用。其他云函数、审核短信和核销保持原状。[部署记录](2026-12-20-training-122.json)

上轮在已验收的 SQL 121 和审核短信关闭状态上部署 staffAccount v120 与 faceRecognition v166，无新 SQL。两个函数使用同一免费 IM 体验版的服务端配置，依次验证运行版本、代码回下载和 reviewIMProbe。不开启短信发送或分钟任务。两函数已验收，Web 已部署并回读。小程序 0.3.111 开发者工具后台已报告成功，公众平台版本、合法域名和真机收发待核对。详见[交付记录](2026-12-20-review-im-verification.json)。

上轮按 SQL 121 预检、完整备份、迁移、独立验收的顺序执行。使用包含原线上 Linux 依赖的独立包，关闭云端依赖安装。依次部署 staffAccount、distributorPortal、faceRecognition，核对 health、配置和文件字节。用户最终决定暂停全部审核短信，取代包内过渡步骤。已单独移除 staffAccount 的 send-hq-review-sms，并在新备份后执行 SQL 097-02。两个短信就绪标志应为 false，不得自动恢复。保留登录验证码、待审红点、月度额度以及两项照片清理任务。上传微信开发版 0.3.110，不提审。

## 历史部署记录

本轮仅部署 staffAccount v118，使用原线上 Linux 依赖与独立上传目录，关闭云端重新安装依赖（`--remote-npm-install=false`）。核验 health、定时器、配置和下载代码后上传小程序开发版 0.3.108。新增总部账号沿用现有数据结构，无需执行迁移。保持其他函数和核销链路。

此前完整备份后执行并独立验收 SQL 120，依次部署 faceRecognition v164 与 distributorPortal v5，核验运行版本、配置和回下载源码后上传小程序 0.3.107。两种体验核销均无需审核。不开机体验独立提交并保留老师额度流水。云端安装后须核对锁文件对应的实际依赖版本。其余云函数不变。

上轮 faceRecognition v164 交付包已包含从升级前生产版本回读并逐文件核验的 Linux 依赖。微信开发者工具以独立函数目录上传，关闭云端重新安装依赖（`--remote-npm-install=false`）。云端自动安装曾重新选择部分间接依赖，单独重传源码会丢失此次依赖一致性保证。运行环境、权限、定时器及照片处理探针保持。distributorPortal v5 仍在云端安装依赖，已按原版逐文件比对。任一函数重新部署都需重新验收。

历史 v162 只修正客户建档的失败清理和提交后结果回读，先部署v162、核对health／配置／下载字节，再上传0.3.106。无新SQL，不改变原核销链路；SQL118／119历史转店授权保持，禁止为本轮修复重跑旧迁移。

此前 SQL 119 追加开放实时绑定本店的活跃子账号转店，取代 SQL 118 和 v161 发布说明当时禁止子账号的边界；目标仍为当前品牌商其他活跃门店。完整备份后执行 SQL 119，再独立验收。云函数 v161、小程序 0.3.102 已使用统一数据库权限，无代码变化，无须重部署或上传。

上一轮总部及有维护权老师同品牌转店：完整备份 → SQL 118 → 独立只读验收 → faceRecognition v161 部署、health 及下载源码比对。现有 0.3.102 客户端由服务端权限自动显示入口；无需重新上传。只扩展转店角色，历史工单和核销链路保持。

上一轮：四项边界修复及同一照片请求的在途重放恢复沿用现有表结构，无需执行 SQL。依次部署 staffAccount v117 和 faceRecognition v160，核对运行版本、配置及下载源码，再上传小程序 0.3.102。修复照片并发冲突、资料请求过早解锁、明确权限错误被吞掉，以及品牌商迟到数据的身份校验。在途资料操作可显示后台记录的操作者姓名。核销链路保持原实现。

上一轮客户照片保存兼容修复沿用现有客户表与 SQL 117，无需执行 SQL。仅部署 faceRecognition v158，核验 health 与下载源码，再上传小程序。照片更新移除两个不存在的时间字段，保存时间使用不可变完成凭证，核销链路保持原实现。

上一轮客户信息修正沿用 SQL 117 和 distributorPortal v3，无新增 SQL。依次部署 staffAccount v116 和 faceRecognition v157，核验 health 与下载源码后上传小程序。未更新的客户端仍可查询。

上一轮在 SQL 116 基础上按 database/cloudbase-console/117-README.md 先预览、备份、执行并验证 SQL 117，再依次部署 faceRecognition v156、distributorPortal v3，分别核对 health 和下载源码后上传小程序。未变更函数无需重传。

此前依赖 SQL 102、109、111、113、114。分别完整备份后依次执行 SQL 115、116，每步独立核对，部署 faceRecognition v155，核对运行版本与下载文件后，才可上传支持同品牌客户转店的小程序。其他云函数不变。

上一轮顺序为先完整备份并执行 112-01-customer-documents.sql，独立验证后依次部署 faceRecognition v154、distributorPortal v2。另行完整备份并执行 SQL 113，校验角色范围，部署 staffAccount v115 处理子账号管理。核验 health 与源码回下载后上传小程序 0.3.93。其余函数和静态网站保持原版本。

## 历史记录

新增经销商只读门店范围及总部区域管理。先通过生产备份门禁执行SQL109并独立验证，再部署staffAccount v114与新增distributorPortal v1，分别检查health、回下载源码和配置，再上传小程序。其余四个函数不重传。SQL109已于2026-12-12经新的完整备份门禁执行并独立核验；staffAccount v114／distributorPortal v1已部署、health及回下载代码／配置核对。小程序0.3.89于悉尼18:47:07取得官方开发上传最终回执，未独立确认体验版切换、未提审或正式发布。部署证据见distributor-2026-12-12-verification.json及miniprogram-app/releases/0.3.89-verification.json。不得把源码push当成上线。照片／免拍照体验105—107及108已执行，禁止重跑。目标环境与AppID沿用原配置，完整回退基线保留。

独立并发修复SQL108已按用户确认，经新的完整备份门禁执行并只读核对；仅调整107最终事务的锁顺序，接口与扣次规则不变。见database/cloudbase-console/108-README.md及108-verification.json。它不要求重传任何云函数，旧照片迁移105—107仍禁止重复执行。


当前两字母设备兼容已完成：SQL110经新的完整备份门禁执行，56表1881行计数一致，原public函数总指纹不变；faceRecognition v153已Active、health及9根文件回下载／原配置核对。小程序0.3.90于悉尼2026-12-12T19:33:23.399000+11:00取得官方CLI最终成功（退出0）及后台成功事件，上传后327暂存文件／301跟踪客户端字节核对。1126项Node回归及1项独立SQL验收通过；真实仪器开机、体验版切换、提审和正式发布未确认。见ble-two-letter-prefix-2026-12-12-verification.json及0.3.90-verification.json。0.3.89／v152回退基线保留，其余函数及旧迁移不重传／重跑。
