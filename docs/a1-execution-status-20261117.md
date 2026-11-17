# A1 执行链路现状（2026-11-17）

> 口径：本文只写**已实测**的事实 —— 代码态以 `main` 提交为准，运行态以两台生产机 + 生产库实测为准。
> 配套运行态记录见 [`docs/releases/20261117-ALL-SERVERS-UPGRADE.md`](releases/20261117-ALL-SERVERS-UPGRADE.md)。

## 一、结论先行

| 项 | 状态 | 值 |
|---|---|---|
| 代码态 | 计划层已从代码中清除（S1 + S3 全部合入） | `main` 含 PR #666 合并提交 `2d6ae02e`（2026-11-17 04:41Z），其上只有文档提交 |
| 部署态 | **两台不同版本** | 腾讯云 `2d6ae02e`（13:32 上线，S3 生效）；GCP 仍 `f940dc607`（只有 S1） |
| 落差 | GCP 落后 `main` 6 个提交；腾讯云只差 1 个文档提交 | 计划层删除**腾讯云已生效，GCP 未上** |
| 生产能力 | 腾讯云 `/api/plans` GET/POST 均 404、路由文件已删；`POST /api/runs` 幂等重放 | 实测成立（见第三节） |
| 剩余工作 | GCP 升级 + S4（删 `AnalysisPlan` 存储本身） | S4 未开始，前置约束已探明（见第五节） |

一句话：**腾讯云的对话起草已经不带 plan 了（路由文件删除，`/api/plans` 全 404），GCP 还在旧版写 plan —— 两台现在不同版本，这是当前最该拉平的一处。**

## 二、链路变更（S1 → S3）

| 阶段 | 提交 | 做了什么 | 上线 |
|---|---|---|---|
| S1 | `a4431597`（PR #665） | `POST /api/runs` 不经 `AnalysisPlan` 提交 run | 两台都已上 |
| S3-1 | `d2579bbe` | 对话起草改走 `createA1RunProposal` → `submitRunSpec`；计划卡的 `id` 变成 **run id**；`ChatPane` 直接打 `POST /api/agent-runs/{id}/plans/1/approve` 并回传 sealed `inputHash` + `budget`，lock 步骤消失；`plan-intent.ts` + `plan-utterance.ts` 合并为 `run-utterance.ts`（「确认计划」/「开始执行」同一动作）；`submitRunSpec` 新增 `autoApprovable`（对话当轮即批准，`POST /api/runs` 仍需显式批准）；新增 `src/lib/agent/runtime/run-card.ts` 把 run + revision 1 投射成计划卡 | 已上腾讯云，GCP 未上 |
| S3-2 | `2f15c7eb` | 删 5 条 `/api/plans` 路由、`PlanPane`、`plan/lock.ts`、`chat-confirm`、`plan-intent`、`plan-utterance`、`run-sync`；worker 同时校验 legacy plan 与 sealed `RunSpec` 并各自重算哈希；`a1-grant-authority` 改比 `j.planId IS r.planId`（SQL NULL 语义），用量分支重查 funding epoch；`a1-approved-content-resolver` 兼容两种快照；`POST /api/runs` 在调用方无会话时补建 thread；审阅过的工具强制 1 CPU / 512 MiB / 30 s；审批路由拒绝非对象 JSON。**100 文件 +2356/−8490** | 已上腾讯云，GCP 未上 |
| S3-3 | `4f78bfda` | `rnaseq-intake-api` 第 3 例 `provenance_schema_not_ready`：起因是起草路径在同一事务里校 provenance DDL + 读 funding epoch，而该套件只用 `prisma db push` 建库。修法是 `installCanonicalRuntimeSchema`（tests/fixtures）+ 合成 epoch + `setFundingFixtureResolverForTests`，断言改读 run 的 revision 1 | 已上腾讯云，GCP 未上 |
| S4 | — | 删 `AnalysisPlan` 存储本身 | 未开始 |

`AnalysisPlan` 不是运行时需要，只是存储：真正干活的角色（sealed revision、execution grant、admission、model policy、worker）读的都是封存后的 revision —— 这是 S3-2 能整层删掉的前提。

## 三、生产实证：零 plan 直接提交 run

在**生产** `f940dc607` 上用 demo 会话发 `POST /api/runs`（`pipelineId=biogenius-v1`、`params.execution=a1`）：

| 观测点 | 结果 |
|---|---|
| 返回的 run | `2cb50b93…` |
| `AgentRun.planId` | `null` |
| revision 1 | 已封存 |
| provenance / funding origin | 各 1 行 |
| job / 账单 | 无 |
| 收尾 | 从「未启动」路径取消，未产生执行 |

