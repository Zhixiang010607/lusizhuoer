# staffAccount v126 培训资料逐份设置

当前版本：`v126`，交付包 `staffAccount-v126.zip`。health 示例 `{"version": "v126"}`。

先按 [SQL 126](../../database/cloudbase-console/126-README.md) 预检、备份、迁移及验收。部署本函数并核对运行版本及下载文件，其他函数保持原版本。使用包内 Linux 依赖，关闭在线安装。不得回退到不校验资料可见范围的旧版。

新小程序总部发布 PDF 和视频时随确认请求传 settings，三个布尔字段 teacherVisible、partnerVisible、watermarkEnabled 默认全开。旧任务未传设置时沿用原权限。仅总部可用 updateTrainingSettings 携带 materialId、settingsVersion 和 settings 修改已发布资料。重放原上传确认不会覆盖后续设置。
在职老师、活跃门店主账号及子账号、品牌商由服务端按身份过滤已发布资料。列表、封面、缓存授权及签名执行相同过滤。按次打开获取水印开关，已签发的临时地址按原时限失效。

## 以前版本的说明（权限以 v126 为准）

# staffAccount v125 多项目退费

当前版本：`v125`，交付包 `staffAccount-v125.zip`。health 示例 `{"version": "v125"}`。

待审退费按主单计数。保留原审核流程、审核短信暂停状态和 IM 通知。

先预检、备份并执行 [SQL 125](../../database/cloudbase-console/125-README.md)，独立核验后按 staffAccount v125、distributorPortal v8、faceRecognition v168 的顺序部署。使用包内 Linux 依赖，关闭在线安装。核验运行版本、配置、定时器及下载文件，再上传小程序开发版覆盖体验版，不提审。

## 历史版本

# staffAccount v124 老师本人修改资料

当前版本：`v124`，交付包 `staffAccount-v124.zip`。health 示例 `{"version": "v124"}`。

先备份并验收 [SQL 124](../../database/cloudbase-console/124-README.md)。仅部署此函数，使用包内完整 Linux 依赖，关闭远程安装。保留现有 IM、短信和定时器配置。核对 health、配置及回下载文件后再上传小程序。

getOwnTeacherProfile、saveOwnTeacherProfile、recoverOwnTeacherProfileChange 只处理当前在职老师本人的资料。通过登录 UID 解析账号和老师，拒绝代改。姓名和手机号共用原资料请求账本，换号无需短信，按原 UID 单次改绑并确认新号、旧号和自动生成的登录名。changeOwnTeacherPassword 只允许在职老师在已登录情况下修改本人的密码，核对资料版本，单独提交，保存后保持当前会话并返回主页。换号、本人改密均无需验证码。登录页找回密码保留原短信验证。总部原管理入口继续要求总部身份。历史工单、人脸、体验额度、核销和其他云函数保持原样。

# staffAccount v123 培训学习

历史版本：`v123`，交付包 `staffAccount-v123.zip`。health 示例 `{"version": "v123"}`。

本版沿用 SQL 123，无需再迁移。总部领取 PDF 封面时只认单行更新的影响行数，另行读取私有对象信息。保存缺少返回行时按原编号和引用回读已发布的实际封面。未抢到任务的请求不下载原件。

上一版在 SQL 122 后先执行 [SQL 123](../../database/cloudbase-console/123-README.md)。使用带 Linux 依赖的完整包，关闭在线安装，保留现有运行环境和配置。总部发布视频时附带相册画面小图。PDF 在发布后按需由总部触发独立的首页生成，失败不影响发布。getTrainingMaterialCovers 只返回已发布资料的小图，每次最多 8 份，权限与阅读一致。prepareTrainingPdfCover 仅总部可调用。仅此函数升级，不恢复短信轮询。

上一版前置条件为 SQL 122，参见 [122 指引](../../database/cloudbase-console/122-README.md)。视频单独使用私有桶 training-videos，单个 MP4 或 MOV 最大 500 MiB。只有总部可申请对象签名、发布和删除。listTrainingMaterials 仅显式 kind=VIDEO 返回视频，旧客户端与网页默认只取 PDF。总部和在职老师每次观看都须重新授权。小程序本地文件页只取得单一 PDF 的上传地址，服务端按原请求和总部身份读取实际大小和文件头后发布。PDF 仍限 100 MiB。保留 v120 的 IM 配置与定时器状态，无需重新部署其他云函数。

staffAccount v120、faceRecognition v166 使用同一免费 IM 应用。仅在服务器环境变量设置 REVIEW_IM_APP_ID 和 REVIEW_IM_KEY。切勿将密钥放入源码、客户端、日志或交付包。使用已打包的 Linux 依赖，关闭远程 npm 安装。部署后以 reviewIMProbe=true 调用 health，只核对 IM 状态，不发送消息。审核短信总开关保持关闭，禁止重建分钟任务。无需新 SQL。

总部通过鉴权取得临时登录凭证。仅新待审单提交成功或审核成功后向在线总部发送无业务字段的变更信号。多项目按主单触发一次。通知错误不影响工单。正常核销、体验核销不触发通知。

## 历史版本

# staffAccount v119 多项目充值

历史版本：`v119`，交付包 `staffAccount-v119.zip`。health 示例 `{"version": "v119"}`。

只展示和审核充值主单，待审总数按主单计算。原审核短信定时器仅保留过渡期间兼容代码，切换后禁止重新创建。保留每月老师额度重置。

完整备份并验收 SQL 121 后部署 staffAccount v119、distributorPortal v6、faceRecognition v165。包内使用已核验的原 Linux 依赖目录，关闭云端重新安装。验证运行版本、下载文件及新发送路径后单独移除 send-hq-review-sms，每月额度和每小时照片清理保持。上传小程序开发版 0.3.109，不提审。其余版本见 docs/releases/current-cloud-versions.md。

