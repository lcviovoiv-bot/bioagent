# 最新计划对账（2026-10-30）

## 1. 规范来源

以 `production-plan-20261030/` 下的最新文件为准：

- `execution-backlog.json`
- `section-task-links.json`
- `asset-task-links.json`
- `task-contracts.json`
- `frozen-acceptance-contracts.json`
- `validation-result.json`

## 2. 最新规模

| 项 | 数量 |
|---|---:|
| 资产 | 750 |
| Markdown 文档 | 143 |
| 正文分段 | 2,415 |
| 其中原 86 份报告 | 1,415 |
| 其中 57 份 Markdown 附件 | 1,000 |
| 任务 | 41 |
| 工作项 | 1,686 |
| 已映射分段 | 2,415 |

`validation-result.json` 为 `pass`，但明确 `not_validated`：
- application behavior
- scientific correctness
- production readiness

## 3. 工作项状态

全部 1,686 项：

- `implementation_status = not_adjudicated`
- 发布状态：`NO_GO_until_implementation_and_candidate_validation_complete`

按处置：

| disposition | 数量 |
|---|---:|
| implement | 840 |
| reference | 328 |
| correction | 325 |
| verification | 193 |

优先级：

- P0：757
- P1：929

## 4. 执行顺序 W0–W12

| Wave | 任务 |
|---|---|
| W0 | T00 |
| W1 | T01, T02 |
| W2 | T03, T11, T30 |
| W3 | T04, T05, T08, T31, T36 |
| W4 | T06, T07, T09, T10, T14 |
| W5 | T12, T13, T15, T16, T17 |
| W6 | T18, T19, T23 |
| W7 | T20, T25, T33, T37 |
| W8 | T21, T35 |
| W9 | T22, T24, T26, T34 |
| W10 | T27, T28, T32 |
| W11 | N01, N02, T38 |
| W12 | T29 |

## 5. 下一批派发

### NEXT-01（T00/T01/T28/T29）

- 固定候选 SHA
- 检查 exact-head CI：失败、cancelled、skipped 都不能当通过
- 归档 T17 证据、版本化附件、hash 与修正链

### NEXT-02（T05/T07/T15/T26）

- 真实 broker 注册、run/revision 回执持久化
- model/config 快照绑定
- 派发前撤权、终止后关闭
- 注册失败/重复请求/重启/取消并发/额度守恒/凭据不泄漏

### NEXT-03（T08/T09/T19/T22/T37）

- Linux 隔离、cgroup/权限/设备/进程树
- 真实执行与超时/取消/失败收敛
- 没有目标运行环境证明不打开生产 A1

### NEXT-04（T16/T17/T18/T25/T28）

- Airway 输入、CSV/TSV 转换、统计差异裁决
- 823/790 等不同口径不能混算
- 真实科研闭环 + 产物可追溯

### NEXT-05（T29）

- 隔离数据库迁移、备份、恢复、灰度、回滚
- 生产 GO/NO-GO

## 6. 旧 1,415 队列的处理

本地 `section-mapping.json`（1,415 段、169 decided）是早期工作队列：

- 不是最新计划的全集（缺 1,000 个附件分段）
- 不能当 41 任务/1,686 工作项的实现或验收状态
- 作为历史审读证据保留，不再作为主队列
- 最新主队列是 `section-task-links.json` + `execution-backlog.json`

## 7. 当前候选与 CI

- 研究基线：`bff7cbd9`
- main 观察：`710b2891`（#363 receipt store 已合并）
- exact-head `agent-guards`：`1b22ab67` 的 run `40993973819` **Succeeded**
- 新 main `710b2891` 的 exact guard：run `40996003231` queued

已定位 #361 `agent-guards` 失败日志：

```text
git fetch ... +d1bb9a8d92e66f362eb6b9991cc06d4150329d6e:refs/remotes/pull/361/merge
fatal: git upload-pack: not our ref d1bb9a8d...
```

