# 当前云函数部署联动

本文件与current-cloud-versions.json是当前跨函数部署基线；各旧ZIP内README的日期矩阵是该包发布时的历史快照，不为更新矩阵而重新上传未变更函数。

staffAccount v112；faceRecognition v151；verificationPhoto v15（共享实现v14）；customerRating v11；teacherCreate v11。

本轮完整备份并执行105—107组合迁移（照片完成回执、项目更名、免拍照体验），再只原地部署faceRecognition v151，保留运行配置，核验health和回下载后上传0.3.85。客户照片可选建档及主页统一拍照补录／替换；旧人脸与照片保留，历史工单不改。正常刷脸、BLE与一次性授权不变；新体验不拍照，设备状态2后由107事务扣老师额度并落单；其他四个函数不重传。开发上传、审核及正式发布分别核验。目标rusizhuoer-d9gbcsgym07651694，AppID wxb053c1bd6c684d8b；0.3.79与0.3.83完整回退基线保持。
