# Broker 接口合同 + #363–#366 差距矩阵（2026-10-30）

> **性质：提案与盘点，不是验收。** 未改代码、未 commit、未 push。
> 工作树 `E:\ResDomain\_tmp\a1-binding-v2-20261030`：
> - 仓库内工作树 HEAD = `70375874`（slice B 的 pre-squash 提交）；其内容已通过 **#366 合入 main `ae612e88`**。
> - 因此下文"已实现"以工作树内容为准，并标注真实 main 基线。

---

## 1. #363–#366 已实现盘点

### 1.1 #363 回执入库 + 一次性消费（`710b2891`）

| 位置 | 内容 |
|---|---|
| `prisma/schema.prisma` | `AgentModelRegistrationReceipt`：`receiptId`(PK)、`runId`、`revisionId`、`policyHash`、`model`、`configVersion`、`receiptToken`、`payloadJson`、`issuedAt`、`validUntil`、`status`、`consumedAt`、`workerLeaseToken`、`reservedUntil`、`revokedAt`、`createdAt`、`updatedAt`；索引 `(runId,status)`、`(status,reservedUntil)` |
| `prisma/sql/20261030_a1_registration_receipt.sql` | 纯 additive DDL + 身份列不可变触发器（`receiptId/runId/revisionId/policyHash/receiptToken/payloadJson`） |
| `src/lib/agent/runtime/a1-model-registration.ts` | `loadStoredReceipt`、`consumeReceipt`、`RECEIPT_LEASE_MS=10min`；条件 UPDATE 抢占；撤权/绑定/有效期全部前置 |
| `services/biomni-worker/worker.ts` | 门禁 DB 优先、env 兜底；所有拒绝折叠为 `a1_model_registration_unconfirmed` |
| 测试 | `tests/a1-registration-receipt-store.test.ts`（11 例：首次消费、重复拒绝、同租约幂等、崩溃回收、过期、行/静态表撤销、绑定漂移、并发唯一赢家、env 兜底、迁移幂等+身份不可变） |

### 1.2 #364 close + usage 对账（`c6216dfd`）

| 位置 | 内容 |
|---|---|
| `services/biomni-worker/model_ledger.py` | `close_run_controller`（无 capability 的受控关闭；要求 approval 存在、无 `reserved` 调用、`INSERT OR IGNORE` 幂等）、`usage_summary_controller`（microfen 汇总，无 prompt/响应文本） |
| `services/biomni-worker/ledgered_broker_http.py` | `POST /v1/approved-runs/{run}/revisions/{rev}/close`、控制器 `GET .../usage`；`BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN`（<32 字符或未设置 → 404，错误 token → 403） |
| `src/lib/agent/runtime/a1-model-close.ts` | `modelCloseConfig`（`BIOGENIUS_A1_MODEL_CLOSE=1` + `BIOGENIUS_A1_MODEL_BROKER_URL` + token）、`closeModelLedger`、`readModelUsage`、`diffModelUsage`、`recordModelCloseAfterTerminal`（写 `model_ledger_closed`，永不抛）、`reconcileModelLedgerUsage`（写 `model_ledger_usage_diff`，不改账） |
| `services/biomni-worker/worker.ts` | completed/cancelled/reconcile 终态后置调用；`markExecutionUnknown` 故意不 close |
| `src/lib/agent/runtime/billing.ts` | `reconcileRuntimeBilling` 末尾 best-effort 调用 |
| 测试 | `tests/a1-model-close.test.ts`（6 例）、`tests/test_ledger_close_controller.py`（1 例） |

### 1.3 #365 撤权（`3b989abc`）

| 位置 | 内容 |
|---|---|
| `a1-model-registration.ts` | `readRegistrationRevocation`（`REVOKED_IDS` 逗号/JSON 数组、`REVOCATION_URL`、`REVOCATION_TOKEN`）、`assertRegistrationNotRevoked`（静态命中 → revoked；URL POST `{receiptId,runId,revisionId,policyHash}` + Bearer，3s AbortController，仅 2xx `{revoked:boolean}`；TLS 或 loopback） |
| 测试 | `a1-registration-revocation.test.ts`（8 例，含真实 3s 超时）、`a1-model-registration.test.ts`（6 例） |

