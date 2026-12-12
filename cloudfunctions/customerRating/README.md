2026-12-12 最新候选联动：faceRecognition v153与小程序0.3.90新增任意两字母设备编号兼容，先备份门禁执行并验收SQL110，再只部署faceRecognition v153及上传客户端。本函数运行代码／版本保持，不重传；下方旧矩阵是历史记录。

2026-12-12 当前联动：`faceRecognition v151`支持客户照片可选建档、主页拍照更新与免拍照体验。完整备份并执行、验收105—107组合事务后只部署faceRecognition，核验后上传0.3.85；本函数运行代码与版本不变。旧日期联动说明为历史记录。

2026-12-11 当前联动：`faceRecognition v150`新增核销工单机器编号只读查询；只部署该函数并验收，再上传0.3.83。其他函数及业务链路不重传，无SQL。下文旧日期矩阵为历史记录。

# customerRating

2026-12-11 单笔核销次数上限调整：当前联动为 `faceRecognition v149`、`staffAccount v112`、`teacherCreate v11`、`verificationPhoto v15`（sharedVersion v14）、`customerRating v11`。只部署faceRecognition v149并核验，再上传以0.3.79为底稿的0.3.81；不执行SQL、不重传其他函数。新正常／体验资格、补录申请及新设备授权只允许1—9次；历史记录、既有设备回执恢复、扣次及工单生成保持原逻辑。以下旧日期版本及迁移步骤仅为历史记录，不据此重跑。

2026-12-10 当前交付包：`customerRating-v11.zip`。当前版本联动：`teacherCreate v11`、`faceRecognition v148`、`staffAccount v111`、`verificationPhoto v15`、`customerRating v11`。门店子账号数量不限；先按完整备份门禁执行并验收迁移102，再依次部署上述四个有运行代码变化的函数，最后更新小程序。teacherCreate不重新部署。以下旧日期和版本为历史记录。
本次仅扩展门店账号归属识别；人脸、扫码、BLE、开机指令、额度扣减、工单生成和审核流程保持原样。

2026-11-28 短信Timer诊断联动：`staffAccount v109`（`staffAccount-v109.zip`）、`faceRecognition v146`、`verificationPhoto v14`、`teacherCreate v9`、`customerRating v10`。本轮仅staffAccount增加身份诊断，部署状态见docs/reviews/2026-11-28-review-sms-delivery-audit.md；不重传本函数、不执行SQL、不改权限或客户端。以下较早日期及v107的记录属于已部署历史，不能据此重跑迁移或覆盖两个现有Timer。

2026-11-23 新增项目自动沿用 HC-08：当前联动为 `faceRecognition v146`、`verificationPhoto v14`、`staffAccount v107`、`teacherCreate v9`、`customerRating v10`。从已验收 v145 升级只部署 faceRecognition v146，再更新小程序；无新增 SQL，不重跑历史迁移，不重新上传其余四个函数，不改运行时、环境变量或业务权限。源码包不代表已经部署。以下旧日期的说明是历史功能记录，不是本次升级步骤。

历史记录：本次 2026-11-09 三项目 BLE 配置只更新 faceRecognition v145 和小程序；本函数可部署代码不变，无需重新上传，也不重跑 SQL。下方客户查询说明为此前 v144 联动记录，当时兼容矩阵统一指向 faceRecognition v145。

历史记录：本次 2026-11-09 客户查询联动：老师以一个在职门店＋准确完整姓名查询（无默认客户、每页10条），通过既有客户主页只读查看非本人客户、其原有工单和照片。服务端每次按当前在职账号及实际客户校验门店／姓名／客户编号；仅只读 action 采用查询上下文。原创建／有效业务关系仍独立决定备注与留言写权，照片提交人、24小时截止、审核、扣次、BLE、评价签发均不扩权。无需新 SQL。部署顺序 faceRecognition v145、verificationPhoto v14、customerRating v10，然后上传小程序；staffAccount v107 无代码更新且短信开关不变。ZIP 根必须包含 teacher-customer-lookup.js（照片包还包含由 faceRecognition/index.js 生成的 service.js）。

当前联动顺序：先按完整备份门禁执行并验收 [093封存退组](../../database/cloudbase-console/093-README.md)，再部署 staffAccount v107、faceRecognition v146，最后更新客户端。本函数代码本轮不变，无需重复部署。源码包不代表已经上线。