## 历史版本（以下定时器配置仅供追溯，禁止恢复分钟轮询）

# staffAccount v118 新增总部账号

历史版本：`v118`，交付包 `staffAccount-v118.zip`。health 示例 `{"version": "v118"}`。

Web 与小程序新增总部账号共用 provisionStaff。只允许活跃总部创建。查重覆盖现有业务身份、待处理换号、认证手机号及登录名。同号拒绝，禁止复用、改名或激活。新身份与创建审计在同一条 SQL 中写入，回读成功后返回。现有账号遇到不确定结果只读查询，不重放创建。无需数据库迁移。先核验本函数，再上传小程序开发版。其余版本见 docs/releases/current-cloud-versions.md。

## 历史版本

# staffAccount v117 资料并发提示

历史版本：`v117`，交付包 `staffAccount-v117.zip`。health 示例 `{"version": "v117"}`。沿用现有表结构与 SQL 117，无需执行 SQL。部署本函数和 faceRecognition v159，核验 health、原配置及回下载源码，再上传小程序 0.3.102。其余函数见 docs/releases/current-cloud-versions.json。

门店、老师、子账号和品牌商资料读取的在途操作信息增加 actorName，姓名来自已通过权限检查的操作记录与员工账号。没有在途操作时不返回虚构操作者。资料写入、唯一身份、手机号更换、封存及密码规则保持原实现。小程序不因缺少凭证而自动解锁并重发请求。

# staffAccount v116 账号资料与密码

历史版本：`v116`，交付包 `staffAccount-v116.zip`。health 示例 `{"version": "v116"}`。

只有活跃的品牌商、门店、门店子账号、老师及总部账号可以修改资料或密码。保留有权人员查看、激活及核对已发生操作的能力。沿用 SQL 117，部署本函数与 faceRecognition v157 后核验版本和下载源码，再上传小程序。详见 docs/releases/current-cloud-versions.md。

## staffAccount v115 门店子账号权限

历史版本：`v115`，交付包 `staffAccount-v115.zip`。health 示例 `{"version": "v115"}`。

先备份并执行 SQL 113，核对总部只读、本店主账号与名下品牌商权限，再部署本函数。门店主账号和所属品牌商在门店活跃时可新建、修改资料、改密、封存及激活子账号。总部仅可查看子账号。整店封存继续按 SQL 111 联动，原手机号及历史工单保留。封存品牌商须使用新版连带封存确认请求，SQL 113 在业务库联动名下门店和主账号，SQL 111 联动子账号。逐级激活，保留号码与历史。业务查询仍由 distributorPortal v2 完成。版本矩阵见 docs/releases/current-cloud-versions.md。

## 历史记录

2026-12-12 最新候选联动：faceRecognition v153与小程序0.3.90新增任意两字母设备编号兼容，先备份门禁执行并验收SQL110，再只部署faceRecognition v153及上传客户端。本函数运行代码／版本保持，不重传；下方旧矩阵是历史记录。

历史版本：`v114`；交付包 `staffAccount-v114.zip`。新增总部区域管理和经销商账号的持久请求管理：建号、修改资料、密码、封存／激活及门店分配；手机号全局查重且保留同一UID，门店唯一归属以SQL109约束。经销商会话仅允许session和本人改密，其只读查询走独立distributorPortal v1；原三类角色的核销、人脸、BLE、扣次和工单写入不改。health示例：`{"version": "v114"}`。先按完整备份门禁执行并验证SQL109，再原地部署本函数及新增distributorPortal，最后更新小程序。faceRecognition v152、teacherCreate v11、verificationPhoto v15/shared v14、customerRating v11均不重传。源代码、SQL执行、云函数部署和小程序上传须分别核验；本次源码包不表示已经上线。完整矩阵见docs/releases/current-cloud-versions.md。以下旧版本与迁移均为历史记录，不重跑。

本轮安全验收补充：受控换号完成前独立核对旧认证手机号（11位／+86）及旧生成登录名均不再被无关UID占用；查询不确定时保留原请求，只读恢复，绝不自动删号或重发认证改绑。老师／门店／子账号／经销商共用此完成标准。总部重置、本人改密和子账号改密仅在Auth明确返回Data.Success=true后记录成功；缺失／false不写成功审计，密码不能读取验证且不自动重放。经销商管理密码另有持久请求防重。当前总部没有新增换号界面。


2026-12-12 当前联动：`faceRecognition v151`支持客户照片可选建档、主页拍照更新与免拍照体验。完整备份并执行、验收105—107组合事务后只部署faceRecognition，核验后上传0.3.85；本函数运行代码与版本不变。旧日期联动说明为历史记录。

2026-12-11 当前联动：`faceRecognition v150`新增核销工单机器编号只读查询；只部署该函数并验收，再上传0.3.83。其他函数及业务链路不重传，无SQL。下文旧日期矩阵为历史记录。

# staffAccount 云函数

2026-12-11 单笔核销次数上限调整：当前联动为 `faceRecognition v149`、`staffAccount v112`、`teacherCreate v11`、`verificationPhoto v15`（sharedVersion v14）、`customerRating v11`。只部署faceRecognition v149并核验，再上传以0.3.79为底稿的0.3.81；不执行SQL、不重传其他函数。新正常／体验资格、补录申请及新设备授权只允许1—9次；历史记录、既有设备回执恢复、扣次及工单生成保持原逻辑。以下旧日期版本及迁移步骤仅为历史记录，不据此重跑。

