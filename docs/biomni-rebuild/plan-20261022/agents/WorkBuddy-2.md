# WorkBuddy-2 — WB-ADMIN-02

管理后台真实查询、范围与指标口径收口。

先读 [33总令](../33_六线并行与BiomniUI迁移.md) 和 [32对话协议](../32_动态对话改造启动令.md)。本任务不是独自在代码库作业，不回退别人的修改。

- owner: WorkBuddy-2
- branch: `workbuddy/bioagent-admin-data-20261023`
- base SHA: `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`
- PR base: `codex/bioagent-dialogue-foundation-20261023`
- 新工作树建议: `D:/Bioserver/agent-worktrees/workbuddy-2`；已有1号原工作树继续使用并回执真实路径。
- 申领/运行状态唯一来源: [15](../15_主控审查与派工.json)，配置文档不是开工证明。

## 独占文件

- `src/lib/ops/biomni/console-data.ts`
- `src/lib/ops/biomni/console-types.ts`
- `src/lib/ops/biomni/catalog.ts`
- `src/app/api/ops/biomni/console/route.ts`
- `tests/bioagent-admin-console.test.ts`
- `tests/biomni-admin-data-integrity.test.ts`
- `docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-2/`

## 必做与验收

1. 先读第51轮补充和catalog的28入口；针对dashboard/queue/tool-calls/reports/billing-usage完成真实查询、分页、详情定位所需安全字段；从现有模型取数，不新建统计真相。
2. 盘点现有console查询的聚合范围、时间边界、整数分单位、分页总数/排序、null语义；发现实际问题修复并补负例。平台super门禁不降权，撤权后下一次请求拒绝。
3. 建立每个28入口到实际数据源/API/权限/支持读写/缺模型的交付矩阵。不可用页面保持诚实原因；不为凑28个完成而伪造邀请、coupon、压缩、模型token和signal指标。
4. API只给白名单元数据，禁止泄露prompt、模型参数正文、token、内部存储URI和跨组织敏感正文；畸形查询/分页和权限拒绝有入口级测试。
5. 不改admin UI/console导航/auth/schema/其他ops路由，不开展未定义写操作。提出需要模型或新增路由的下一包差异，由主控裁定，不能自己扩目录。

## 回执与交付

先按33总令模板回执（写明本人编号）；新2/3号在主控确认申领前只读核查，不抢另一个实例的文件。既有1号继续原已授权范围。只在清单内修改，新增文件先登记。共享契约/CI/schema/lockfile由主控，禁止自动安装、调用收费模型、真实资金操作、改生产服务/调度、合并main。

按变更运行必要检查；使用已安装 `node node_modules/tsx/dist/cli.mjs`、`node node_modules/typescript/bin/tsc --noEmit --incremental false`。临时DB先绑定再导入单例，核查继承数据库不变。缺依赖报告，不运行隐式下载。每包提交一个可复审PR（1号继续原PR），给完整head/文件/命令退出码/负例/证据与未验证项。禁止只交清单不做实现，外部证据缺失如实保留blocked部分。

