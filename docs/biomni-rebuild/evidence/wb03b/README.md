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

---

# WB-03R 增补（2026-10-23）：首次资源快照、历史兼容、迁移负例与 unknown 真实次序

## 回执（按 28 号启动令门禁）

- owner：WorkBuddy
- 独占工作树：`D:/tmp/biogenius-merge`（未动他人工作树；原 WIP 保留）
- branch：`workbuddy/biomni-wb03b-real-chain-20261022`（继续原分支，未 rebase、未混入 UI/main）
- 修复起点：`c81c64582d7f20763271546df2461717fc306ee5`（任务书固定）；本分支已推送的合法后继 `e4b75a37e45bddf4ec2a1af7c32accbbaa94cea0`（2026-10-23 03:53 由前一轮定时任务推送，仅动独占清单文件）；本轮新 head 推送后以远端为准
- PR：仍为 #212，base `codex/biomni-review-wave207-210-20261022` 不变
- git status：提交前工作树干净（仅本轮授权文件改动）

## 变更文件（全部在 WB-03R 授权清单内）

| 文件 | 变更 |
| --- | --- |
| `src/lib/organizations/usage.ts` | 幂等改为比较**首次快照列**（不再以可变 Job 为据）；首次预留事务内持久化 `cpus/memMb` 快照；首次校验 Job/Project owner 与输入一致、Job 资源与输入一致；历史 NULL 快照 → `reservation_snapshot_unknown`；close 不检查快照仍可收敛 |
| `prisma/schema.prisma` | 仅 `OrganizationUsageReservation` 增加 `cpus Int?` / `memMb Int?`（注释声明 NULL=迁移前历史，禁止伪造） |
| `prisma/sql/20261023_organization_reservation_resources.sql` | 新增：幂等 ALTER ×2 + 三个触发器（INSERT 需合法资源；UPDATE 仅放行 status/consumedFen/closedAt；INSERT OR REPLACE 覆写现有 id/jobId 拒绝） |
| `scripts/apply-biomni-schema.py` | 只注册/校验该增量：触发器期望文本硬编码（防篡改 SQL 文件）、ALTER 幂等执行 + 已有列类型必须 INTEGER、同名触发器 SQL 不一致即拒绝、行数不变校验沿用；未动其他迁移 |
| `tests/test_organization_reservation_migration.py` | 新增 8 项迁移负例（纯 sqlite3，不生成 Prisma client，不触碰共享 node_modules） |
| `tests/organization-usage.test.ts` | 快照持久断言；主控复现场景修后语义（改 Job 999/999999 → 新资源重试拒绝、首次资源重试仍复用）；新增首次预留 Job/Project 负例 4 档；历史 NULL 行隔离 + close 收敛 |
| `tests/organization-billing-integration.test.ts` | 各用例补生产形态的 Job 行（先建 Job 再 reserve） |
| `tests/organization-runtime-billing-chain.test.ts` | unknown 用例重写为真实 `fundApprovedRuntime`（reserve 先于 freeze，control transport stub 模拟响应丢失）；断言 reconcile 隔离、无第二账单、无结算分录、close 拒绝 `runtime_control_funding_outcome_unknown` |
| `docs/biomni-rebuild/evidence/wb03b/` | 本增补 |

## 主控复现的修后语义

复现序列：CPU1/mem512 首次 reserve → Job 改为 999/999999 → 按新值重试。
- 修前：accepted + sameReservation=true（Job 当前值被当作首次快照）。
- 修后：首次预留把 `cpus=1,memMb=512` 写进快照列（事务内持久化）；重试比较快照 → `999/999999` ≠ 快照 → `reservation_idempotency_conflict`；按首次资源（1/512）重试 → 仍复用原预留（合法幂等）。Job 后续如何变化均不影响判定。

## 验证（本机实跑，全部真实命令与退出码）

| 命令 | 结果 |
| --- | --- |
| `tsx --test --test-concurrency=1` 四个 TS 测试文件 | **33/33 pass，exit 0**（以新 head 重跑，非沿用旧徽标） |
| `python -B -m unittest discover -s tests -p test_organization_reservation_migration.py -v` | **8/8 OK，exit 0** |
| `python -B scripts/check-organization-test-isolation.py` | `{"inherited_database_unchanged": true, "test_exit_code": 0}`，exit 0（哨兵 sha256 6448bb26…） |
| 预设哨兵 DATABASE_URL 实跑 `agent-runtime-billing` + `organization-runtime-billing-chain` | exit 0，`sentinel_unchanged True`（字节级） |
| `tsc --noEmit --incremental false` | exit 0 |