原因：本地 mirror 缺 PR #361 的 merge ref；PR 合并后远端 `refs/pull/361/merge` 已删除，无法补取。这是 checkout/infra 失败，不是代码测试失败。

处理：
- 不在 PR merge ref 上继续重跑；
- 直接在 main `1b22ab67` 上 workflow_dispatch 新 CI：
  - `agent-guards` run `40992603610`
  - `public-brand` run `40992607056`
- main workflow_dispatch 被旧 run 的 concurrency 卡住；旧 run `40989331774` 长时间 `in_progress`，已取消但仍未收敛。
- 绕过方式：在**同一 SHA** `1b22ab67` 建临时分支 `ci/main-1b22ab67`，dispatch `agent-guards`：
  - 第一次 run `40992930288`：失败
  - 失败原因：`test_rpc.py::test_authenticated_delete_cancels_inflight_execution` 网络 flake（`entered.wait` 超时），不是 A1 撤权代码失败
  - 本地同文件 `test_rpc` **23/23 pass**
  - 重跑 run `40993973819`：**Succeeded**（exact SHA `1b22ab67`）
- 该 run 与 main 是同一 commit，可作为 exact-head guard 证据；但 `public-brand` / `sku-matrix` / `ci` / `biomni-integration` 仍需在同 SHA 上通过。

因此：

- **exact-head `agent-guards` 已通过**
- 其余 exact-head workflows 未全部通过
- 不能把 #361 合并状态或旧的 bff7cbd9 guard 当完整 exact-head 证据
- 生产仍 **NO-GO**
- 不能把 #361 合并或旧的 bff7cbd9 guard 当 1b22ab67 的通过证据
- 生产仍 **NO-GO**

## 8. 调整后的目标

1. 不再以 1,415 段映射为完成条件；
2. 以 41 任务 / 1,686 工作项为执行单位；
3. 先做 NEXT-01：固定候选 SHA、exact-head CI、T17 证据归档；
4. 再按 W3/W4/W5 推进 A1/隔离/科研；
5. 最后做 NEXT-05 迁移/备份/回滚/灰度与用户 GO/NO-GO。

## 9. 本轮新增证据

- **SRC-90 已关闭**：`execution-backlog.json` 的 `blocking_unknowns = []`；第 90 轮身份由用户确认，保留首次交付版/仓库更新版的区分。
- **NEXT-02 规划**：`next/NEXT02_A1_IMPLEMENTATION_PLAN.md`（T05/T07/T15/T26，173 项收敛到 65 项、3 个最小切片）。
- **NEXT-04 规划**：`next/NEXT04_AIRWAY_IMPLEMENTATION_PLAN.md`（T16/T17/T18/T25/T28，55 个核心工作项）。
- **T17 S1/S3 执行证据**：`next/T17_S1_S3_EVIDENCE_20261030.md` 与 `t17-evidence-20261030/`：
  - counts TSV `407b9f8d…` 与旧 `export-contract/counts.tsv` 一致
  - counts 63,678×9，metadata 前 3 列 diff 为空
  - cn6162 结果表 `4a4a3abb…`
  - 从结果表重算 `790 / 436 / 354`，与 summary 一致
- 823 与 790 仍不可混算；823 的 R 4.4.2/dds/预过滤规则仍缺。

以上仍不改变任何工作项的 `not_adjudicated` 状态。

## 10. 本轮代码进展

- **#363 已合并**：`feat(a1): persist registration receipts and claim each once`
- main 新 SHA：`710b2891`
- 新增 `AgentModelRegistrationReceipt` additive 表与 SQL
- `loadStoredReceipt` / `consumeReceipt`：撤销、绑定、HMAC、签名有效期、撤权、条件 UPDATE 抢占
- 崩溃窗口：10 分钟租约；未到期他人 `receipt_claimed`，到期可回收，同租约幂等
- 测试：新 11/11；registration+revocation 14/14；adapter 8/8；scientific 9/9；`prisma validate` exit 0
- 仍未验证：真实 Prisma/Postgres 路径、broker 签发/kid 轮换/撤权推送、终态 consumed 写入
- 新 exact guard `40996003231` queued；未通过前不把 `710b2891` 当 exact-head 绿

