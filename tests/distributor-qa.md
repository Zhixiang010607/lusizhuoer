# 品牌商安全与原生验收

全部操作只使用合成资料；不调用生产业务／Auth接口。先完整跑 `node --test tests/*.test.js`，不要降低断言来消除失败。

## SQL与API

`verify-distributor-scope-db.cjs` 接收本机 `pg` 模块路径；只接受回环127.0.0.1及55486／55487／55488三个命名验收端口、专用audit身份和新建的distributor_fixture_*数据库，完成后删除该合成数据库。不可改成生产连接串。需先启动独立空PostgreSQL测试集群，测试会按需建立anon／authenticated／service_role全局测试角色。

```sh
node tests/verify-distributor-scope-db.cjs /absolute/path/to/pg
```

默认夹具与当前线上一致：没有access_roles，staff_code非空且唯一，原编号触发器只支持既有角色。另用LEGACY_ACCESS_ROLES=1重跑兼容旧表；覆盖DLR999到1000。

它使用真实SQL109、真实品牌商管理代码和只读入口代码，业务读取以实际service_role权限执行，外部Auth／存储返回合成结果。原核销并发用 `critical-concurrency-postgres.check.cjs` 在另一个全新回环集群验证，不复用有数据的集群；其他隔离SQL脚本用本机PGlite。运行证据保存在私有目录，不能提交生产资料。

## 原生微信模拟器

需本机官方微信开发者工具及miniprogram-automator。准备脚本只允许写`.codex-private`下的隔离副本，拒绝覆盖无QA哨兵的目录；不改原客户端或用户project.config。副本的Auth、session及业务API由仓库中的合成桩替代，未知操作直接失败，禁止上传此副本。

```sh
python3 tests/prepare-distributor-native-fixture.py
node tests/launch-distributor-native.cjs /absolute/path/to/miniprogram-automator .codex-private/distributor-native-qa
node tests/verify-distributor-native.cjs /absolute/path/to/miniprogram-automator
```

若9551已有隔离验收会话，先确认是本次QA副本，再直接执行验证；不要并行启动第二份控制同一模拟器。验收脚本还会检查专用qaFixtureName与customerPhotoQA标志，普通项目会在任何页面操作前拒绝。旧自动化SDK与现行开发工具的版本检查采用已验证的兼容处理；它不绕过TLS、认证或业务权限。

每次从开发工具切换机型后再运行脚本，串行覆盖320×568、390×844、430×932、768×1024、834×1112、1024×1366，以及三个iPad横屏1024×768、1112×834、1366×1024。输出在`.codex-private/distributor-native-results/`，包含截图和几何数据：目录／查询、创建、资料、编辑、改密、分配、名下门店、空数据、错误、待核对、总览、排名。

不仅检查无溢出，还检查标题动作右边缘、满行按钮两侧边缘、分页滚动、真实成功数据、组件样式警告、脚本异常及下拉箭头中心。`--read-final`只复验已全面测过的总览／排名，不能代替首次全页验证。业务API真实性和多连接并发仍以独立SQL/API测试为准，不能用页面桩代替后端测试。


## 客户端调用规则验收

在目标环境只读导出 `DescribeSecurityRule` 的 `FUNCTION` 配置，将原始响应放在私有目录。运行 `node tests/check-distributor-invoke.cjs <私有响应文件>` 核对品牌商查询函数、默认拒绝和非匿名登录条件。不要提交原始配置、账号或日志。

单独记录已登录品牌商从小程序发起的读取。网关通过后还应确认页面能加载名下门店及汇总，未分配时保持空结果。缺少实际回执时标记未验证，不能用管理员直接调用或健康检查替代。
