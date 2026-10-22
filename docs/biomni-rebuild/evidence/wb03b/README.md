# WB-03b 交付证据：真实 caller 与组织预留收敛

- owner：WorkBuddy
- 独占工作树：`D:\tmp\biogenius-merge`
- 分支：`workbuddy/biomni-wb03b-real-chain-20261022`
- base：`19cf6c3fce729cb9c6faa8c9986992d5c3555cab`（`git cat-file -e` 与 `git merge-base --is-ancestor` 均通过）
- head：见提交记录（推送后以远端为准）
- 开发期间依赖安装：用户明确授权；`npm ci`（受代理间歇性 SSL 错误影响，最终以 `npm install` 补齐）+ `npx prisma generate`，全部发生在本独占工作树，未触碰他人 node_modules、未全局安装。

## 变更文件（全部在独占清单内）

| 文件 | 变更 |
| --- | --- |
| `src/lib/organizations/usage.ts` | 幂等重试分支新增不可变 Job 记录约束；重试分类补 P1008（SQLite 写锁等待超时） |
| `tests/organization-usage.test.ts` | 幂等用例补 Job 行；新增资源/孤儿预留 fail-closed 负例 |
| `tests/organization-billing-integration.test.ts` | 幂等用例补 Job 行与 CPU/内存变更负例；新增「真实写锁 → P1008 必须重试成功」回归 |
| `tests/agent-runtime-billing.test.ts` | 改为「先绑定临时 DB 再动态导入」隔离模式 |
| `tests/organization-runtime-billing-chain.test.ts` | 新增真实链路测试（7 例） |
| `docs/biomni-rebuild/evidence/wb03b/` | 本证据 |

未触碰：workflow、`src/lib/agent/runtime/billing.ts`、`src/lib/billing/plan-confirm-freeze.ts`、`src/lib/hpc/jobs.ts`、wallet、schema/迁移、`scripts/check-organization-test-isolation.py`（哨兵测试名单的扩充交主控）。

## 任务 1：旧账务测试的数据库隔离

`tests/agent-runtime-billing.test.ts` 原先在模块顶层静态导入 `src/lib/db`（Prisma 单例）后才设置 `DATABASE_URL`——进程加载即绑定继承 URL（共享 CI 哨兵库），这是主控复现的「预设哨兵条件下旧 15 项失败」根因。现改为：

1. 顶层只保留 node 内置导入并先算出本套件专属临时 SQLite URL；
2. `before()` 里完成 sentinel 复位 + `prisma db push`，再动态导入 `src/lib/db` 与 `src/lib/agent/runtime/billing`；
3. `after()` 清理对 Windows 的 EBUSY 做有限重试。

验证：`python -c` 手工构造哨兵库 → 以 `DATABASE_URL` 预设该哨兵运行 `agent-runtime-billing.test.ts + organization-runtime-billing-chain.test.ts` → exit 0 且哨兵字节不变（`sentinel_unchanged True`）。

## 任务 2：资源幂等缺口修复

主控复现：同 job/org/user/金额，首次 CPU1/mem512，重试 CPU999/mem999999 仍返回同一 reservation。

两个生产 caller（`fundApprovedRuntime`、`src/lib/hpc/jobs.ts` 的组织预留点）都在 `reserveOrganizationUsage` 之前创建携带不可变 `cpus/memMb/userId` 的 Job 行。修复（`src/lib/organizations/usage.ts`）：幂等分支在既有 org/user/金额比对之外，要求 `tx.job.findUnique(jobId)` 存在且 `userId/cpus/memMb` 与本次输入完全一致，否则 `reservation_idempotency_conflict`。无 Job 行 = 无法证明资源一致 = fail-closed。协议与模型零改动，未加 schema。

## 任务 3/4：真实链路测试断言矩阵

真实入口：`fundApprovedRuntime` / `closeRuntimeBilling` / `reconcileRuntimeBilling` / `reserveOrganizationUsage`（钱包冻结走 `freezeForJob`，结算走 `settleBill`，全部实际持久行断言）。

