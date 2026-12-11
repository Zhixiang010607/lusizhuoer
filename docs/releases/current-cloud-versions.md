# 当前云函数部署联动

本文件与current-cloud-versions.json是当前跨函数部署基线；各旧ZIP内README的日期矩阵是该包发布时的历史快照，不为更新矩阵而重新上传未变更函数。

staffAccount v112；faceRecognition v149；verificationPhoto v15（共享实现v14）；customerRating v11；teacherCreate v11。

本轮只原地部署faceRecognition v149，保留运行配置，核验health及回下载代码后上传以0.3.79为底稿的0.3.81。单笔新正常／体验／补录核销与新授权限制为1—9；历史及旧设备结果恢复保持。核销客户姓名查询增加可选部分匹配，原精确接口默认行为保持；客户主页累计次数显示复用现有统计。无新SQL，不重跑100—104，其他四个函数不重传。开发版上传、审核及正式发布分别核验。生产目标为rusizhuoer-d9gbcsgym07651694，AppID为wxb053c1bd6c684d8b。旧0.3.79完整回退基线保持。
