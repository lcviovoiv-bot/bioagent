# BioAgent 后台候选实现与界面验收

所有预览使用独立本地 SQLite 合成数据；24条任务记录只是UI fixture，没有执行分析、真实扣费或生产部署。测试数据库不入库，登录凭据不入库。

新增`/admin`工作区，保持R50/R51可证实的28个路由身份及六组导航。17个入口提供现有数据库/目录的真实读取或部分管理能力；11个入口明确显示缺失的持久数据/服务。不是28项业务完整验收。原`/ops/biomni`重定向到新后台，原客户运维入口保留。未取得Biomni私有后台截图，不能宣称像素还原。

全局super门禁在服务端执行；全局后台不放宽为组织成员可读。列表使用显式字段白名单，排除电话、认证字段、prompt、工具参数/结果、配置值及产物存储路径。每次读取写审计，审计故障503。401/403清空整页受保护数据、两张表单和侧栏身份，旧请求不能覆盖失效后的状态。

配置发布复用原版本化API，expectedVersion与同载荷重试ID保持；刷新列表不丢另一面板草稿。组织创建遇unknown先核对，不盲目重复提交。金额源值为整数分，界面显示人民币元；null日额度显示“不设上限”，未知金额显示“—”。趋势按UTC日期，累计指标和当前页统计分别注明。

用户提供的Codex浅色截图取色：画布`#FFFFFF`、侧栏`#F9FCFC`、左轨`#EEF5F5`。前台工作台、旧ops及新后台共用变量。暗色保留既有行为。

验证详见`validation.json`、`tests.log`、`isolation.log`、`http-results.json`和`build.log`：

- 后台17项定向测试通过；8项哨兵测试与前述批次重叠，不相加；继承DB字节和文件集不变。
- 28个页面及对应API均200，检查noindex/private-no-store；11项缺失能力不伪造统计数据。
- 浏览器验证登录、用户搜索/详情、配置发布、兄弟表单草稿保留、权限撤销、390px移动导航与无横向溢出。
- `next build --webpack`通过。新后台与前台截图取自生产构建的本地预览；`dashboard-codex-background.png`、`workbench-codex-background.png`为最终配色。其余截图是配色修改前的交互证据。
- 构建阻断修复独立提交：绘图脚本从应用根定位，与既有child worker路径约定一致；加入文件追踪。3项合成绘图回归通过，137个trace含脚本。保留既有`createRequire`构建警告；运行时cwd仍须为应用根。
- ESLint无error；绘图模块有两项既有unused变量warning。生产构建包含TypeScript检查。

本轮未验证真实Go钱包、Linux OS隔离、参考库实际挂载、A1完整工具循环或科研数值正确性；它们继续按冻结计划推进。

最新CI发现旧组织fixture的手机号按Date.now生成，快速插入会碰撞，使Go会话用户数量断言偶发失败。改为按fixture/用户序号生成唯一手机号，保持原鉴权断言不变；组织API/审计schema共13项回归通过，日志见`organization-fixture-regression.log`。
