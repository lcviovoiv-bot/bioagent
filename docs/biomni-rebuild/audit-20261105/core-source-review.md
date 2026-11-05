# BioGenius A1 dispatch 源码核对（固定 SHA）

审查基准：`biogenius` Git SHA `614f223784f3dc48daa777192fe4237ca8aca1b7`。以下为 `git show <SHA>:<path>` 静态核对；当前 checkout HEAD 是另一 SHA 且存在大量未合并/冲突文件，未用 checkout 内容冒充固定版本。只读审查；没有改业务代码、运行服务、安装依赖或调用付费接口。

## 最新故障：`a1_model_registration_unconfirmed`

**触发点与语义。** [`services/biomni-worker/worker.ts`](../../../biogenius/services/biomni-worker/worker.ts) `workOneAgentRun`/worker A1 执行分支（固定版本约 136–195 行）先取 `agentModelApproval` 并 `verifyA1ModelPolicy`，随后校验凭证，再计算执行快照、验证 submission、准备输入并进入 adapter。该错误是在模型/外部 broker dispatch 前的 fail-closed 拒绝；不是 Biomni 模型本身返回的错误。

**统一错误码掩盖的分支。** 该分支（约 145–194）在这些情况下会拒绝：没有已批准模型策略 `policyHash`；撤销配置或注册 secret 未配置/不合格；receipt 不存在/格式无效/已过期/绑定的 run、revision 或 policy 不一致；receipt 已撤销、已消费或不能 claim；stored receipt 表/PlatformConfig keyring 不可用；receipt 的 `kid` 缺少、未知或已轮换掉；broker 撤销查询超时/返回错误。receipt 处理外围 `catch` 把任意异常都重抛为 `a1_model_registration_unconfirmed`，包括实现/数据库异常，所以仅凭该码无法判断应修环境配置、登记数据、迁移还是基础设施。验证器在 `src/lib/agent/runtime/a1-model-registration.ts`：`registrationSecret` 约 122 行；`readRegistrationRevocation` 132；`readRegistrationEvidence` 162；撤销检查约 190 起；`verifyRegistrationReceipt` 约 260 起；`loadStoredReceipt` / `consumeReceipt` / keyring 读写位于文件后段。底层区分 receipt invalid/revoked/expired/consumed/key unavailable 等错误，但 worker 有意压平。

**当前配置入口。** 环境变量名称须由部署清单核对，不得猜测/回显值：`BIOGENIUS_A1_MODEL_REGISTRATION_SECRET`；其一需有 `BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS`（可解析的非空 ID 列表），或 `BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL`（远端必须 HTTPS；仅 loopback 测试可 HTTP），可选 `BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_TOKEN`；legacy receipt `BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT`。stored receipt 版本从 `platformConfig` 的 `model-routing/a1-registration-keys` 读取 key rotation map，并要求 receipt `kid` 能解析；不能因 kid 缺失而退回单 secret。worker 优先读 stored receipt，只有查不到记录才尝试 legacy env receipt。schema/delegate 未暴露/不可用与“无记录”在 `loadStoredReceipt` 路径可能难区分，需联查迁移状态及表记录。相关 schema/migration：`src/lib/agent/runtime/a1-model-registration-store.ts`、`src/lib/agent/runtime/a1-model-register.ts`、`prisma/sql/20261102_a1_model_registration.sql`、既有 `prisma/sql/20261030_a1_registration_receipt.sql`；先对已部署迁移账本和 schema 做只读比对，不可盲目 `db push` 或重复施加 SQL。

## A1 端到端接线现状及断点

1. **冻结审批/策略绑定**：worker 依据当前 run、revision、user/project、input hash 校验 `agentModelApproval`，要求 policy hash。策略验证与 registration receipt 是两个独立条件；前者通过不能证明 broker 已登记模型。
2. **registration / revocation gate**：stored receipt 优先，签名 receipt 绑定 run/revision/policy；keyring 解析签名 key；校验撤销状态并 claim receipt。legacy 环境变量 receipt 也必须签名匹配，并有撤销来源。缺失/异常 fail closed。
3. **snapshot / input / sandbox**：门禁通过后 worker 重新 hash plan、校验 submission、复核审批证据和 reference mounts，再获取 dispatch authority； adapter `executeApprovedPlan` 约 223–230 行要求 A1 `prepareA1Dispatch` 返回 envelope，核对 request digest/ticket/dispatchId 后才发 HTTP 请求。失败后的事件与执行未知路径须保持 requestDigest、dispatchId、run/revision 绑定，不能把裸 HTTP 错误当成“零执行”。
4. **事件与运行状态**：worker 将运行/远程观察结果记录事件；执行已发出的歧义需保留 `execution_unknown`，并通过恢复状态核对 requestDigest。不要只读状态字符串或客户端 `cleanupVerified` 就接受为终态。
5. **broker outcome → 账务断点（已证实）**：`services/biomni-worker/adapter.ts` `getApprovedRunStatus` 约 303–333 行对 authorized-v2 发只读 GET，但明确在 327 行返回 null（“v2 terminal evidence/cleanup verification has not yet been integrated”）；只有 reviewed-v1 才继续解析状态。故当前 worker/reconciler 不能从 authorized-v2 获得可结算终态或清理证明。固定 SHA 的 `tests/scientific-data-adapter.test.ts` 约 272–337 行实际断言：A1 registration 拒绝已触发、错误码正确、但 `billingSettledAt=null` 且 wallet `frozenFen=1000`。同 SHA 的 `acceptance-progress.json` 明确标注为 `direct_positive_financial_gap`，并将根因指向 `adapter.ts:304-333`。不是门禁应放开，而是需补齐安全结算闭环。