### 1.4 #366 / slice B v2 绑定 + kid（`70375874` pre-squash；#366 已合入 `ae612e88`）

| 位置 | 内容 |
|---|---|
| `a1-model-registration.ts` | `RegistrationReceiptPayloadV1/V2`（V2 增 `keyId/provider/region/locked/organizationId/credentialScope`）、v2 五字段逐项绑定、`locked===true` 强制、`parseRegistrationKeys`/`loadRegistrationKeys`/`receiptKeyId`/`selectRegistrationKey`（`platformConfig: model-routing/a1-registration-keys`） |
| `worker.ts` | 选 key 后再验签；未知/缺失/退役 kid 一律拒绝，不回落到单 secret |
| 测试 | `tests/a1-binding-v2.test.ts`（8 例，含脱敏断言） |

---

## 2. 差距矩阵

| 能力 | 已实现（可复现测试） | 待联调（有代码，无真实端点） | 缺失（无实现） |
|---|---|---|---|
| 签发 receipt | 验签/HMAC/有效期/绑定（v1+v2） | — | **签发端点、broker 私钥、issuance 审计** |
| 回执入库/消费 | 表 + 条件消费 + 租约回收（#363） | 生产库迁移执行 | **admin 写入/回收 API** |
| `kid` 轮换 | key map 解析 + 按 kid 选择（B） | key 分发通道 | **kid 查询端点、轮换协议、双人审批** |
| 撤权 | 静态表 + 查询式 POST | 真实 broker 撤权服务 | **推送/订阅、撤权事件流、撤权 DB** |
| 能力表/区域/组织 | v2 字段绑定 | 由 receipt 自述 | **provider×region 能力表、组织权限源** |
| close | 仓库内 broker 路由 + 平台后置调用（#364） | 外部 broker 等价路由 | **close 的真实幂等键与回执校验** |
| usage 对账 | `/usage` 汇总 + fen↔microfen 差异记录（#364） | 真实 provider usage | **provider 发票级对账、自动纠偏策略** |
| 凭据保管 | 无日志泄漏（脱敏测试） | 运行时密钥目录 | **受控凭据目录/权限模型/吊销流程** |

---

## 3. 统一接口合同（**proposed**，未实现）

所有请求均要求：`Authorization: Bearer <token>`、`Idempotency-Key`（UUIDv4）、`X-Biogenius-Run-Id`、`X-Biogenius-Revision`。响应统一 `{ok:boolean, code?:string, ...}`；错误码见 §3.7。

### 3.1 签发 receipt（proposed）

`POST /v1/model-registrations/receipts`

```json
{
  "schemaVersion": 2,
  "runId": "uuid", "revisionId": "rev_1", "revision": 1,
  "policyHash": "64hex", "configVersion": 3,
  "provider": "deepseek", "region": "cn-north", "locked": true,
  "organizationId": "org_1", "credentialScope": "model:chat",
  "validitySeconds": 3600
}
```
响应 `201`：
```json
{ "receiptId": "rcpt_...", "keyId": "kid-2026-10", "schemaVersion": 2,
  "receipt": "<base64url(payload)>.<base64url(hmac)>",
  "issuedAt": "2026-10-30T00:00:00.000Z", "validUntil": "2026-10-30T01:00:00.000Z" }
```
规则（proposed）：
- **私钥只在 broker**；平台只持 `kid` 与验签所需公钥/对称 key（当前为对称 HMAC，见 §4 的风险说明）。
- 同一 `runId` 重复签发：若 `policyHash` 与 `configVersion` 不变 → 幂等返回同一 `receiptId`；否则 `409 registration_conflict`。
- `validitySeconds` 上限由 broker 策略决定（建议 ≤ 2h），平台不得申请更长。
- 签发必须写审计：`receiptId/runId/policyHash/keyId/issuedAt/requester`。

