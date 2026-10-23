> **45号覆盖发布规则：本地检查通过后可自动push任务分支，提交加[skip ci]；合main由主控审查后串行自动执行。**

# WorkBuddy-6 / WB-TOOLS-08：工具依赖CLI严格参数与诚实就绪状态

2026-10-23 / V3.1。状态 assigned_awaiting_ack；未收到回执不记running。

patch-start：`47e63ae56cfdd64430cf26350b403e9a65704ac1`；分支 `workbuddy/bioagent-tool-readiness-20261023`；目标 `main`。来源候选 #234：`47e63ae56cfdd64430cf26350b403e9a65704ac1`。候选只代表已交付，不代表已验收或已合main。

## 任务与验收

1. 科学输入226冻结待审。本包继续234精确head，先确认已知低优先级参数缺口是否仍存在：未知选项、缺值、重复冲突选项、非法路径不应被悄悄忽略；若已正确处理仅交核实证据，不强行改动。

2. 冻结CLI参数文档及exit语义：inventory与strict区分；strict按真实status判断失败，不能凭进程exit0视为ready。参数错误非0且输出固定安全错误，不回显敏感输入/环境变量。

3. 依赖状态来自当前指定环境的只读探测，不能用命令存在替代版本/运行环境证明；不访问或写生产、不联网安装，不启动大任务，不用fixture宣称科学输入validated。

4. API严格权限与白名单输出；未经核验保留unverified/unsupported/missing，并带可解释原因。工具可用与参考数据库、输入、隔离执行各自状态不得混淆。

5. 使用本地子进程验证完整CLI输出/退出码，TS/API合同回归；记录OS及已安装解释器路径。真实Linux未验证如实保留，不以Windows合成结果外推天河可运行。

## 独占写入文件

- `src/lib/agent/biomni/tool-readiness.ts`
- `src/app/api/ops/biomni/tool-readiness/route.ts`
- `scripts/biomni-audit/tool-dependency-inventory.py`
- `tests/biomni-tool-readiness.test.ts`
- `tests/test_tool_dependency_inventory.py`
- `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-6/`

## 执行与回执

先回执 owner/task/worktree绝对路径/branch/完整base SHA/文件锁。你不是独自在仓库，禁止reset、clean或覆盖他人改动。一个身份同一时间只写一包；前包已冻结，主控要求退修时先暂停后继包，由主控决定锁迁移。不得自行更新15号或执行配置。

只用已经安装的工具，禁止自动下载依赖/字体/浏览器；不操作生产数据库、真实资金、付费模型、HPC或外部账号。Prisma生成目录必须私有，DATABASE_URL必须绝对临时路径并保留继承库sentinel。遵守仓库AGENTS和相关Next文档。

本地运行适用agent-guards命令，记录精确命令/退出码/运行环境和未验项，不冒充云端CI通过。提交信息包含 `[skip ci]`；禁止自动push/合main。交完整SHA、差异清单、原始证据和未验项，由主控决定推送/开PR/合并。缺前提可做只读核实和测试设计，不伪造交付。
