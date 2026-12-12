# 当前云函数部署联动

本文件与current-cloud-versions.json是当前跨函数部署基线；各旧ZIP内README的日期矩阵是该包发布时的历史快照，不为更新矩阵而重新上传未变更函数。

交付目标：staffAccount v114；distributorPortal v1；faceRecognition v153；verificationPhoto v15（共享实现v14）；customerRating v11；teacherCreate v11。

新增经销商只读门店范围及总部区域管理。先通过生产备份门禁执行SQL109并独立验证，再部署staffAccount v114与新增distributorPortal v1，分别检查health、回下载源码和配置，再上传小程序。其余四个函数不重传。SQL109已于2026-12-12经新的完整备份门禁执行并独立核验；staffAccount v114／distributorPortal v1已部署、health及回下载代码／配置核对。小程序0.3.89于悉尼18:47:07取得官方开发上传最终回执，未独立确认体验版切换、未提审或正式发布。部署证据见distributor-2026-12-12-verification.json及miniprogram-app/releases/0.3.89-verification.json。不得把源码push当成上线。照片／免拍照体验105—107及108已执行，禁止重跑。目标环境与AppID沿用原配置，完整回退基线保留。

独立并发修复SQL108已按用户确认，经新的完整备份门禁执行并只读核对；仅调整107最终事务的锁顺序，接口与扣次规则不变。见database/cloudbase-console/108-README.md及108-verification.json。它不要求重传任何云函数，旧照片迁移105—107仍禁止重复执行。


当前新增候选：任意两字母设备编号兼容。仅SQL110、faceRecognition v153及小程序0.3.90有新部署范围；SQL110先经完整备份门禁并独立验证，核验新函数及原配置后再上传客户端。该候选尚未执行／部署／上传；上文0.3.89经销商发布记录是已完成历史，不能把它作为v153的部署回执。其他函数和105—109均不重传／重跑。