### 3.2 `kid` 查询与轮换（proposed）

- `GET /v1/model-registrations/keys` → `{keys:[{kid, algorithm:"hmac-sha256", notBefore, retiredAt?}], nextRotationAt}`（**不返回密钥材料**）。
- 轮换协议：broker 先生成新 `kid` → 与旧 key 并行（**双 key 窗口 ≥ 平台最大 receipt 有效期**）→ 平台配置 `a1-registration-keys` 同时含两把 → 旧 key `retiredAt` 生效后平台移除。
- 平台侧约束：key map 必须有 ≥1 个未退役 key；`retiredAt` 之后拒绝；未知 kid 拒绝（已在 B 实现）。

### 3.3 撤权查询与推送（proposed）

- 查询（已有形态）：`POST /v1/model-registrations/revocation`，body `{receiptId,runId,revisionId,policyHash}` → `{revoked:boolean, decidedAt}`。
- 推送（proposed）：broker → 平台 `POST /api/internal/a1/registration-revocations`，body `{eventId, receiptId, reason, decidedAt, signature}`，`Idempotency-Key=eventId`；平台落库 `AgentModelRegistrationRevocation(receiptId unique, reason, decidedAt, eventId unique)` 并即时拒绝新派发。
- 语义：撤权**对新派发生效**；已在执行中的运行需 `close`+终止（§3.5）。

### 3.4 能力表与组织权限（proposed）

- `GET /v1/model-registrations/capabilities?provider=&region=` → `{models:[{model, contextTokens, supports:{stop,temperature,tools}}], region, locked}`。
- 组织权限：`GET /v1/model-registrations/organizations/{orgId}` → `{allowedProviders:[], allowedRegions:[], credentialScopes:[], maxCostMicrofen}`。
- 规则：签发时 broker 必须用**自己的**能力表复核 receipt 声明的 `provider/region/model`，不能只信平台请求。

### 3.5 close 与 usage（proposed）

- `POST /v1/approved-runs/{run}/revisions/{rev}/close`，`Idempotency-Key` 必须由调用方生成并在重试中复用；响应 `{closed:true, closedAt, unresolvedReservations:0}`。
- `GET /v1/approved-runs/{run}/revisions/{rev}/usage` → `{committedCostMicrofen, reservedCostMicrofen, maxCostMicrofen, calls, runClosed, reconciliationReady}`。
- 幂等：重复 close 返回同一结果；`reserved>0` → `409 ledger_run_unresolved`（已知）。
- 重试：平台侧 best-effort，指数退避 ≤3 次，仅对 5xx/超时重试；4xx 不重试并记录 `model_ledger_closed{closed:false, code}`。
- 对账：`reconciliationReady && ledgerFen == billActualFen` 才算闭合；差异只记录 `model_ledger_usage_diff`，人工复核后走既有账务流程，平台不得自动改账。

### 3.6 重放与超时

- receipt 一次性（#363）；`Idempotency-Key` 仅保证同键幂等，不替代 receipt 消费。
- 超时：撤权查询 3s（已实现）；close/usage 建议 5s；签发建议 10s；全部必须 fail-closed。

### 3.7 错误码（proposed，与现有实现对齐）

| 码 | HTTP | 含义 |
|---|---|---|
| `registration_unconfirmed` | 409 | 平台侧统一码（内部细节不外泄） |
| `registration_conflict` | 409 | 同 run 不同 policy 重复签发 |
| `registration_key_unknown` / `registration_key_retired` | 409 | kid 不可用（平台侧表现为 unconfirmed） |
| `registration_revoked` | 409 | 已撤权 |
| `registration_receipt_expired` | 409 | 过期 |
| `registration_binding_mismatch` | 409 | 绑定不符 |
| `ledger_run_unresolved` | 409 | 仍有未结算预留 |
| `broker_controller_token_invalid` | 403 | 控制器 token 错误 |
| `broker_route_not_found` | 404 | 路由未启用 |

