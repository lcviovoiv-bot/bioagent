# A1 执行链路现状（2026-11-17）

> 口径：本文只写**已实测**的事实 —— 代码态以 `main` 提交为准，运行态以两台生产机 + 生产库实测为准。
> 配套运行态记录见 [`docs/releases/20261117-ALL-SERVERS-UPGRADE.md`](releases/20261117-ALL-SERVERS-UPGRADE.md)。

## 一、结论先行

| 项 | 状态 | 值 |
|---|---|---|
| 代码态 | 计划层已从代码中清除（S1 + S3 全部合入） | `main` 含 PR #666 合并提交 `2d6ae02e`（2026-11-17 04:41Z），其上只有文档提交 |
| 部署态 | 两台同版本 | 腾讯云 `2d6ae02e`（13:32）、GCP `2d6ae02e`（14:04），`BUILD_ID` 均 `YOyHONhCkpx5mFTD1zzb5` |
| 落差 | 生产与 `main` 只差文档 / 运维脚本提交 | 计划层删除**两台均已生效** |
| 生产能力 | `/api/plans` GET/POST 两台全 404、路由文件已删；`POST /api/runs` 幂等重放；A1 三语通道正常 | 实测成立（见第三节） |
| 剩余工作 | S4（删 `AnalysisPlan` 存储本身） | 未开始，前置约束已探明（见第五节）；`agent-guards` 红灯已全部清零 |

一句话：**两台生产都跑 `2d6ae02e`，对话起草已经不带 plan（`/api/plans` 全 404，路由文件删除）。下一块硬骨头是 S4 —— 把 `AnalysisPlan` 存储本身删掉。**

## 二、链路变更（S1 → S3）

| 阶段 | 提交 | 做了什么 | 上线 |
|---|---|---|---|
| S1 | `a4431597`（PR #665） | `POST /api/runs` 不经 `AnalysisPlan` 提交 run | 两台都已上 |
| S3-1 | `d2579bbe` | 对话起草改走 `createA1RunProposal` → `submitRunSpec`；计划卡的 `id` 变成 **run id**；`ChatPane` 直接打 `POST /api/agent-runs/{id}/plans/1/approve` 并回传 sealed `inputHash` + `budget`，lock 步骤消失；`plan-intent.ts` + `plan-utterance.ts` 合并为 `run-utterance.ts`（「确认计划」/「开始执行」同一动作）；`submitRunSpec` 新增 `autoApprovable`（对话当轮即批准，`POST /api/runs` 仍需显式批准）；新增 `src/lib/agent/runtime/run-card.ts` 把 run + revision 1 投射成计划卡 | 两台已上 |
| S3-2 | `2f15c7eb` | 删 5 条 `/api/plans` 路由、`PlanPane`、`plan/lock.ts`、`chat-confirm`、`plan-intent`、`plan-utterance`、`run-sync`；worker 同时校验 legacy plan 与 sealed `RunSpec` 并各自重算哈希；`a1-grant-authority` 改比 `j.planId IS r.planId`（SQL NULL 语义），用量分支重查 funding epoch；`a1-approved-content-resolver` 兼容两种快照；`POST /api/runs` 在调用方无会话时补建 thread；审阅过的工具强制 1 CPU / 512 MiB / 30 s；审批路由拒绝非对象 JSON。**100 文件 +2356/−8490** | 两台已上 |
| S3-3 | `4f78bfda` | `rnaseq-intake-api` 第 3 例 `provenance_schema_not_ready`：起因是起草路径在同一事务里校 provenance DDL + 读 funding epoch，而该套件只用 `prisma db push` 建库。修法是 `installCanonicalRuntimeSchema`（tests/fixtures）+ 合成 epoch + `setFundingFixtureResolverForTests`，断言改读 run 的 revision 1 | 两台已上 |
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

### 3.1 上线后校验（两台分别发布，同一套检查项）

