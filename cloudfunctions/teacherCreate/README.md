2026-12-12 最新候选联动：faceRecognition v153与小程序0.3.90新增任意两字母设备编号兼容，先备份门禁执行并验收SQL110，再只部署faceRecognition v153及上传客户端。本函数运行代码／版本保持，不重传；下方旧矩阵是历史记录。

2026-12-12 当前联动：`faceRecognition v151`支持客户照片可选建档、主页拍照更新与免拍照体验。完整备份并执行、验收105—107组合事务后只部署faceRecognition，核验后上传0.3.85；本函数运行代码与版本不变。旧日期联动说明为历史记录。

2026-12-11 当前联动：`faceRecognition v150`新增核销工单机器编号只读查询；只部署该函数并验收，再上传0.3.83。其他函数及业务链路不重传，无SQL。下文旧日期矩阵为历史记录。

# teacherCreate v11

2026-12-11 单笔核销次数上限调整：当前联动为 `faceRecognition v149`、`staffAccount v112`、`teacherCreate v11`、`verificationPhoto v15`（sharedVersion v14）、`customerRating v11`。只部署faceRecognition v149并核验，再上传以0.3.79为底稿的0.3.81；不执行SQL、不重传其他函数。新正常／体验资格、补录申请及新设备授权只允许1—9次；历史记录、既有设备回执恢复、扣次及工单生成保持原逻辑。以下旧日期版本及迁移步骤仅为历史记录，不据此重跑。

2026-12-10 当前版本联动：`teacherCreate v11`、`faceRecognition v148`、`staffAccount v111`、`verificationPhoto v15`、`customerRating v11`。门店子账号数量不限；先按完整备份门禁执行并验收迁移102，再依次部署上述四个有运行代码变化的函数，最后更新小程序。teacherCreate不重新部署。以下旧日期和版本为历史记录。
迁移100及权限收紧已执行，勿重复运行。本次仅部署并回下载核验 teacherCreate v11，再上传客户端；faceRecognition v147和其他函数不重传，无新增SQL。源码ZIP不代表线上已部署。

v11修复真实SDK返回相对照片签名地址的兼容，只允许当前环境、精确私有桶和原照片对象的HTTPS短链接，保留签名字节。照片不可读仍返回真实已录入状态；权限失败不能降级为未录入。

## 当前规则

- 活跃总部用 createTeacherAccount 创建老师，只填姓名、手机号、初始密码和请求编号；Auth、员工账号、老师主档完整回读后即可登录，不要求人脸。
- recoverTeacherAccountCreation 只恢复同总部、同请求、同手机号的 Auth 与主档；未知归属不清理。旧 createTeacher / recoverTeacherCreation 保留旧客户端兼容，不恢复已退役 Saga。
- 老师用 saveOwnTeacherFace 首次录入或更新本人；getTeacherFaceProfile 仅本人和活跃总部可读取私有照片，其他老师、门店和小组长无权读取。总部 replaceTeacherAttendanceFace 保留现场录入／更新，封存对象不能写。
- 录入需明确授权、现场照片、原单人脸／质量／按配置活体检查。档案与不可变完成凭证同事务提交；幂等回读、并发冲突和不确定结果均保留原档案及历史照片。只清理本次尚未尝试数据库提交的未完成资源。
- 私有照片临时链接120秒；不返回永久引用，不记录图片、密钥或签名URL。与顾客档案、核销、额度、BLE完全分开。
- faceRecognition v147 和迁移100只恢复“先录脸再打卡”前置；每日打卡仍为定位、现场照片和留存同意，不做1:1比对。
- 交付 deployments/teacherCreate-v11.zip，根 README、package与health必须一致；生产部署及验收状态见本次发布记录。

## 历史接口与配置说明

下文涉及“总部创建必须录脸”与“仅总部可替换”的旧规则只适用于旧 createTeacher 兼容接口，新客户端按上文执行。


## 动作

- `health`：返回 `teacher-create-v11`、动作列表和环境配置状态。
- `createTeacher`：一次完成考勤照片校验、人脸档案、ACTIVE 登录账号和 ACTIVE 老师主档。
- `recoverTeacherCreation`：仅总部用于恢复同一未完成请求；已完整成功则回读成功，未形成业务主档则清理可证明属于该请求的残留。
- `replaceTeacherAttendanceFace`：仅活跃总部为活跃老师现场替换考勤专用人脸；必须有明确授权和前置摄像头照片。

## 调用权限

在现有 CloudBase 云函数安全规则中合并以下条目；不要覆盖顶层 `*` 或其他函数：

```json
"teacherCreate": {
  "invoke": "auth.loginType != 'ANONYMOUS' && auth != null"
}
```

函数内部还会按当前 UID 回读 PostgreSQL，只有活跃总部账号可以执行创建。

## 必需环境变量

- `CLOUDBASE_ENV_ID` 或 `TCB_ENV`
- `CLOUDBASE_APIKEY`（兼容 `CLOUDBASE_SERVICE_ROLE_KEY`）
- `FACE_SECRET_ID`
- `FACE_SECRET_KEY`
- `FACE_GROUP_ID`
- `CUSTOMER_PHOTO_BUCKET_ID`（可省略，默认 `customer-photos`）

照片质量、活体和角度阈值与客户建档共用 `FACE_QUALITY_THRESHOLD`、
`FACE_LIVENESS_ENABLED`、`FACE_LIVENESS_THRESHOLD`、`FACE_MAX_YAW`、
`FACE_MAX_PITCH`、`FACE_MAX_ROLL`。建议超时 **90 秒**、内存 **256 MB** 或以上，
不要配置 Timer。

上传包必须命名为 `teacherCreate-v11.zip`，并在交付前回读 ZIP 根目录 README 和
`index.js`，确认公开版本均为 v11。
