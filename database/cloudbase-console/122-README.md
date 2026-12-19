# 122 培训视频

本次仅为小程序培训学习增加视频。网页和老版本继续默认查询 PDF。此前的 086、087 不要重跑。SQL 122 不更新任何已有资料、账号或交易记录。

## 执行顺序

1. 只读运行 [122-preview.sql](122-preview.sql)。核对目标环境、资料总数、087 删除函数和原私有 PDF 桶。首次执行时应无同名视频桶、对象或视频记录。如存在，先确认归属和配置。
2. 完成项目生产备份门禁。用 `scripts/cloudbase-pg-change.js` 备份所有 public 基表和序列并验证清单。出现任何行数差异就停止。通过同一个门禁执行 [122-01-training-videos.sql](122-01-training-videos.sql)。保持原有 PDF 桶 100 MiB，单独创建私有视频桶 500 MiB，不授权匿名或普通登录用户直接读写。遇到不兼容同名桶会回滚。
3. 独立只读运行 [122-readonly-verify.sql](122-readonly-verify.sql)。前五项应全为 true。核对资料总数，若期间有业务增删需单独对账。保留备份及私有回执。
4. 单独部署 staffAccount v121 并比对下载代码、运行版本和原配置。保留现有 IM、短信和定时器状态。其他函数无需部署。已发布视频后不可直接回滚到不区分资料类型的旧函数。
5. 将 `miniprogram-app/hosting/training-picker/` 的两个文件单独发布到静态托管 `training-picker/`，使用独立目录及 `--safe --verify`，逐字节回读。确认 `https://lusizhuoer.com` 在微信小程序业务域名内，并验证私有存储网关的 request、downloadFile、视频播放及 H5 跨域 PUT。不得将存储桶改为公开。确认环境支持 [CloudBase 签名分片上传](https://docs.cloudbase.net/storage/pg/tus-upload) 以及微信的原生 PATCH、HEAD 和响应头回传。生产网关对分片 POST 加方法覆盖头返回 404，禁止用它替代 PATCH。无需额外定时器或开通收费服务。
6. 上传微信开发版前按项目流程做预检，最终以上传回执为准。真机分别验证聊天 PDF、系统「文件」选取、相册 MP4 和 MOV、断网恢复、切换身份与长视频播放。短时链接过期或设备无法解码时需重新打开或更换视频，未接入转码。老师只可查看已发布内容。门店、门店子账号、品牌商、封存老师不可见。
