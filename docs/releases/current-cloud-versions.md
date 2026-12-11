# 当前云函数部署联动

本文件与current-cloud-versions.json是当前跨函数部署基线；各旧ZIP内README的日期矩阵是该包发布时的历史快照，不为更新矩阵而重新上传未变更函数。

staffAccount v112；faceRecognition v150；verificationPhoto v15（共享实现v14）；customerRating v11；teacherCreate v11。

本轮只原地部署faceRecognition v150，保留运行配置，核验health及回下载代码后上传0.3.83。新增精确核销工单机器编号只读查询，复用既有工单权限，只读取FINALIZED授权与正常／体验核销单的关联；蓝牙、刷脸、签发授权、扣次及工单生成不变。无SQL，其他四个函数不重传。开发版上传、审核及正式发布分别核验。生产目标为rusizhuoer-d9gbcsgym07651694，AppID为wxb053c1bd6c684d8b。旧0.3.79完整回退基线保持。