2026-12-10 当前交付包：`staffAccount-v112.zip`。总部及本店主账号可编辑子账号姓名、登录手机号和密码；全系统业务／认证身份和进行中操作共同检查手机号占用，保留原UID、所属门店、状态和业务历史。手机号改绑持久请求、精确UID回读、不确定不重复写；密码独立提交，明文不落库／缓存，响应不确定仅核对原记录，不自动重发。先经新全库备份执行104，再只部署本函数v112和更新小程序；101—103不重跑。faceRecognition v148、verificationPhoto v15、customerRating v11、teacherCreate v11保持，不重新部署。运行配置、两个Timer、短信偏好和核销／魔法柔肤保持。以下日期、版本及“尚未部署”为历史记录。

2026-12-10 当前交付包：`staffAccount-v111.zip`。当前版本联动：`teacherCreate v11`、`faceRecognition v148`、`staffAccount v111`、`verificationPhoto v15`、`customerRating v11`。门店子账号数量不限；先按完整备份门禁执行并验收迁移102，再依次部署上述四个有运行代码变化的函数，最后更新小程序。teacherCreate不重新部署。以下旧日期和版本为历史记录。
101已执行，不重复。子账号管理新增102，须经过新的完整备份门禁并独立验收后才部署v111与客户端；新权限范围确认前不发布。迁移100不重跑。

2026-12-10 **v111** 新增门店主账号／总部建立、封存、激活本店子账号；子账号数量不限、不再沿用最初三个的设计。普通子账号、老师无管理权，不更换主联系人，不删号或转移原工单。创建／状态操作持久保存请求与审计，Auth调用不确定时只核对原操作，不重复写入。尚未部署。

2026-12-10 **v110** 新增总部门店主页“修改资料”：名称、地区、地址、联系人及登录手机号。改绑保留同一Auth UID、密码、状态、门店和历史业务；迁移101保存请求与前后审计，结果不确定只核对原请求，不重复调用Auth。旧创建接口及Web现有行为兼容。

2026-12-09 **v109** 增加总部多个项目合计排名，只改变已授权总部只读统计参数和查询。旧单项目请求及团队看板兼容；无SQL迁移，不改项目配置、设备协议、魔法柔肤、短信发送或两个Timer。升级只原地部署本函数并核对health v109、九个根文件回下载，再上传小程序0.3.73；不重传其余函数。以下日期段落均为历史记录。

2026-11-28 **v108** 仅增加短信Timer身份诊断。保持原TRIGGER_SRC／函数名／触发器名／事件时间校验、SDK身份读取和非空UID否决，保留月度额度路径原行为。不修订权限或SQL，不新建发送入口、不发送验收短信、不修改接收偏好。SDK 3.18.3的getUserInfo每次读取运行时上下文，不能把缓存auth对象当作缓存UID；诊断用于区分当次身份来源，不作为绕过鉴权的依据。部署验证状态见docs/reviews/2026-11-28-review-sms-delivery-audit.md。

诊断仅在短信路径通过现有Timer外层校验后执行：记录固定决策枚举、SDK／process.env／当前context中UID是否存在、来源／函数／环境匹配布尔值、context格式和事件时间有效性／两分钟内标记。绝不输出UID、手机号、request_id、任意action值、环境值、凭据或完整事件；日志失败不改变原鉴权决定。允许和拒绝仍按同一个原SDK UID判断，context字段只用于观察、绝不覆盖或授权。

097已于2026-11-28备份启用；签名、四模板、套餐、通知报备及无数量频控已由控制台确认，Auth验证码使用独立default通道。此次不重跑094—097，不改总开关或四类偏好。当时仅原地部署`staffAccount-v108.zip`，核对health v108和全部九个根文件回下载；保留两个Timer、运行时和环境变量，不重传其他函数或客户端。取得新证据前，不宣称四类真实业务端到端或手机送达通过。

2026-11-23 新增项目自动沿用 HC-08：当前联动为 `faceRecognition v146`、`verificationPhoto v14`、`staffAccount v107`、`teacherCreate v9`、`customerRating v10`。从已验收 v145 升级只部署 faceRecognition v146，再更新小程序；无新增 SQL，不重跑历史迁移，不重新上传其余四个函数，不改运行时、环境变量或业务权限。源码包不代表已经部署。以下旧日期的说明是历史功能记录，不是本次升级步骤。

历史记录：本次 2026-11-09 三项目 BLE 配置只更新 faceRecognition v145 和小程序；本函数可部署代码不变，无需重新上传，也不重跑 SQL。下方客户查询说明为此前 v144 联动记录，当时兼容矩阵统一指向 faceRecognition v145。

历史v107发布说明（开关与签名状态已被下述2026-11-28记录取代）：096已按完整备份门禁执行并验收，本版不再执行SQL。原地部署 staffAccount v107，核对运行时及所有根文件回下载。仅本函数有代码变更，不重传其他函数、Web或小程序；发送总开关保持关闭，签名可用、执行角色权限和实际收信验收完成前不能宣称短信上线。094／095已执行，不重复。

历史版本：`v112`

历史只读导出契约（继续保留）：产品查询同时包含购买和充值赠送；总部及当前有效组长的每日考勤／日报读取支持 exportAll=true，单次最多1000条，组长仍仅限当前分配成员。日报在同一条查询读取正文，避免逐人请求；产品按来源＋明细行识别，不按父工单合并。无新 SQL。

`v104` 按最终决定，产品／充值／退费／补录核销四类分别勾选，默认全关。小程序新增总部管理与短信设置子页面，Web共用同一偏好。迁移095保留094显式总开关的旧请求兼容；新客户端提交四个严格布尔值，服务端重新鉴权，读取失败不伪装为关闭。仍不发送短信。下述v103单开关UI已被四项独立选择取代。

