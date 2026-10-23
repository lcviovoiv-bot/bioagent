# WorkBuddy-4 / WB-BILLING-06：账务修正与增量迁移集成

签发 2026-10-23；V2.9。状态 assigned_awaiting_ack，不表示已经运行。

上包 PR #225，head `0007049e31602f94b88a6e20cab17a2e11db2aff`，登记待审，未声明验收通过。

新分支 `workbuddy/bioagent-billing-main-integration-20261023`；冻结代码起点 `2cf55633708cf5b1fd02153eb925ddd8cded4779`；PR 目标 `main`。

## 范围与验收

1. 将 #212 head 25654689bc30f3993f7b122ed36081dfac9e04ac 中资源快照/调用链修正按所列文件移植到 main；先读整个 PR diff，不只读最新 commit。不合旧计划、workflow 和 #211 历史。
2. 本包为唯一 schema 写入者：只允许 #212 已定义的两个 immutable reservation resource snapshot 列及必要增量 SQL，禁止顺手新增通知/coupon 等模型。
3. 先阅读 #212 失败 CI；旧审计迁移错误分类须兼容，不让 reservation 错误短语替换 audit enforcement。旧迁移与新增迁移一起回归。
4. 校验 SQLite typeof/正安全整数/不可变约束、旧 null 行关闭、并发 reserve、重试和 rollback。真实 approval POST 覆盖成功/失败/取消/funding_unknown，不在调用后手写目标状态。
5. 隔离库验证额度、冻结、关闭和账本守恒及 sentinel 不变；保留真实 Go 权威未验证边界。不碰 wallet/runtime billing/store/approve route，必要共享改动交主控。禁止生产 SQL/真实资金动作。

## 独占文件

- `src/lib/organizations/usage.ts`
- `src/lib/organizations/reservation-schema.ts`
- `src/lib/organizations/usage-errors.ts`
- `prisma/schema.prisma`
- `prisma/sql/20261023_organization_reservation_resources.sql`
- `scripts/apply-biomni-schema.py`
- `tests/organization-usage.test.ts`
- `tests/organization-billing-integration.test.ts`
- `tests/organization-runtime-billing-chain.test.ts`
- `tests/organization-runtime-approval-chain.test.ts`
- `tests/test_organization_reservation_migration.py`
- `docs/biomni-rebuild/evidence/wave4-20261023/workbuddy-4/`

## 执行与交付

先读仓库 AGENTS、相关已安装 Next 文档及最新 39 号启动令。不得自动下载依赖、字体或运行时；不得操作生产数据库、支付、HPC 或实际模型付费调用。不能覆盖其他执行者改动。15 号台账由主控唯一写入。

回执：owner / task / branch / 完整 base SHA / 独占文件确认 / 依赖；主控登记后执行。每个身份同一时间只写一个任务，上一包审查发现问题先修，不把缺陷修正混入新功能。

交付独立 draft PR、完整 head SHA、文件清单、可复跑命令、逐项结果及未验证项。测试使用已安装工具与私有临时库，数据库 URL 在 import singleton 前设置；保留原库 sentinel。没有浏览器/真实 Linux/真实科学输入就明确未验证。不得把单元测试或 CI 全绿等同科学或生产闭环。

使用独立工作树和绝对临时数据库。Prisma Client 生成目录必须独立，不得改写其他工作树共用的 node_modules 或生成客户端；不能隔离时停止该生成步骤并回报。
主控须在 WB3+WB4 组合 SHA 重跑旧审计迁移、资源额度迁移与真实审批故障链；分别通过不能代替组合验证。
