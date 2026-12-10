# 客户建立、充值与核销图解使用指南

2026-12-10 编写，共 12 页。生成文件位于
`output/pdf/lusizhuoer-customer-operations-guide.pdf`。

本指南是培训文档，不包含系统代码、数据或权限变更。页面图按当前
小程序字段、按钮和配色绘制，逐页标注为圈注示意，并非真实客户或
生产操作截图；所有人物、生日、次数与门店均为示例，不使用照片。

## 四条路径

1. 同意录脸、愿意充值：客户本人建档，客户充值并经总部审核通过，正常核销。
2. 同意录脸、只体验：客户本人建档，登录老师办理体验核销。
3. 不愿本次扫脸、愿意充值：本聊天明确指定的双档案操作方案；老师用自己的姓名、
   生日和人脸建立本人客户档案，选择该档案办理体验开机，扣当前登录老师体验额度。
   服务后切换到真实客户已有档案提交补录，审核通过后扣客户购买次数。
4. 不愿录脸、只体验：使用老师本人客户档案办理体验，客户栏记录老师本人，
   不会生成真实受服务人的客户档案或个人体验记录。

第 3、4 条按用户本次进一步澄清整理，不把“客户姓名＋老师脸”作为建档做法。
此文档不把该方案描述为新增的系统代办模式，也不声称两笔工单自动关联。
体验与补录各自遵循现有扣次规则；补录不返还体验额度，两笔可能分别计入统计。
如果新客户从未建档且完全拒绝录入人脸，现有系统不能完成其真实客户建档、充值
及补录；文档明确保留该限制，未伪造无脸建档功能。

## 核对依据

- `PROJECT_CONTEXT.md` 第 3、4、5、7、9、9.1、10 节及第 2 节现行 BLE 主链路。
- 小程序 `pages/customer-create/`、`pages/recharge/`、`pages/verification/`。
- 小程序 `components/customer-picker/`、`components/store-search/`、
  `components/camera-capture/`。
- 本聊天 2026-12-10 关于老师使用其本人完整资料建立独立客户档案的澄清。

人脸先按所选客户档案做 1:1 比对；正常核销扣客户购买余额，体验扣当前登录老师
对应项目额度；人脸通过建立 90 秒设备资格，不在此时扣次，设备确认启动并成功
落单后核对结果。补录提交待审，不扫脸、不签发开机授权，通过才扣客户余额。

## 重建与检查

使用包含 ReportLab 的 Python 运行：

```sh
python3 docs/guides/build_customer_operations_guide.py
pdftoppm -r 110 -png output/pdf/lusizhuoer-customer-operations-guide.pdf tmp/pdfs/customer-operations-guide/page
```

默认使用 macOS 自带 STHeiti Light、Medium 字体并嵌入子集。
其他系统可传入 `--regular-font` 和 `--bold-font` 指定包含中文的 TrueType 字体。
生成过程不联网，不访问数据库、相机、身份服务或设备。
