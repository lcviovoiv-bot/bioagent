# CI 吞吐恢复记录（2026-11-10）

对应任务：下一阶段方案 §3 A1（`docs/biomni-1to1-next-phase-20261109.md`）。

## 1. 现象

2026-11-09 16:00Z 前后，`main` 上 7 个 workflow 全部 `pending/queued`，`gh api
repos/lcviovoiv-bot/BioGenius/actions/runs?status=queued` 返回 **587** 个等待中的运行
（其中 388 个属于 `main`）。唯一在线的 self-hosted runner `biomni-a1`
（`[self-hosted, Linux, X64, gcp-build]`）`busy=true`，3 台 Windows runner 全部 `offline`。
`#496` 之后 `main` 上的运行 0 success / 0 failure，全部 cancelled 或仍在排队。

## 2. 根因（方案 §1.2 的实测复核）

1. 只有 1 台 runner，而每次合并触发 7 个 workflow；`agent-guards` 单任务
   `timeout-minutes: 180`，其内部按测试分组串行执行大量 `tsx --test` 步骤。
2. GitHub 并发组规则：同一 `group` 只有 1 个运行中 + 1 个等待中，新的等待任务会
   **挤掉旧的等待任务**，与 `cancel-in-progress` 无关。因此 `main` 上 388 个排队运行
   互相挤占，`ci-gcp` 的 release gate 反复被取消。
3. 6 个 workflow 仍是 `cancel-in-progress: true`，非 main 分支的新运行会立刻取消
   同一分支上一个运行。

## 3. 本次改动（agent 侧，PR #547；实际提交 `ba0e5cbc` / #550）

- 归属核对（2026-11-10）：`git show --stat 79a215bf`（#547 的合并提交）没有任何文件改动；`paths:`、`schedule:`、`cancel-in-progress` 的改动实际在 `ba0e5cbc`（#550）里。`#545` 是 cloud-drive eye 预览（`d3d48aa9`），与本改动无关。

1. `agent-guards.yml` 的 `push` 触发改为路径过滤（`src/lib/agent/**`、
   `services/biomni-worker/**`、`prisma/**`、`tests/agent-*`、`tests/*agent*`、
   `scripts/agent-*` 等），并新增每日 `schedule` 全量运行；`pull_request` 触发保留。
2. 6 个 workflow（`agent-guards`、`biomni-integration`、`ci-linux`、`ci`、
   `public-brand`、`sku-matrix`）的 `cancel-in-progress` 统一改为
   `${{ github.ref != 'refs/heads/main' }}`，与 `ci-gcp.yml` 一致。
3. 说明：这只能防止**运行中**的任务被取消，**等待中**的任务仍会被同组新任务挤掉。
   所以必须配合方案 §2 规则 3：`main` 上一次只允许有一个未完成的 CI 运行，合并下一个
   PR 前先确认上一次合并的 `ci-gcp` 已 completed。

## 4. 队列清理（2026-11-10 00:36Z 左右执行）

对 `status=queued` 的 587 个运行做了清理：保留 `main` 上最新一次合并
（`9cc0cc357`，run 创建于 `2026-11-09T16:01:41Z`）的 7 个运行，取消其余 **572** 个，
**11** 个取消失败（已被并发规则取消或已开始执行）。清理后 `main` 的运行开始有结论：

| workflow | run id | 结论 |
|---|---|---|
| `public-brand` | 42654204305 | ✅ success（`9cc0cc357`） |
| `sku-matrix` | 42654204454 | ✅ success（`9cc0cc357`） |
| `ci-gcp` | 42654204961 | ❌ failure：`release gate (biomni-a1)` 的 `Curated release gate` 步骤 |
| `agent-guards` | 42654204645 | ❌ failure：`tests/geo-public+production-gates+sqlite-additive+formal-use+org-audit` 步骤 |

失败诊断见 `docs/ci/HEAD-VERIFY-20261110.md`；清理只解决排队，不解决 runner 数量。

## 5. 仍需用户/运维操作（方案 §5 O1）

- 在 GCP 上再注册至少 2 台 runner，标签保持 `self-hosted, Linux, X64, gcp-build`。
  注册 token 只在 GitHub 网页获取，不得写入仓库或 PR。
- 可选：开启 GitHub merge queue，要求 `ci-gcp / release gate (biomni-a1)` 通过后合并。
- 在 runner 数量达到 3 台之前，合并节奏按方案 §2 规则 3 执行，且 `main` 的
  `agent-guards` 长任务仍可能占用整台 runner 很久（每日一次全量 + 路径过滤可降低频率）。

## 6. 验收方式

在 `main` 的某一个 SHA 上，7 个 workflow 全部 completed success；run ID 记录到
`docs/ci/CI-THROUGHPUT-<日期>.md` 的后续更新中。当前只达到"运行能开始并出结论"，
未达到"7 个全绿"——`ci-gcp` 与 `agent-guards` 的失败原因见 HEAD-VERIFY 文档。

## 7. 未验证 / 限制

- 本文件不声称 runner 增加已完成（`gh api .../actions/runners` 显示仍只有
  `biomni-a1` 在线；3 台 Windows runner offline）。
- GitHub 并发组行为来自方案 §1.2 的记录与本次排队实测，未做 GitHub 侧配置变更。
- 本 PR 修改 `.github/workflows/`（安全路径）：安全清单已在 PR 模板逐项填写。