`v103` 增加总部管理中的审核短信接收设置。任何在职总部均可读取、修改任意总部人员的开关；默认关闭，老师／门店无权操作，封存人员不能开启。迁移094在同一事务重新校验操作人与目标，云函数返回已确认设置；未知回执不返回虚假成功。仅准备接收偏好，不加载短信 SDK、不发送短信、不修改四类审核或财务链路。模板／签名／发送服务仍待上线。

`v102` 新增总部专用只读 `getPendingReviewCounts`：在同一个数据库快照内统计待审核产品购买、充值、退费、补录核销的工单数及总数。口径与现有审核列表一致，不把赠品、历史作废、正常或体验核销算成待审；不改变审核写入、扣次、余额和既有客户端接口。数量请求失败不伪装为零。无需业务数据迁移。

`v101` 封存老师使用迁移093的总部专用原子状态函数：普通成员退出小组；组长取消资格并释放全部成员，恢复不自动归组，不额外生成分组操作记录。状态同步、认证层禁用与失败补偿继续保留；老师基本资料同步展示当前组长姓名。先完整备份、执行并验收093，再部署本函数与 faceRecognition v146；本源码包不代表已部署。


`v100` 增加老师兼任小组长的总部任免、人员分配及组内只读接口。仍只有总部／门店／老师三种业务角色；组长是老师附加资格，不取得总部或成员写入权限。普通老师全局只能归属一个组长，组长不能成为成员，换组先移除。取消组长由迁移 091 的同一数据库事务自动释放全部成员并保留审计。每次组内读取均按当前 UID 和实际查询内的成员关系鉴权，旧总部 action 仍仅总部可用。独立 `getTeamDashboard` 复用总部可信业务归属、汇总和排名布局，事实、名单、分页和全部时间起点均限定当前成员；成员只读页面仅保留老师主页和考勤日报。先完整备份并执行、验收 091，再联动部署 staffAccount v107 与 faceRecognition v146，最后更新客户端。本源码状态不表示已经部署。


`v98` 配合照片打卡，只把考勤只读响应中的 NULL 人脸分数原样返回 NULL，不再转换成 0 分；历史真实分数不变。不改查询权限、日报、培训发布、审核或核销。2026-11-01 已按 090 指引备份、迁移、验收并与 faceRecognition v137 一起部署。2026-11-05 的 faceRecognition v138 只修复结果恢复读取，不需重新部署本函数或重跑迁移。

当前联动部署矩阵：`staffAccount v108`、`faceRecognition v146`、
`verificationPhoto v14`、`teacherCreate v9`、`customerRating v10`。迁移 075—086
验收通过后再部署当前版本；照片打卡还须先按 090 指引完整备份、迁移和验收（既有 087 不重复执行）。下文较旧版本号属于历史说明。

`v97` 修正培训 PDF 发布确认：INSERT 空 RETURNING 或写入回执丢失时，按原请求号独立回读，不能返回无效资料 ID。数据库结果不确定时保留已完整上传的私有 PDF，返回 `TRAINING_MATERIAL_PUBLISH_PENDING`，原任务重试确认而不是重传；格式／字节校验明确失败仍拒绝。正常链路不增加数据库读请求，只有异常／空返回才回读；旧客户端响应兼容，无新 action、SQL 或迁移，不改变账号、审核、核销、余额、BLE 或照片。v97 源码包不代表已经部署，必须核对线上 health 与代码回下载。

`v96` 将培训资料删除改为总部明确二次确认后物理删除 PDF 和数据库记录。`setTrainingMaterialStatus` 须携带 `confirmDeletion: true`；旧客户端没有明确确认参数时拒绝删除并提示更新。先按精确 ID／对象引用停止阅读并独立回读，再清理私有对象，最后调用 087 的精确删除函数；不以空 RETURNING 判断资料不存在。部分失败保留待清理记录，只对总部显示且可重试；老师缓存仍每次鉴权，不能绕过删除。完成后仅保留请求号／删除时间的内部防重标记，不保存标题、文件引用或人员内容。没有自动批量删除历史下架资料，不改变任何核销规则。

`v95` 为本地已缓存 PDF 增加 `getTrainingMaterialAccess({ materialId, authorizeOnly: true })`：仍回读当前 UID、在职状态和资料发布状态，但仅返回权威文件元数据，不再申请无用下载签名；缓存失效或不存在时再走原签名读取。未传该参数的网页版及旧小程序保持原响应兼容。下架资料对总部与老师均停止读取；此历史版本无需新迁移，不改变任何核销链路。

`v94` 修复培训 PDF 阅读签名地址：兼容 manager-node 5.6.4 返回的根相对 signedURL，仅拼接配置环境的 HTTPS 网关；随后仍严格校验环境、私有桶、对象路径和签名 token，原样保留签名查询字节。总部／在职老师权限、五分钟有效期、100 MiB 上传、下架规则、数据库与核销链路不变；无需新迁移。

`v93` 增加迁移 086 的培训学习资料库，供总部网页版和微信小程序共用：只有总部账号可以签发私有 PDF 直传、确认发布和删除（下架）；下架后不再显示，也不提供重新发布入口。在职老师只能在小程序列出并短时阅读已发布资料，门店账号和已封存老师均被服务端拒绝。标题必填，PDF 最大 100 MiB，服务端同时校验对象大小、内容类型和 `%PDF-` 文件头；客户端请求编号保证后台上传确认幂等。资料对象保存在独立私有桶，阅读链接有效期 5 分钟，不提供老师永久下载或分享 action。

`v92` 采用迁移 084 的日报最终契约：老师只填写“今日完成事项”，必填且最多 1000 个 Unicode 字符，支持 emoji 和特殊符号；新建或当天修改时其余三个历史兼容列统一写为空字符串，历史四栏内容不批量改写。迁移 085 同时把项目核销／充值单说明分别收紧到 1000 个 Unicode 字符，原样保留显式换行、emoji 和特殊符号。