> 平台向用户/日志暴露的**只有** `a1_model_registration_*` 稳定码；broker 码不得透传到 run 的错误消息（B 的脱敏测试已断言）。

---

## 4. 密钥保管（proposed）

| 项 | 要求 |
|---|---|
| 存放 | 受控凭据目录（如 `/etc/biogenius/a1/`），`0400`、owner=`biogenius`、root 只读；或由 systemd `LoadCredential=` 注入临时文件 |
| 轮换 | 双 key 窗口；`retiredAt` 后强制移除；轮换需两人审批与变更记录 |
| 失效 | 泄露 → 立即 `retiredAt=now`、吊销所有在途 receipt、`close` 全部活跃 run、重新签发 |
| 禁止 | 不进聊天、不进仓库、不进 CI 日志、不进错误消息、不进 `agentRunEvent` |
| 责任边界 | **broker**：持有签发私钥/对称 key、能力表、撤权决策、usage 权威；**platform/worker**：只持验签所需 key 与控制器 token，负责消费、拒派发、close 调用、差异记录；**run 进程**：只持自己的 capability，绝不接触 receipt key |

当前实现的差异：`BIOGENIUS_A1_MODEL_REGISTRATION_SECRET` 仍是**对称 HMAC key**，且与 receipt 同处部署环境——能读 env 者即可自签。合同层面建议改为**非对称签名**（broker 私钥 / 平台公钥），否则"签名"只防篡改、不防伪造。

---

## 5. 真实联调前置条件与验收证据清单

**前置（必须先由用户/运维提供）**
1. 真实 broker base URL（https，非 loopback）与控制器 token。
2. broker 侧签发端点、`kid` 列表端点、撤权端点、close/usage 端点**真实可用**（非模拟）。
3. 对称/非对称密钥的分发通道与权限（§4）。
4. `platformConfig: model-routing/a1-registration-keys` 的写入流程（管理员 + 变更审计）。
5. provider×region 能力表与组织权限的真实数据源。
6. 一台真实 Linux worker（cgroup v2、`NoNewPrivs`、非 root、UID 匹配）与可用的付费调用预算。

**证据链（每步都要可定位）**

| 步骤 | 证据 |
|---|---|
| 注册 | broker 注册请求/响应、`receiptId`、`kid`、`policyHash`、`issuedAt/validUntil` |
| 签发 | 平台 `AgentModelRegistrationReceipt` 行、审计记录、key map 版本 |
| 消费 | DB `status=reserved` + `workerLeaseToken`、并发/重放负例输出 |
| 执行 | RPC run 行、capability、cgroup 证明、provider 真实 usage |
| 撤权 | broker 撤权事件、平台拒绝新派发的请求日志（含时间戳） |
| 终止 | run 终态、`model_ledger_closed` 事件、`close` 幂等重试记录 |
| 对账 | `usage` 快照、`taskBill` 行、`model_ledger_usage_diff` 事件、人工复核结论 |

---

## 6. 没有真实端点/私钥就无法完成的部分（不得以模拟充当证据）

1. **真实签发**：私钥在 broker；仓库内只能用测试 secret 自签，属契约级验证。
2. **真实撤权**：静态列表是启动快照，URL 端点目前只有自建服务；无 broker 推送即无"实时撤权"证据。
3. **真实 `kid` 轮换**：key map 可由运维写入，但没有 broker 侧轮换协议与双 key 窗口演练。
4. **provider/region 能力与组织权限**：v2 字段目前由 receipt 自述，未与 broker 能力表交叉核验。
5. **provider usage / 发票级对账**：仓库内 `/usage` 是保守估算（`approved-conservative-rate`），不是 provider 账单。
6. **真实 Linux 隔离**：cgroup、`NoNewPrivs`、非 root 等只有代码门禁与单测，无真实主机证据。
7. **close 的真实幂等键**：仓库内 broker 的 close 是我们自己的实现，外部 broker 是否等价未知。

任何用 mock/stub/自建服务换来的"通过"，只能记为**契约测试证据**，不能写进 T05/T07/T15/T26 验收。
