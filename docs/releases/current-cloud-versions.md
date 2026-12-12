# 当前云函数部署联动

本文件与current-cloud-versions.json是当前跨函数部署基线；各旧ZIP内README的日期矩阵是该包发布时的历史快照，不为更新矩阵而重新上传未变更函数。

交付目标：staffAccount v114；distributorPortal v1；faceRecognition v152；verificationPhoto v15（共享实现v14）；customerRating v11；teacherCreate v11。

新增经销商只读门店范围及总部区域管理。先通过生产备份门禁执行SQL109并独立验证，再部署staffAccount v114与新增distributorPortal v1，分别检查health、回下载源码和配置，再上传小程序。其余四个函数不重传。SQL109、云函数和小程序当前尚未执行／部署／上传；本文件列的是准备交付的版本契约，不是生产发布回执。不得把源码push当成上线。照片／免拍照体验105—107及108已执行，禁止重跑。目标环境与AppID沿用原配置，完整回退基线保留。

独立并发修复SQL108已按用户确认，经新的完整备份门禁执行并只读核对；仅调整107最终事务的锁顺序，接口与扣次规则不变。见database/cloudbase-console/108-README.md及108-verification.json。它不要求重传任何云函数，旧照片迁移105—107仍禁止重复执行。