`v91` 修复人员目录把长账号 ID 通过三位 `LPAD` 截断成重复短编号的问题：老师目录的兼容 `person_code` 直接使用数据库唯一 `teacher_code`，其他角色也使用完整账号 ID，不再产生多个 `T200`。老师编号仍只用于服务端关联与旧路由兼容，小程序展示改用姓名和全局唯一登录手机号；不修改老师主键、手机号约束或任何业务归属。`v90` 修正老师个人月历的考勤日期映射，并把总部按日追踪明确拆为“完整打卡／仅上班打卡／仅下班打卡／未打卡”四组；只有上下班两笔齐全才返回工作时长。它同时返回老师入职日期，并新增仅供当前在职老师读取本人单月考勤与四栏日报的合并只读接口，供小程序内两个独立月历复用。所有本人范围都从认证会话派生，客户端不能指定老师；正常／体验／补录核销及设备交互路径不变。`v89` 新增总部老师主页的个人月历只读接口：一次返回指定老师单月的上／下班考勤与四栏日报，允许查看封存老师既有历史。`v88` 在迁移 081 之后把考勤记录中服务端保存的附近地点和具体地址返回给老师本人
与总部打卡详情。旧记录没有地址时继续显示经纬度和地图，不虚构文字地址；地址不
参与权限、人脸或上下班顺序判断。`v87` 把迁移 079 审核通过的补录核销纳入与正常核销相同的老师归属、客户关系、
总部统计和查询口径，并继续由现有 `reviewOrder` 事务完成通过／驳回；待审补录只
出现在总部核销审核队列。正常／体验核销和其他审核流程不变。

`staffAccount` 负责员工会话、总部／门店账号、人员状态、老师体验额度、项目、独立产品、培训资料、审核与总部统计。v98 提供老师工作日报、总部日报追踪、老师／总部考勤只读查询和培训资料权限服务。日报只保留“今日完成事项”，必填、最多 1000 个 Unicode 字符并允许 emoji／特殊符号；老师只能修改上海时间今天的日报，历史永久只读。考勤查询按迁移 078 分别返回同日上班、下班两笔不可变记录和工作时长，总部固定返回姓名、电话、上下班时间、两个详情和工作时长七项；它不接收打卡照片、不做人脸验证。数据库迁移 073、074、084 管理当前日报写入契约，迁移 075 与 078 管理考勤，迁移 086 管理培训资料元数据。v87 增加迁移 079 的补录核销审核、归属和统计口径，v81 的既有老师额度和统计能力保持不变。

## 登录与会话边界

`staffAccount v98` 同时支持现有手机号＋密码登录和微信小程序手机号快捷登录。两种方式必须在 CloudBase 身份源中关联到同一个已有 Auth 用户和同一 UID；业务角色、账号状态和门店范围仍只从该 UID 对应的 PostgreSQL `staff_accounts` 回读。总部老师维度统计只认来源与业务类型都符合矩阵的 `teacher_id`：门店来源限充值、退费、正常核销和审核通过的补录核销，老师来源限该提交账号本人办理的充值、退费、正常核销、审核通过的补录核销和体验核销。历史总部、退役角色、老师错绑或门店体验仍保留在总量、门店和项目统计中，但不会产生老师归属；排名将这些有效事实单独汇总为“未指定老师”，不会计到任何真实老师名下。总部审核与门店精确工单读取采用相同口径；其他历史工单保留但显示“未指定”。

小程序快捷登录流程为：

1. 用户在 `open-type="getPhoneNumber"` 按钮上明确授权，小程序只把当次一次性 `phoneCode` 交给 CloudBase SDK 的 `auth.signInWithPhoneAuth({ phoneCode })`。
2. CloudBase 校验微信身份和手机号，按已验证手机号关联现有 Auth 用户；小程序不自行解密手机号。
3. 取得 CloudBase 会话后，客户端调用无手机号参数的 `{ "action": "session" }`。`staffAccount` 只信任平台认证上下文中的当前 UID，不使用客户端手机号查找账号。
4. UID 未绑定业务账号，或账号／门店／老师已封存时直接拒绝。快捷登录不创建业务账号，不修改 `staff_accounts.auth_uid`，也不得把新 UID 自动改绑到旧员工。

`session` 的公开请求固定为：

```json
{ "action": "session" }
```

不得再传入 `phone`、`role`、`storeId` 或其他身份范围参数。应用代码不记录或自行持久化 `phoneCode`、微信 session key、CloudBase access／refresh token 或密码；CloudBase 登录凭据仅由官方 SDK 管理。登录失败时必须退出 CloudBase 会话并清除本地业务会话。手机号＋密码继续作为应急入口。

## 老师创建与人脸边界

老师只能通过独立 `teacherCreate v9` 创建。创建需要姓名、手机号、初始密码、
老师明确同意以及当场拍摄的正面照片；照片只用于建立考勤专用 1:1 人脸档案，
不参与登录、激活、客户业务、正常核销或体验核销。总部老师主页可调用 `teacherCreate v9`
现场原子替换考勤专用人脸；门店和老师本人无权调用。`staffAccount v98` 已彻底移除旧的业务老师人脸
Saga，不保留旧发布兼容入口，也不读取或写入 `teacher_face_operations`：

- `beginTeacherProvisionWithFace`
- `provisionTeacherWithFace`
- `readTeacherProvisionResult`
- `upsertTeacherFace`
- `reconcileTeacherFaceOperation`
- `getTeacherFaceOperationStatus`