## 项目归属（身份）单独证据

任务书指出快照列不证明项目身份历史不可变。归属校验独立于快照、每次 reserve（首次与重试）都执行：Job 存在、`job.userId === input.userId`、Project 存在、`project.userId === input.userId`；首次另要求 Job 资源与输入一致。负例：`cross-owner-job` / `cross-project-job` / `resource-drift-job` / `ghost-job` 全部 `reservation_job_mismatch` 且零预留落库（organization-usage.test.ts）。

## 迁移设计要点

- 快照列 NULL 仅允许存在于迁移前历史行；INSERT 触发器强制新行合法资源（cpus≥1, memMb≥1），因此 NULL 语义明确且不可伪造（UPDATE 触发器把 `NEW.cpus IS NOT OLD.cpus` 一并封死，含回填路径）。
- `INSERT OR REPLACE` 绕过 UPDATE 触发器——`no_replace` 触发器对同 id/jobId 的 INSERT 直接 abort，封死 REPLACE 改写路径。
- 仅 `status/consumedFen/closedAt` 可变（close 策略字段），其余列 UPDATE 一律 abort。
- 迁移幂等：ALTER 先查列（已有列必须 nullable INTEGER，否则 fail-closed 回滚）；重复 apply 字节级 no-op；事务失败回滚不损坏库（负例覆盖：伪造同名触发器、列类型 TEXT、失败后行数/数据/列集不变）。
- Prisma client 仅在本工作树私有 node_modules 重新生成；迁移测试纯 sqlite3，不生成 client。

## 未验收 / 移交主控

- 真实 Go 资金服务仍未验证：unknown 用例的 transport stub 只证明协议分支，未宣称真实钱包行为。
- 哨兵脚本 `check-organization-test-isolation.py` 的 TESTS 名单仍为 4 个文件（脚本归主控）；建议追加 `agent-runtime-billing.test.ts`、`organization-runtime-billing-chain.test.ts`。本轮已另行提供两文件在预设哨兵 URL 下的实跑证据。
- WB-03c（coupon / Go 权威边界）未开工，未占用其文件。

---

# WB-03R2 增补（2026-10-23）：审计短语回归、SQL 类型门禁、审批 route 链路、并发与 readiness

## 回执

- owner：WorkBuddy；独占工作树 `D:/tmp/biogenius-merge`
- branch：`workbuddy/biomni-wb03b-real-chain-20261022`；patch_start_sha `b6f8a2fb3cee03af2e7651fb4807f762d0187de3`；新 head 推送后以远端为准
- PR 仍为 #212，base 不变；未碰 approve route / runtime billing / wallet / workflow / 主控 workflow

## 变更文件（全部在 31 号授权清单内）

| 文件 | 变更 |
| --- | --- |
| `scripts/apply-biomni-schema.py` | ① 拆分错误类别：审计触发器恢复原短语 `organization audit enforcement`（旧 test_biomni_migration.py 两项断言修复），reservation 用独立短语 `reservation enforcement`；② snapshot_required 期望文本同步 typeof/正数/2^53-1 门禁 |
| `prisma/sql/20261023_organization_reservation_resources.sql` | snapshot_required 触发器加 `typeof(NEW."cpus"/"memMb") <> 'integer'`、`> 9007199254740991` 上界 |
| `src/lib/organizations/usage-errors.ts` | 新增：`OrganizationPolicyError` 抽离（避免 reservation-schema ↔ usage 循环导入；usage.ts re-export，公开签名不变） |
| `src/lib/organizations/reservation-schema.ts` | 新增 readiness 模块：列类型/可空/主键校验 + 三个触发器语义正则（空白容忍、伪同名弱触发器/缺触发器均 not ready）；`assertReservationSchemaReady` 进程级 fail-closed gate，首次预留前从 usage.ts 调用 |
| `src/lib/organizations/usage.ts` | 首次预留路径接入 readiness gate（`reservation_schema_not_ready`） |
| `tests/test_organization_reservation_migration.py` | 类型门禁负例扩至 15 组：REAL/TEXT/BLOB/NULL/0/负数/2^53/2^53+1，并断言实际存储 `typeof()='integer'`（含 2^53-1 合法边界） |
| `tests/organization-usage.test.ts` | 迁移前历史行改在触发器安装前预插（真实形态）；新增同 job 并发 reserve 负例（恰一条预留、额度只加一次）；新增 db-push-only readiness 负例 |
| `tests/organization-billing-integration.test.ts` 等 5 文件 | before 统一按部署顺序执行：db push（列）→ apply-biomni-schema.py --apply（触发器） |
| `tests/organization-runtime-approval-chain.test.ts` | 新增：从 approve route POST 进入的真实 unknown 链路 |
| `docs/biomni-rebuild/evidence/wb03b/` | 本增补 |