## 11. PostgreSQL 演练

在一次性 `postgres:16-alpine`（PostgreSQL 16.15）上完成：

- `biogeniusd migrate` 成功，生成 9 张表，连续执行两次幂等
- `pg_dump -Fc` / `-Fp`：
  - dump 16,584 B，SHA-256 `de5964e9…`
  - SQL 12,327 B，SHA-256 `b87d111b…`
- 恢复到 `biogenius_restore`：users=2 / jobs=1 / wallet 10000+250
- 回滚到 `biogenius_rollback`：恢复耗时 0.46s，数据一致
- 证据：`next/POSTGRES_DRILL_20261030.md`、`postgres-evidence-20261030/`

边界：本地一次性容器，不是生产 HA；无 WAL/PITR、无并发写入、不证明 RPO/RTO。

## 12. Linux cgroup v2 隔离探针

在 Docker Desktop Linux VM（kernel `7.0.12-linuxkit`，cgroup v2）上运行：

- `--network none`：外连失败
- `--memory=256m`：`memory.max=268435456`
- `--pids-limit=64`：第 64 个进程被阻塞
- `--read-only`：rootfs 写失败；tmpfs `/tmp` 可写
- `--cap-drop=ALL` + `no-new-privileges`：`CapEff=0`、`NoNewPrivs=1`、seccomp 2
- 128m 容器分配 256MB：exit 137（OOM）

证据：`next/LINUX_CGROUP_PROBE_20261030.md`、`linux-evidence-20261030/`

边界：容器级探针，不是 A1 Worker 的隔离实现；未验证整树终止/逃逸/工具执行，不改变 T08/T09/T19/T37 状态。

## 13. A1 close/usage、类型修复与 exact-head 绿

- **#364 已合并**：`feat(a1): close model ledger after terminal runs and record usage drift`
- 默认关：`BIOGENIUS_A1_MODEL_CLOSE` 未配置时行为不变
- 终态后 close（completed/cancelled/reconcile/finalize/fail）；`execution_unknown` 故意不 close
- 测试：close 6/6、adapter 8/8、Python controller 1/1

exact-head 过程：

- `710b2891` guard `40997658744`：失败在 checkout（旧 `_work5` 工作树损坏）
- `c6216dfd` guard `40998482925`：checkout 已过，`npx tsc --noEmit` 失败
  - `RegistrationRevocation` 不能赋给 `RegistrationEvidence`
  - 根因：`consumeReceipt` 传 `input.revocation`，但函数签名仍要求 `receipt/secret`
- **#365 修复**：`assertRegistrationNotRevoked` 参数改为 `RegistrationRevocation`
  - 本地 `tsc --noEmit` exit 0
  - 33/33 测试通过
- main：`3b989abc`
- `3b989abc` exact guard `40999925760`：**Succeeded**
  - 清理 runner `_work5` 损坏工作树后 checkout 恢复正常
  - `npx tsc --noEmit` 通过
  - 全部 agent-guards 步骤通过

仍待：public-brand / sku-matrix / ci / biomni-integration 在同一 SHA 上通过；A1 真实 broker/Worker 隔离/823 复现仍未完成。

## 14. 绑定 v2 与 ae612 exact-head

- **#366 已合并**：schema v2 绑定（keyId/provider/region/locked/org/credentialScope）+ key rotation
- main：`ae612e88`
- `ae612e88` exact guard `41001549900`：**Succeeded**
- `public-brand`：
  - `3b989abc` workflow run：Succeeded
  - `ae612e88` 本地 `node scripts/check-public-brand.mjs`：`public brand copy ok (516 files)`，exit 0
  - `ae612e88` 的 public-brand workflow dispatch 因 push/runner 卡住未完成
- 仍未同 SHA 绿：`sku-matrix` / `ci` / `biomni-integration`