调用这些旧 action 会统一进入“不支持的操作”。`provisionStaff({ role: "teacher" })` 也会在 Auth 查询、用户创建和 SQL 写入之前返回 `TEACHER_CREATE_SERVICE_REQUIRED`。新建老师只能调用 `teacherCreate`。

迁移 051／052 的旧表、函数和历史记录不再是本函数的运行依赖。旧 Saga 的退役
已由迁移 053 完成；该迁移会物理删除旧操作表与六个私有函数，不影响老师及
业务历史。当前联动版本为 `staffAccount v108`／`faceRecognition v146`／
`verificationPhoto v14`／`teacherCreate v9`。

## 保留能力

以下老师相关能力仍由本函数负责，并且与人脸流程彼此独立：

- `listStaff({ role: "teacher" })`：读取老师目录及老师主档状态。
- `setMasterStatus({ teacherId, status })`、`setStaffStatus(...)`：同步封存或激活老师主档、业务账号和 CloudBase 登录状态；老师人脸字段不参与状态判断。
- `getTeacherExperienceEntitlements({ teacherId })`：读取额度配置与完整审计历史；每个活跃配置同时返回当前基础额度、当前可用、上海自然月内不可变充值流水合计、上海自然月内已通过体验核销合计和累计体验。业务累计只统计来源可信、已通过且由该老师本人提交的体验核销，历史异常扣减仍保留在余额和流水中。
- `upsertTeacherExperienceEntitlement(...)`：配置月度额度。
- `deleteTeacherExperienceEntitlement(...)`：封存额度配置，保留历史。
- `rechargeTeacherExperienceEntitlement(...)`：写入独立、不可变的老师体验充值流水。
- `resetTeacherExperienceQuotas()`：总部手动补跑月度重置。
- `getOwnDailyReportMonth`／`getOwnDailyReport`／`saveOwnDailyReport`：仅在职老师按当前 UID 绑定的老师账号读取本人日报；只有上海时间当天可保存，“今日完成事项”必填且最多 1000 个 Unicode 字符，支持 emoji／特殊符号，整份日报通过一个确认动作提交，历史只读且不能删除。总部、门店和客户端传入的人员编号均不能扩大范围。
- `getHqDailyReportTrackingDay`／`getHqDailyReportDetail`：仅总部按日期只读查看当前全部在职老师的完成名单和日报详情；老师主档或账号任一已封存就从名单中排除，且不能凭日报编号绕过状态限制读取详情。接口不接受客户端传入的老师范围，不提供总部代填、修改或删除动作。门店和老师不能调用总部追踪动作。
- `getOwnTeacherWorkMonth({ month })`：仅当前在职老师读取本人指定月份的上／下班考勤和单栏日报；老师与员工编号只取认证会话，不能从客户端扩大范围。它只负责月历查询，不代替现有打卡、人脸验证或日报保存动作。
- `getHqAttendanceTrackingDay({ attendanceDate })`：仅总部按日期把当前在职老师拆成完整打卡、仅上班、仅下班和未打卡四组。只有完整打卡返回工作时长；任一缺失记录都不得伪造时间、详情或工时。
- `saveProductReceiptTemplate(...)`：仅总部保存核销／体验共用说明与充值／退费共用说明；每段最多 1000 个 Unicode 字符，规范化跨平台换行符但不删除显式换行，允许 emoji 和特殊符号。项目 LOGO 继续使用私有对象短时签名直传与鉴权分块回读。
- `listTrainingMaterials`／`getTrainingMaterialAccess`：总部与在职老师只能读取当前已发布资料和 5 分钟临时阅读地址；已下架资料不再返回，门店和已封存老师无权调用。
- `beginTrainingMaterialUpload`／`confirmTrainingMaterialUpload`／`discardTrainingMaterialUpload`／`setTrainingMaterialStatus`：仅总部管理培训 PDF。标题必填，最大 100 MiB，私有对象和数据库记录通过稳定客户端请求编号幂等绑定；确认“删除”后 PDF 和资料记录一起删除，不提供重新发布。旧的仅下架保留文件设计已退役。

老师状态与额度依赖既有 046、048、049、050 数据库能力。目录与历史额度仍可查询。
老师赠送体验核销时，服务端按登录账号绑定老师额度，并只核验和保存所选客户的人脸。

非老师能力包括会话与总部引导、门店建档和账号管理、项目与回执模板、独立产品主档、审核队列、人员密码和状态、总部统计，以及运营身份下线维护。

## 总部多个项目汇总排名（v109）

`getHqDashboard({ mode: "ranking", productIds: [...] })` 支持最多 500 个真实项目 ID，去重后先按所选项目集合过滤已通过业务，再合计四类次数并按所选指标统一排序。空列表代表全部项目；单项列表代表只统计该项目。项目过滤同时覆盖充值、退费、正常／补录核销和体验，分页校正、排名合计和导出分页使用同一范围。响应回显规范化的 `productIds`，客户端需核对后展示，避免旧服务忽略多选而显示全部项目。旧 `productId` 单选请求继续兼容；若同时提供两个字段则必须为一致的单项范围。团队看板仍保留原接口。无数据库迁移，不改变任何项目配置或设备指令。

## 项目与产品边界

`v81` 将两个概念明确分开：