## 五项必做结果

1. **旧迁移回归恢复**：`python -B -m unittest tests` 旧 10 项 OK（含两项伪触发器/错误唯一索引断言），新 8 项 OK；两套件各自独立运行、不相加。
2. **SQL 类型门禁**：修前主控实测 `CPU=1.5 / 'not-an-integer' / 内存512.5 / 9007199254740992` 全部被接受；修后 15 组负例全部 `sqlite3.IntegrityError: organization_reservation_snapshot_required`，且合法行存储类型断言 `typeof()='integer'`；`9007199254740991`（2^53-1）合法通过。幂等重apply、伪同名触发器拒绝、失败回滚、历史 NULL close 负例全部保持通过。
3. **unknown 走真实审批 API**：`tests/organization-runtime-approval-chain.test.ts` 用签名 session token（SESSION_SECRET 测试密钥）+ locked plan + 真实 hashPlanInputs 哈希 + budget/预检通过后 POST route；control transport stub 模拟响应丢失；断言真实 HTTP 503 + `funding_outcome_unknown`、run 状态由 route catch 落库（测试零手工 update）、事件序列 `approval_evidence → funding_outcome_unknown(reason=control_freeze_unconfirmed)`、恰一条 Job/预留（含快照列）、无 TaskBill、control 模式钱包不动、reconcile 后仍隔离、重复 POST 409 且无第二冻结/第二预留。stub 仅证明协议分支，真实 Go 仍未验证。
4. **两个边界**：① 同 job 并发 reserve（Promise.all 两次）→ 同一预留 id、`reservedFen=60`、`activeCount=1`、预留数 1——no_replace 触发器的唯一约束由 retryTransaction 的 P2002 重试 + 幂等回查收敛（乐观锁 version 在重试路径合法递增，不作为恰好一次断言维度）；② `reservation-schema.ts` readiness：真实库 ready=true；db-push-only 形态（列在触发器缺）ready=false 并给出 `missing_trigger:*`，`assertReservationSchemaReady` 抛 `reservation_schema_not_ready`。部署顺序文档化：db push → apply-biomni-schema.py --apply → serve；入口为 usage.ts 首次预留 gate。
5. **验证（本机实跑）**：

| 命令 | 结果 |
| --- | --- |
| tsx 5 个测试文件（--test-concurrency=1） | **36/36 pass，exit 0** |
| `python -B -m unittest …test_biomni_migration.py` | 10/10 OK |
| `python -B -m unittest …test_organization_reservation_migration.py` | 8/8 OK |
| `python -B scripts/check-organization-test-isolation.py` | `inherited_database_unchanged: true`，test_exit_code 0 |
| 预设哨兵 URL 实跑 billing+chain+approval-chain | exit 0，`sentinel_unchanged True` |
| `tsc --noEmit --incremental false` | exit 0 |

## Coupon 只读调用图（31 号允许范围）

- `src/lib/ops/biomni/entitlement-idempotency.ts`：纯合同层——`Coupon`/`CouponScope`/`CouponState` 类型与状态机校验，无 Prisma model、无发行/兑换路径、无 Go 接口。
- `src/lib/ops/biomni/catalog.ts:40`：后台目录项 `coupons` status=blocked（"暂无兑换/幂等合同；不调用第三方支付接口"）。
- `src/lib/ops/biomni/backend-e2e-acceptance.ts:114`：仅目录名引用。
- `prisma/schema.prisma`：无 Coupon model。
- 结论：现有 coupon 只有纯合同，没有真实发行/兑换模型或 Go 接口；WB-03c 语义与文件锁待主控签发，本轮未创造任何金额/兑换语义。

## 未验收 / 移交

- 真实 Go 资金服务仍未验证。
- 主控 workflow/哨兵包装器接 approval-chain 测试名：`tests/organization-runtime-approval-chain.test.ts`。
- 真实 Linux/科学输入缺口不变。