当前版本：`v11`

客户评价独立服务。它只负责核销/体验核销完成后的评价链接签发、公开评价提交和员工端只读查询，不参与人脸验证、BLE 授权、扣次或工单状态变更。v8 固定显示并要求“门店环境、老师服务、整体体验”三项评分，即使工单没有指定业务老师，第 02 项也不得隐藏或省略；迁移 070 用表单版本保留已提交旧评价，不伪造历史老师服务分数。v7 的单语句评价分析快照、最多 1000 单完整导出、空 `RETURNING` 有界重读，以及既有永久未评价链接、一次提交和权限规则全部保留。

v9 新增 `getTeamRatingAnalysisOptions`、`queryTeamRatingAnalysis`：只允许有效组长，按当前 UID 在实际 SQL 内将客户集合限定为当前成员及组长本人建档或可信已生效业务关联客户。复用既有最低分、图表单快照和十条分页；拒绝组长导出。普通老师旧 action 仍拒绝，工单评价详情权限、二维码签发、公开提交和不可变性不变。共享 `teacher-team.js` 与 faceRecognition v146 逐字一致。依赖已经验收的迁移 091；无新增 SQL 或数据回填。联动矩阵为 staffAccount v107、faceRecognition v146、customerRating v10。

## 动作

- `issueForReceipt`：总部账号可为任意已完成正常／体验核销、门店账号可为本门店已完成正常／体验核销签发评价链接和二维码；老师账号拒绝。`issueForStore` 作为旧客户端兼容别名保留，执行相同权限判断。
- `getForStaff`：总部、所属门店和该工单老师读取评价。
- `getRatingAnalysisOptions`：总部或门店读取其权限范围内历史核销工单实际使用过的门店、项目和老师筛选项。
- `queryRatingAnalysis`：总部或门店按筛选条件分页读取评价工单、最低分、0—5 分分布和评价覆盖率；门店范围由服务端锁定，老师账号拒绝。`exportAll=true` 只为当前完整导出使用，最多返回 1000 单，并让汇总与全部导出行来自同一数据库快照。
- `getPublic`：客户通过不透明令牌读取门店、可选老师、项目名称和本次服务时间等安全评价上下文；三项评分始终启用。
- `submitPublic`：客户一次性提交门店环境、老师服务、整体体验和文字评价；前三项始终都必须是 1 至 5 星。
- `health`：返回版本、页面地址和必要环境变量是否齐全，不返回密钥。

## 环境变量

- 必填：`CLOUDBASE_ENV_ID` 或 `TCB_ENV`。
- 必填：至少 32 字节的 `CUSTOMER_RATING_SIGNING_KEY`。同一未评价工单的重复导出会稳定复用同一条签名链接；数据库只保存 SHA-256 摘要。密钥不得进入客户端、二维码、仓库或日志。
- 必填：`CUSTOMER_RATING_BASE_URL`。填写实际发布后的 `rating.html` 完整 HTTPS 地址；云函数不猜测静态托管域名，地址不得包含账号或密码信息。

CloudBase 控制台必须开启“匿名登录”，并让匿名角色具备云函数网关调用权限。评价页在没有现有会话时会先建立匿名会话；函数安全规则对 `customerRating` 使用 `"auth != null"`，同时保留其他业务函数原有的非匿名限制。函数级规则无法按 action 区分，因此员工动作仍由函数内部按当前 UID、账号状态、角色、门店和老师关系重新鉴权，公开动作还必须通过工单签名令牌。不要开放数据库表给匿名角色。

部署前先确认迁移 068 已验收，再执行迁移 070 及其只读验收。部署后调用 `{ "action": "health" }`，确认返回版本 `v9` 且 `configured=true`；随后分别用门店、老师、总部和未登录客户完成权限回归，并确认总部与所属门店可签发、老师不可签发，无业务老师的二维码仍显示并强制填写第 02 项，评价分析的门店范围、最低分归档与完整导出快照正确。

部署 ZIP：`deployments/customerRating-v10.zip`。

ZIP 根目录包含 index.js、teacher-team.js、package.json、README.md；保留当前运行时、依赖安装、签名密钥、匿名公开评价调用安全规则和页面地址。