- 既有 `public.products` 与 `listProducts`／`createProduct`／`setProductStatus` 保持接口兼容，但业务名称统一为“项目”。它继续承载充值、退费、正常核销、体验额度、项目 LOGO 和单据模板，项目编号仍为 `PRD...`。
- 新增 `public.retail_products` 与 `listRetailProducts`／`createRetailProduct`／`setRetailProductStatus`，只管理涂抹类／实物产品。页面只录入产品名称，数据库自动生成 `PDT...` 编号；状态只允许 `ACTIVE`／`ARCHIVED`，不提供删除 action，迁移 060 的触发器也会拒绝物理删除。
- 三个独立产品 action 均只允许总部账号调用。产品不会进入项目下拉框、客户余额、核销、体验额度、项目汇总、排名或项目凭证模板；迁移 061 后，活跃产品只可作为充值单第三步的可选赠品主档，赠品不改变库存、项目次数或业务统计。
- 同名产品不能重复新增；封存产品应重新激活原记录。每次状态变化由数据库写入状态历史。
- 迁移 062 后，`reviewRetailProductPurchase` 只允许活跃总部账号审核独立购买单。购买审核与充值／退费审核分开；通过后才由客户主页汇总读取，审核本身不修改项目余额或库存。
- `listRetailProductPurchaseReviews` 为兼容保留名称，但 v81 的总部“产品查询”读取两种来源：`PURCHASE` 来自独立产品购买表，`GIFT` 来自迁移 061 的充值赠品不可变明细。接口接受来源、门店、独立产品、审核状态、姓名、生日、提交日期和完整工单号，返回来源汇总、状态汇总与稳定分页。`GIFT` 行的工单号、状态、提交／审核时间和详情 ID 均取父充值单；客户端必须显示“充值赠送”并进入父 `RC...` 工单，不得另造赠品单。产品购买审核页、购买详情和审核动作必须显式传 `sourceType: "PURCHASE"`，不得把赠品放入第二次审核。

`v81` 的总部排名读取使用严格的三段选择：`dimension` 只允许 `store`／`teacher`，`productId` 留空代表全部项目或传入一个真实项目 ID，`rankingMetric` 只允许 `recharge`／`verification`／`experience`／`refund`。数据库先按日期和项目过滤已通过业务，再按所选业务次数字段降序；当前为 `ACTIVE` 的门店／老师即使范围内四项均为 0 也进入候选集合，已封存门店／老师只有在范围内至少存在一条有效业务时才进入。老师维度对无法可信归属到真实老师的有效业务增加单独“未指定老师”汇总项，因而老师排名合计与同筛选条件的全局业务合计一致，同时不改变任何真实老师的归属。响应回显 `dimension`、`productId`、`rankingMetric` 和该业务的 `rankingTotal`，客户端必须核对回显后才显示排名。旧版按四类合计排序、把项目作为排名对象、遗漏 0 次激活老师、遗漏未归属业务或把 0 次封存主档列入排名的规则已退役。

`v81` 另提供 `getHqDashboard({ mode: "product-summary" })` 的完整项目汇总分页。它以 `public.products` 为主表，因此无业务记录和已封存但仍保留历史的项目也不会从项目目录中消失；四类次数只统计所选日期内已通过的业务。响应每页默认 10 项、最多 500 项，回传 `pageNumber`、`pageSize`、`total`、`totalPages` 和当前页 `rows`。客户端必须逐页展示全部项目，页面底部的四类合计来自同一日期范围的全局总数，不得用当前页小计或旧 Top 10 图表代替。总部看板可以显式传入 `allTime: true` 从最早有效充值／退费／核销／体验记录统计到今天；该模式不得同时传入开始或结束日期。

## 环境变量

必需或按功能使用：

- `BOOTSTRAP_HQ_UID`：首个总部管理员的 CloudBase UID。
- `CLOUDBASE_ENV_ID` 或 `TCB_ENV`：CloudBase 环境。
- `CLOUDBASE_APIKEY`（兼容 `CLOUDBASE_SERVICE_ROLE_KEY`）：服务端用户管理和项目模板私有存储。
- `PRODUCT_TEMPLATE_BUCKET_ID`：项目模板私有桶；默认 `product-templates`。
- `TRAINING_MATERIAL_BUCKET_ID`：培训 PDF 私有桶；默认 `training-materials`。

`staffAccount` 不需要 `FACE_SECRET_ID`、`FACE_SECRET_KEY`、`FACE_GROUP_ID` 或老师照片桶配置。

微信小程序快捷登录也不为 `staffAccount` 新增 AppSecret 或自定义登录私钥环境变量。微信小程序 AppSecret 只配置在 CloudBase 身份源的服务端设置中，不得进入小程序、云函数环境变量、README、ZIP、日志或截图。

## 审核通知发送（v108；队列自v106引入）

096创建私有发送状态与outbox，默认关闭；只为启用后新提交、且该类已选择接收的在职总部生成通知。不回填历史积压，不读取客户／工单备注进入短信。四模板：产品2769941、充值2769944、退费2769946、补录核销2769949；签名内容固定“广州露思卓儿科技”。复用现有短信应用1401179904，不改登录验证码配置；正式启用前必须核对该应用的频控满足实际通知量。

每分钟可信平台Timer最多串行处理5笔，单次SDK网络请求5秒；发送前重查申请状态、在职总部、四类开关及绑定手机。仅使用SCF执行角色的短期 `TENCENTCLOUD_SECRETID`／`TENCENTCLOUD_SECRETKEY`／`TENCENTCLOUD_SESSIONTOKEN`，不新增长期密钥，不打印凭据、手机号或原始SDK错误。执行角色需 `sms:SendSms` 最小权限；没有权限时不能以本地账号凭据替代。

唯一键、数据库锁及租约保护并发；发出前持久写入SENDING，确认腾讯云单收件回执后记ACCEPTED（仅平台受理，不等于手机送达）。网络超时、异常回执或中断记UNKNOWN，不自动重发；确定拒绝记REJECTED。尚未发出的过期租约可恢复，过期、已审核、封存、关掉该类或换手机号的任务取消。通知失败不改变工单审核、扣次或余额；不增加客户端发送action，不使用SessionContext充当平台幂等键。