库面终态：`AnalysisPlan 30 / AgentRun 28（其中 planId-null 1）/ jobs 27 / bills 27 / frozen 0` —— **零 plan 写入拿到了直接证据**，且不影响既有 plan 侧数据。

### 3.1 上线后校验（腾讯云 `2d6ae02e`，13:32 发布）

| 检查 | 结果 |
|---|---|
| `/opt/biogenius/app/VERSION` | `2d6ae02eb1e01baf42f74857cf6d5d5d37c189c5` |
| `src/app/api/plans` | 目录已不存在 |
| `GET /api/plans` | 404 |
| `POST /api/plans` | 404 |
| `GET /` | 200 |
| 发布库备份 | `pre-deploy-20261117-133212.db.gz` |

GCP 同时间仍是 `f940dc607`，`/api/plans` 尚在 —— 两台的差距就是这一层。

## 四、CI 现状

- PR #666 合并提交 `2d6ae02e`：`ci` / `ci-linux` / `ci-gcp` / `biomni-integration` / `public-brand` / `sku-matrix` 六个 workflow 全绿。
- PR #666 合并前 10 个检查项全绿（含 `release gate (biomni-a1)`、`node-integration`、`go-owned-postgres`）。
- **生产提交 `f940dc60` 的 `agent-guards`（nightly）有 1 例失败**：`approval route accepts a DB round-tripped frozen bundle and rejects a corrupted frozen list`（14 例中 13 通过）。`2f15c7eb` 的提交说明点名了同一处 —— frozen-gate 套件现在自行 pin `BIOGENIUS_A1_GATE`，不再从 runner 继承。该修复已在 `main`，但 nightly 未在 `main` 上复跑，不能算已验收。

## 五、S4 前置硬约束（sqlite，实测在生产库副本上）

| 约束 | 实测结果 | 影响 |
|---|---|---|
| 外键开关 | `PRAGMA foreign_keys = 1`（Prisma 默认开） | `DROP TABLE AnalysisPlan` 之后 `Job` 插入直接报 `The table main.AnalysisPlan does not exist` |
| `Job.planId` 列 | `ALTER TABLE Job DROP COLUMN planId` 被拒：`unknown column "planId" in foreign key definition` | `Job` 必须**整表重建**，不能只删列 |
| `AgentRun.planId` 列 | 无 `REFERENCES` 的裸 `TEXT` 列 | 可直接 `DROP COLUMN` |

S4 还需一并清掉 5 处读取方：

1. `src/app/api/agent-runs/route.ts:83`
2. approve 路由的 legacy snapshot 分支
3. `src/lib/agent/runtime/approved-input-evidence.ts:30`
4. `src/lib/hpc/jobs.ts:372`
5. `src/lib/agent/runtime/approved-local-replay.ts:69`

## 六、判据更正（沿用 11-14 的旧结论会误判）

- 11-14 的「沙箱 `bound=52` = M5 生效」**已失效**。`9750a78f8` 之后 `offline_tools` 不在导入期绑上游，两台机器实测都是 `bound=0 / skipped={} / pcr_module=offline_tools`，这是**设计行为**，不是回退。
- 沙箱工具实现仍来自只读挂载的上游包（`/upstream/biomni`），`offline_tools` 退化为镜像 / 回执侧。
- 由此，判断 A1 是否健康应看：服务 `active`、`/healthz` 200、A1 通道 python/bash/cli 200 + ruby 422、真实受审执行能返回 `completed`，而不是绑定计数。

## 七、下一步

1. 把 GCP 拉到 `2d6ae02e`：备份 → 同步源与 `.next` → sqlite 只用 [`scripts/align-sqlite-additive.py`](../scripts/align-sqlite-additive.py) 补结构（该库有遗留表与触发器，`db push` 会半废库）→ 重启 7 个 unit。腾讯云不需要再动。
2. GCP 上线后复验：`/api/plans` GET/POST 404、计划卡 `id` 为 run id、审批命中 `/api/agent-runs/{id}/plans/1/approve`、A1 通道 python/bash/cli 200 + ruby 422。
3. 在 `main` 上手动触发一次 `agent-guards`，确认那 1 例 frozen-gate 已随 `2f15c7eb` 转绿（目前仍是"已修未验收"）。
4. 最后动 S4：先清 5 处读取方，再按「`Job` 整表重建 + `AgentRun.planId` 删列」的顺序迁移，与库里 9 张遗留 A1 运行表的清理合并成一次。
