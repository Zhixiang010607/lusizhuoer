# 当前云函数部署联动

本文件与current-cloud-versions.json是当前跨函数部署基线；各旧ZIP内README的日期矩阵是该包发布时的历史快照，不为更新矩阵而重新上传未变更函数。

staffAccount v113；faceRecognition v152；verificationPhoto v15（共享实现v14）；customerRating v11；teacherCreate v11。

本轮原地部署staffAccount v113及faceRecognition v152并验证health、回下载代码及原配置，随后上传0.3.86；新增门店本店产品查询，其余三个函数不重传；faceRecognition仅增补照片状态元数据，BLE和扣次不变。照片后补／免拍照体验的105—107已在0.3.85执行，禁止重复执行。开发上传、审核、正式发布分别核验。目标rusizhuoer-d9gbcsgym07651694，AppID wxb053c1bd6c684d8b；旧完整回退基线保留。

独立并发修复SQL108已按用户确认，经新的完整备份门禁执行并只读核对；仅调整107最终事务的锁顺序，接口与扣次规则不变。见database/cloudbase-console/108-README.md及108-verification.json。它不要求重传任何云函数，旧照片迁移105—107仍禁止重复执行。