历史v107按腾讯云驳回建议，将原签名申请733011由“露思卓儿”改为“广州露思卓儿科技”；四正文模板ID不变。原申请重新待审，未批准及报备可用前保持发送关闭。

`health.reviewSmsDeliveryReady`只表示数据库开关与运行时短期凭据齐全；签名／运营商报备、发送权限、频控和实际送达必须另行验收后才启用。096首次执行后该值必须为false。现有Web／小程序四类设置接口兼容，无需发布客户端。

## 月度额度 Timer

本函数保留老师体验额度月度重置 Timer，并新增独立 `send-hq-review-sms` 每分钟发送队列 Timer；未启用发送时不得补发历史业务。旧的 `reconcile-teacher-face-operations` Timer 已退役。本轮不改任何触发器设置；如未来重新配置，必须一次保留下列两个Timer，不得用单Timer列表覆盖。

```json
{
  "triggers": [
    {
      "name": "reset-teacher-experience-quotas-monthly",
      "type": "timer",
      "config": "0 0 0 1 * * *",
      "enable": true
    },
    {
      "name": "send-hq-review-sms",
      "type": "timer",
      "config": "0 * * * * * *",
      "enable": true
    }
  ]
}
```

控制台时区选择 `Asia/Shanghai`。函数只接受平台 Timer 事件，并校验 `TRIGGER_SRC=timer`、函数名、触发器名、事件时间及无终端用户 UID；普通客户端不能伪造月度重置。

## 部署与验收

本版本上传包文件名必须为 `staffAccount-v118.zip`。ZIP 根目录直接包含：

```text
index.js
distributor-accounts.js
teacher-profile.js
store-subaccount-profile.js
store-profile.js
store-subaccounts.js
teacher-team.js
teacher-team-dashboard.js
hq-review-sms.js
review-sms-sender.js
timer-guard-diagnostics.js
package-lock.json
package.json
README.md
```

不得在 ZIP 中再套 `staffAccount/` 目录。本包包含已核验的线上依赖目录 `node_modules/`，按独立目录上传并关闭云端重新安装依赖；交付前必须回读 ZIP 根目录的 `README.md`，确认其显示当前版本 `v118`，并确认 ZIP 内 `index.js` 的运行时版本同样为 `v118`。

历史首次升级切换顺序（2026-11-28 v108诊断包不重跑以下SQL、不重发其他函数或客户端）：

1. 在 CloudBase 身份源中配置类型 `WX_MICRO_APP` 并绑定正确小程序 AppID；设置 `On=TRUE`、`AutoSignUpWithProviderUser=FALSE`、`AutoSignInWhenPhoneNumberMatch=TRUE`、`TransparentMode=FALSE`、`ReuseUserId=FALSE`，同时保留现有手机号＋密码登录方式及原 UID。2026-12-17 起陌生手机号不得自动建立 Auth 身份，旧的允许自动注册 Auth、仅拒绝业务会话的配置已退役。业务会话仍只认既有 UID 映射，未绑定身份必须拒绝；发布前从仓库根执行只读 `node scripts/check-auth-login-policy.cjs --live`。此为外部身份源配置修正，staffAccount 运行代码及版本未变。
2. 核对既有迁移 060—090 已执行，不重复执行历史破坏性迁移。完整备份后执行并验收 [091 组长迁移](../../database/cloudbase-console/091-README.md)，再部署 v107。091 不删除或改写现有人员及业务记录，也不自动任命任何老师。既有培训私有桶 `training-materials` 保持原配置。打包上传 `staffAccount-v111.zip`，使用 Node.js 20，保留上述环境变量和已登录非匿名用户安全规则。v81 的精确充值工单详情和统一产品查询继续读取 061 中不可变的赠品明细，并通过 062 的独立函数审核产品购买单。
3. 联动部署 `customerRating v10`，保留 `verificationPhoto v14`、`teacherCreate v9` 及其私有桶、密钥和定时任务；本轮客户运营补充包含组长本人，并新增组长专用评价只读接口；照片与老师创建函数无需重复部署。`staffAccount v107` 不签发或写入客户评价。
4. 删除 `staffAccount` 上的旧人脸补偿 Timer，只保留月度额度 Timer。
5. 部署后先调用 `{ "action": "health" }`，确认版本和配置就绪；再分别用现有已登录会话和微信手机号授权后的会话调用无参数 `{ "action": "session" }`，确认返回的 UID、角色和门店与旧密码账号完全一致。
6. `staffAccount v107`、`faceRecognition v146`、`verificationPhoto v14` 和 `teacherCreate v9` 验收通过后才发布依赖新后端契约的小程序；不得先发布依赖培训资料、日报、考勤、老师创建、照片 5 MiB 边界或无参数 `session` 的客户端。v130 → v133 的高清读取兼容客户端放宽本地图片字节／尺寸校验，并明确用旧服务端已有 original=true 参数首屏读取原图；与旧服务端兼容，应先让实际使用者更新，再完整备份执行 089 并更新考勤函数。不会引入新 action，也不因矩阵变更重复部署本函数。

健康检查必须返回：

```json
{
  "ok": true,
  "version": "v118",
  "managerNodeInstalled": true,
  "teacherExperienceResetTimerTriggerName": "reset-teacher-experience-quotas-monthly",
  "teacherCreationService": "teacherCreate"
}
```

健康响应中不再出现老师 Saga、Auth 创建回执、同请求恢复、051／052 租约或人脸补偿 Timer 字段。

密码继续遵循 CloudBase 规则：8–32 位，且大写、小写、数字、特殊字符四类中至少包含三类。业务角色只从 PostgreSQL `staff_accounts` 解析，不写入 CloudBase 用户描述 JSON。
