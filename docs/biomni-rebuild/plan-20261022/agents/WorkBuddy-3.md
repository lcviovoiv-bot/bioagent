# WorkBuddy-3 — WB-REF-03

10类参考库元数据及管理API诚实可用性。

先读 [33总令](../33_六线并行与BiomniUI迁移.md) 和 [32对话协议](../32_动态对话改造启动令.md)。本任务不是独自在代码库作业，不回退别人的修改。

- owner: WorkBuddy-3
- branch: `workbuddy/bioagent-reference-governance-20261023`
- base SHA: `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`
- PR base: `codex/bioagent-dialogue-foundation-20261023`
- 新工作树建议: `D:/Bioserver/agent-worktrees/workbuddy-3`；已有1号原工作树继续使用并回执真实路径。
- 申领/运行状态唯一来源: [15](../15_主控审查与派工.json)，配置文档不是开工证明。

## 独占文件

- `src/lib/references/registry.ts`
- `src/app/api/ops/references/route.ts`
- `src/app/api/ops/references/[resourceId]/route.ts`
- `tests/reference-registry.test.ts`
- `tests/reference-admin-api.test.ts`
- `docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-3/`

## 必做与验收

1. 读07参考资源计划、fsx清单与实际registry；10类资源逐项登记缺失/未核验/manifest验证过的状态。目录名不是版本或校验成功，fixture只验证机制。
2. 审查并修复管理API直接返回inventory/manifest时的内部绝对路径、原始错误路径泄露；改为稳定错误code和白名单安全元数据，平台super仍必需。
3. manifest/版本/hash/真实文件字节一致性、非法resourceId、路径穿越/链接逃逸、缺失文件、权重大小与许可未知等有负例；不把所有参考文件存在与可读当科学环境可用。
4. 兼容现有 registry 生产调用签名，不破坏readonly-mount/Nextflow/biomni tools消费者。新增投影可放原registry或route内，禁止批量改调度/HPC代码。
5. 不下载参考库、不读密钥、不扫描生产大目录、不修改HPC挂载或注册记录。需要真实资源时交精确只读命令与缺口；不冒称10类已具备。

## 回执与交付

先按33总令模板回执（写明本人编号）；新2/3号在主控确认申领前只读核查，不抢另一个实例的文件。既有1号继续原已授权范围。只在清单内修改，新增文件先登记。共享契约/CI/schema/lockfile由主控，禁止自动安装、调用收费模型、真实资金操作、改生产服务/调度、合并main。

按变更运行必要检查；使用已安装 `node node_modules/tsx/dist/cli.mjs`、`node node_modules/typescript/bin/tsc --noEmit --incremental false`。临时DB先绑定再导入单例，核查继承数据库不变。缺依赖报告，不运行隐式下载。每包提交一个可复审PR（1号继续原PR），给完整head/文件/命令退出码/负例/证据与未验证项。禁止只交清单不做实现，外部证据缺失如实保留blocked部分。