## 安全排障/恢复步骤（生产操作前先由维护者执行）

1. 只读记录 run ID、revision ID、policy hash、input hash、worker image/commit、lease 状态、最近事件序号与错误码；核对错误是否发生在 dispatch envelope / HTTP POST 之前。不要导出 receipt token、secret、revocation token 或整份环境变量。
2. 用部署平台的 secret 名称/存在性和部署 revision 核对所需配置；只检查是否存在、是否符合长度/解析约束，禁止将密钥打印进日志。确认撤销源至少一种有效、可达；若配置 endpoint，确认 TLS/鉴权和 broker 回应。确认 keyring 中 receipt kid 存在且处于有效轮换期；secret 轮换必须遵循签发端协议并保留验证旧 receipt 所需的有效 key。
3. 只读对照生产迁移账本、Prisma 生成客户端版本、receipt 表及按 run/revision/policy 查出的状态；检查注册方是否确实签发并提交匹配的 receipt。未登记则查找部署中受信 legacy 签发服务。现有 guardian model-register 写入不同的表，不能补足这个前置回执，不能临时伪造 receipt、复用其他 run 的 receipt、置空撤销列表或改库状态。
4. 修复配置/迁移/receipt 后，先在隔离测试数据库验证绑定校验、撤销 fail-closed、过期与重复 claim，以及并发 CAS；再部署 worker 配置。恢复派发前再次确认原 run 没有 broker dispatch 记录、envelope 或活动 lease；如已有任何 POST 或结果未知，先走 recovery protocol，不能重放以“试试看”。
5. **资金解冻策略**：门禁报错本身只说明本地注册检查失败，不能单独作为账务退款凭据。若可证实 POST 从未发生，则新实现应持久化带 run/revision/input/request digest 和 lease 的 pre-dispatch rejection/no-effect 证据，再由账务终结路径以 CAS 幂等结算/释放冻结金额；若 dispatch 是否发生不明，维持冻结及 `execution_unknown`，直到 authorized-v2 返回经过认证、完整绑定的终态及清理证据。禁止人工直接减 `frozenFen`、清 `billingSettledAt` 或用 errorCode allowlist 代替证据。

## 具体源码改造及回归计划（本次未实施）

1. `worker.ts` A1 gate：保留 fail-closed；把 catch 改为记录受限的结构化 `reasonClass`（不得包含 receipt/token/secret），公开错误仍用统一码。补测试覆盖 missing policy/config, malformed/unbound/expired/revoked/consumed receipt, unknown kid, table/config-store unavailable，并证明 adapter POST 计数为 0。
2. `adapter.ts:getApprovedRunStatus` 和 worker reconciler（worker 约 591 行选择协议，约 608–736 行扫描/验证/结算）：实现 authorized-v2 terminal response schema/signature/authentication、requestDigest/run/revision 对应、终态和 cleanup proof 校验；只在明确无执行且 cleanup 被证实后产出可用于账务结算的证据。`execution_unknown` 不得被当成失败。
3. 账务 closure：让已验证的 terminal/no-effect proof 与 run 状态 CAS、`billingSettledAt`、冻结金额释放在同一幂等账务操作中闭合。竞态、重复 reconcile、worker 重启均验证只结算一次。记录 ledger/event 对应 proof digest，不存凭证明文。
4. 部署配置/迁移：将 keyring/receipt issuance、撤销源和 DB schema migration 变成部署 preflight；preflight 输出缺失项名称和状态，不输出秘密；迁移使用现有 migration ledger 顺序执行，失败时停止派发而不自行推进 DB。

建议回归命令（在准备好的隔离环境中运行；本审查未执行）：

```powershell
./node_modules/.bin/tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/a1-model-registration.test.ts tests/a1-registration-revocation.test.ts tests/a1-registration-receipt-store.test.ts tests/a1-dispatch-worker.test.ts tests/scientific-data-adapter.test.ts tests/agent-runtime-reconcile.test.ts
```

目标文件/场景至少包括 `tests/a1-model-registration.test.ts`、`tests/a1-registration-revocation.test.ts`、`tests/a1-registration-receipt-store.test.ts`、`tests/a1-dispatch-worker.test.ts`、`tests/scientific-data-adapter.test.ts`、`tests/agent-runtime-reconcile.test.ts`。预期：无效/缺失凭证仍在 POST 前 fail closed；错误分类可观测但无秘密泄露；合法 receipt 只能为精确绑定 run/revision/policy claim 一次；broker status 缺失/伪造/摘要不匹配/cleanup 未证实仍保持 unknown 和冻结；认证的 terminal no-effect proof 导致一次且仅一次 settlement；重放/并发 reconciliation 不重复退款或扣费。原样的 `scientific-data-adapter` 样本在新闭环前会重现遗留冻结；在闭环后应断言 `billingSettledAt` 非空且 wallet frozen 回到预期基线。

## 证据边界

报告结论基于固定 SHA 源码和该 SHA 下已保存 CI/验收 JSON。没有当前生产 worker 环境变量、登记 receipt、broker 访问日志或实际迁移账本，因此尚不能断定某一 run 具体是配置缺项、kid 轮换、receipt 未签发、迁移未落地或 broker 撤销接口失败；需要部署方按上面的只读核对逐项定位。当前本机 checkout HEAD 不等于审查 SHA，且有用户改动/merge conflict，不能以本机 HEAD 覆盖这些结论。


整合订正见 `A1-REGISTRATION-RECOVERY.md`。合法 v2 在当前 worker 三字段绑定下失败，离线 verifier 回归 8/8 通过。adapter 的 authorized-v2 终态缺口属于已派发后的恢复问题，单次注册前置拒绝与已派发恢复应分别验收。
