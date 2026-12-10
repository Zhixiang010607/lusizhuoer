# 当前云函数部署联动

本文件与current-cloud-versions.json是当前跨函数部署基线；各旧ZIP内README的日期矩阵是该包发布时的历史快照，不为更新矩阵而重新上传未变更函数。

staffAccount v112；faceRecognition v148；verificationPhoto v15（共享实现v14）；customerRating v11；teacherCreate v11。

本轮先通过新的全库备份门禁执行并只读验收104-01-store-subaccount-profile-edit.sql，再只原地部署staffAccount v112；保留运行配置和两个Timer。其余四个函数保持已有线上版本，不重传。101—103已执行，不重复。最后上传小程序0.3.78，开发版上传、审核及正式发布分别核验。生产目标为rusizhuoer-d9gbcsgym07651694，AppID为wxb053c1bd6c684d8b。