| 断点 | 持久状态（已断言实际行） | 重试/后续结果 |
| --- | --- | --- |
| 正常批准完成 | Job(adapter=agent-runtime, cpus/memMb) + 恰好 1 条 reservation（reservedFen==bill.frozenFen==wallet.frozenFen）+ TaskBill running + window.activeCount=1 | 同参重试返回同 id 不重复占用；completed close → bill settled、reservation closed(consumed==bill.actualFen)、window reserved 0/consumed/activeCount 0、wallet frozen 0、run.billingSettledAt、账单数仍为 1 |
| CPU/内存变更重试 | reservation 原行不变 | `reservation_idempotency_conflict`，无新行 |
| failed / cancelled | bill running、reservation reserved、wallet frozen>0 | 全额退款（frozen 0、available 原值）、reservation closed(consumed 0)、window 释放、重复 close 幂等、结算分录仅一条 |
| 本地冻结拒绝（空钱包） | Job 已建、无 TaskBill、reservation 已建（预留先于冻结） | run failed + close → reservation closed(consumed 0)、window 释放、wallet untouched（InsufficientBalanceError） |
| 资金冻结结果 unknown（镜像丢失） | bill 被删、wallet frozen>0、reservation reserved、run funding_unknown | reconcile 后 run 仍 funding_unknown、billingSettledAt null、wallet 不退款、reservation 不清零、window 不动、无第二账单、无 settle 分录 |
| 执行状态未知（run 仍 approving） | 全部行保持 | closeRuntimeBilling("cancelled") 为无操作：bill running、reservation reserved、frozen 不动 |
| 结算故障（wallet 行丢失） | close 抛错后 bill 仍 running、run 未 settled、reservation 仍 reserved | 恢复后重试一次成功：bill settled、reservation closed 一次、wallet 精确复原、settle 分录恰好 1 条 |
| 两组织 + 并发上限 | A(maxConcurrent=1) 第二次真实 funding 抛 `organization_concurrency_limit`：Job 在、预留无、账单无 | B 组织不受影响，预留/账单各自独立 |

## 追加（第 2 轮）：CI `agent-guards` 失败的真实根因 —— P1008 被当成永久失败

首轮推送后 PR #212 的 `agent-guards` 在哨兵库上失败：`organization billing integration (WB-03a)` 的 `concurrent reserves for the same org both succeed` 报

```
Operations timed out after `N/A`. Context: The database failed to respond to a query within the
configured timeout — see https://pris.ly/d/sqlite-connector ... Database: /tmp/biomni-wb03-*/wb03.db
（duration_ms 5033，恰为 SQLite 默认 5s busy timeout）
```

本机 7/7 通过、CI 单点失败，先证明不是断言写错，再证明不是环境噪声：用独立连接 `BEGIN IMMEDIATE` 占住写锁 9s 做确定性探针（临时脚本已删，不入库），拿到真实错误：

```
name=PrismaClientKnownRequestError  code=P1008  clientVersion=5.22.0  elapsed_ms=5489
```

`retryTransaction` 当时只重试 `P2002/P2034/P2028` + `organization_policy_changed_retry`，**P1008 直接逃逸**。后果不只是测试红：SQLite 单写库下两个真实 caller（runtime/HPC）并发预留在锁等待上会收到硬失败，而不是排队成功。

修复（`usage.ts`，协议与 schema 零改动）：把 `P1008` 纳入可重试集合。重试安全性不靠假设——该事务未提交、已被回滚；重复占用由 version CAS 兜住（`updateMany` 带 `version` 条件，抢占失败即 `organization_policy_changed_retry`，不会写出第二条 reservation）。

新增回归用例 `a transient SQLite write lock is retried instead of surfacing P1008`：另一进程真实持锁 5.6s（> 5s busy timeout），断言 reserve 最终成功、`elapsed >= 5000`（证明确实被阻塞过一轮、走的是重试而非无竞争）、reservation 恰好 1 条、`window.activeCount=1`。

反向验证（证明用例不是永真）：把 `P1008` 从重试集合移除后重跑，该用例失败且报错文本与 CI 完全一致；恢复后 8/8 通过。

## 命令与退出码（本机实跑）

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/organization-usage.test.ts tests/agent-runtime-billing.test.ts tests/organization-runtime-billing-chain.test.ts
→ # tests 23 # pass 23 # fail 0；exit 0

python -B scripts/check-organization-test-isolation.py
→ 5 个套件 38 项全过（含 billing-integration 8 项，第 3 项即上述锁重试用例）
  {"inherited_database_unchanged": true, "sentinel_sha256": "6448bb26…", "test_exit_code": 0}；exit 0

node node_modules/typescript/bin/tsc --noEmit --incremental false
→ exit 0
```

## 未做范围 / 交主控事项

- 真实 Go 资金服务（control authority）不可用：control 冻结/结算分支仅由现有单元与协议分支覆盖，未验收真实钱包，transport stub 不冒充真实资金验证。
- 哨兵脚本 `scripts/check-organization-test-isolation.py` 的 TESTS 名单建议追加 `tests/agent-runtime-billing.test.ts` 与 `tests/organization-runtime-billing-chain.test.ts`（脚本归主控，本分支未改）。
- DST/跨日窗口释放由 `organization-billing-integration.test.ts` 既有用例覆盖（真实 caller 不暴露 now 注入点，链路层不重复构造时钟）。
- `closeRuntimeBilling` 中「control 冻结成功但本地镜像未持久」的 unknown 保护为既有行为，本包只加测试固化，未改核心文件。
- QC-02 天河（`hnyy_lc@25.8.100.23`）只读探针：本机 `~/.ssh` 只有 `known_hosts`，无任何私钥、无 `csns-th` 主机配置；`ssh -o BatchMode=yes -o ConnectTimeout=8` 返回 `Permission denied (publickey,password)`。因此本轮**未执行**任何探针命令，天河环境继续记 `environment_unverified`，不由本包转成已验证。QC-02 属 Qclaw 包，未越权代做。