| 检查 | 腾讯云（13:32） | GCP（14:04） |
|---|---|---|
| `VERSION` | `2d6ae02eb1e…` | `2d6ae02eb1e…` |
| `.next/BUILD_ID` | `YOyHONhCkpx5mFTD1zzb5` | `YOyHONhCkpx5mFTD1zzb5` |
| `src/app/api/plans` | 目录已删 | 目录已删 |
| `GET` / `POST /api/plans` | 404 / 404 | 404 / 404 |
| `GET /`、`/login` | 200 | 200 / 200 |
| A1 通道 | — | python 200（`42`）、bash 200、cli 200、ruby 422 |
| 7 个 unit | — | 全 active，`-p err` 近 4 分钟 0 条 |
| 停止前状态 | — | 库备份 `pre-deploy-20261117-133212.db.gz`（腾讯云）；GCP 备份在 `backups/upgrade-20261117-pm`（3.1G，源码 tar + 旧 `.next` + `dev.db.old`） |

GCP 沿用上午那套「CI 构建树」捷径：`builds/2d6ae02e…/src` 自带 `.next`（`BUILD_ID` 与腾讯云逐字符相同）和 `node_modules`，`prisma/schema.prisma` 与线上同为 `dff25d1a` → **库没有任何结构变更**，所以这次没碰数据库，只同步源 + `node_modules` + `.next` 并重启 4 个服务，停服窗口约 4 分钟。

同步后 `git status` 有 271 个脏文件，但 `git diff --numstat` 里 `add != del` 的条数是 **0** —— 全是 CRLF 行尾噪音，与本轮无关。

## 四、CI 现状

- PR #666 合并提交 `2d6ae02e`：`ci` / `ci-linux` / `ci-gcp` / `biomni-integration` / `public-brand` / `sku-matrix` 六个 workflow 全绿。
- PR #666 合并前 10 个检查项全绿（含 `release gate (biomni-a1)`、`node-integration`、`go-owned-postgres`）。
- **`agent-guards` 在 `main` 上是红的，共三处，已在 PR #667 全部修掉并在分支上整链转绿。** 14:07 手动触发 `fd04a622`：172 pass / 1 fail 起步，逐轮追出三个红灯 —— 修订套件、WB1A 澄清多轮套件、WB1B 组件契约套件。
- 前两处同源，都是 S3 留下的「半迁移」测试：仍只用 `prisma db push` 建库（缺 canonical runtime DDL + funding epoch → 起草抛错，回复退化成 notice 卡），仍从 `AnalysisPlan` 读回草稿（而对话已经不写 plan 行）。
- **WB1B 不是竞态，是 composer 契约漂移**：`clarification-message-order.test.tsx` 4 例挂在 `assert.ok(textarea)` —— 输入框自 `61ba6756`（11-12，Biomni parity）起是 contenteditable（`data-testid="task-composer-input"`），测试还在查 `<textarea>`；凡是发消息的用例全灭，不碰 composer 的 3 例照常通过。另 jsdom 27 不实现 `innerText`，测试文档需自带 shim。
- 修法统一是**测试迁移到产品既有契约**（`installCanonicalRuntimeSchema` + funding fixture；断言改读 run；选择器改 testid），`src/` 零改动。
- 逐轮验证：run `44029958945`（修订转绿，WB1A 红）→ `44030814383`（WB1A 换点又红）→ `44031440478`（WB1A 转绿，WB1B 红）→ `44034438919`（分支上整链全绿）。**PR #667 已合并（合并提交 `7e8bfed6`），`main` 上复跑 run `44036493045` 同样整链 success** —— 三处红灯在主线上验收关闭。
- 旧的 frozen-bundle 那例（`approval route accepts a DB round-tripped frozen bundle…`）确已在 `2f15c7eb` 修掉：分支上对应步骤为绿。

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

1. ~~合并 PR #667 并在 `main` 上复跑~~ —— 已完成：合并提交 `7e8bfed6`，run `44036493045` 整链 success。
2. S4 第一刀：清掉 5 处读取方（第五节），这一步不改库结构，可以先合。
3. S4 第二刀：`Job` 整表重建 + `AgentRun.planId` 删列，并与库里 9 张遗留 A1 运行表的清理合并成一次。生产库要先跑 [`scripts/align-sqlite-additive.py`](../scripts/align-sqlite-additive.py) 的干跑对照，`db push` 会半废库。
4. 文档别再写会当场过期的 sha 与提交数 —— 活的数字归仓库 About 简介（有定时任务刷），正文只写"合并提交 `2d6ae02e`""PR #666 批次"这类稳定锚点。
