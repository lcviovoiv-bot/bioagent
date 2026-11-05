# A1 注册回执：运行、定位与恢复

本页对应 `a1_model_registration_unconfirmed` 的修复与运维。审查基线与完整论证见
`docs/biomni-rebuild/audit-20261105/A1-REGISTRATION-RECOVERY.md`（分支 `docs/biomni-audit-20261105`）。

## 1. 这个错误码是什么意思

worker 在**派发之前**拒绝，对外只有一个码 `a1_model_registration_unconfirmed`，
内部真实原因被刻意折叠以避免门禁被探测。修复后，具体原因以白名单枚举写入
`AgentRunEvent` 的 `a1_registration_refused.reason`（例如
`a1_model_registration_receipt_expired` / `_mismatch` / `_revoked` /
`_claimed` / `revocation_unavailable` / `binding_incomplete`）。
日志与事件**只记录枚举码**，不写 token、payload、密钥或异常原文。

## 2. 先定位，再动手（步骤 1）

按 run ID 核对：运行进程的构建 SHA、worker 启动时间与实际配置来源；回执行数与版本、
签名 key ID、撤权查询结果、租约与关闭栅栏；区分本次尝试与此前尝试。

```bash
# 只读、脱敏的 DB 归因；不打印 token / payloadJson / 密钥
npm run a1:receipt -- inspect --run-id <RUN_ID>

# 不连库的 env 自检（secret 长度、撤权来源、回执存在、绑定是否通过）
npm run a1:registration:doctor -- --run-id <RUN_ID> \
  --revision-id <REV> --policy-hash <64hex>
# 加 --probe 才会主动调用撤权端点（3 秒超时）
```

`inspect` 的 verdict 会把「从未签发回执」与「有回执但校验失败」分开。
现场 run ID、实际部署 SHA、broker 日志仍必须由部署侧提供；仓库源码无法反推。

## 3. 让部署跑起来（步骤 2）

环境变量见 `.env.example` 的 A1 段落。四项缺一不可：
`BIOGENIUS_A1_MODEL_REGISTRATION_SECRET`（≥32 字符）、
`BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT`（仅旧 env 路径需要）、
非空 `BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS` 或 https
`BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL`。空串 / `[]` / 空白不算撤权来源。

**生产签发链（默认关闭，显式开启）**：

```bash
BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE=1
BIOGENIUS_A1_MODEL_REGISTRATION_SECRET=<32+ 字符>
BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS=no-known-revocations
# 可选，仅 schema 2 使用：BIOGENIUS_A1_REGISTRATION_KEY_ID=default
```

批准事务现在会在同一个事务里：冻结策略 → 冻结路由快照 → 按
`(runId, revisionId, policyHash)` 幂等签发 → 自验签 → 写入
`AgentModelRegistrationReceipt`。签发失败即批准失败并回滚，**不会留下没有回执的 queued run**。
开关关闭或 secret 不可用时，批准保持原行为、A1 派发继续拒绝（fail-closed）。

**schema 2 的五个绑定字段**来自服务端 `PlatformConfig` 行
`model-routing/a1-platform-model-routing`
（`{"provider","region","locked":true,"organizationId","credentialScope"}`），
在批准时**一次性冻结**进 `approval_evidence.registrationRouting`。
worker 只从这份已批准快照构造 `RegistrationBinding`，不重读可变配置、不采信回执自述。
没有该行时签发 schema 1（不需要路由字段）；v2 回执缺少冻结快照会以
`a1_model_registration_binding_incomplete` 明确拒绝。
`policyJson` 结构保持不变（Python guardian 对其外层字段做严格白名单校验）。

旧的 guardian `model-register` 路由写的是 `A1ModelRegistration`，发生在派发授权之后，
**不能**替代这张前置回执。

### 手动/兼容路径

```bash
npm run a1:receipt -- mint --run-id R --revision-id V --policy-hash H \
  --model deepseek-chat --config-version 1 --receipt-id X --ttl-minutes 60
npm run a1:receipt -- check --run-id R --revision-id V --policy-hash H --token T
# schema 2 追加 --schema 2 --key-id K --routing-json JSON|@file
```
签名密钥只从环境变量读取，绝不接受命令行参数，也不落盘。能运行 `mint` 的人即可授权派发，
该命令属于运维/签发端，不应放进 web 进程或 CI 日志。

## 4. 失败旧单与冻结资金（步骤 3，单独处理）

本修复**不修改任何已失败的 run、不释放冻结资金、不做账务关闭**。
`sealPrestartFailure` 返回 `externalHighWater:"unknown"`、`financialEvidence:false`，
本地栅栏不等于可退款证明。旧单必须先逐 run 核对：是否曾发放执行权限或发送模型请求、
`billingSettledAt`、Go 账本与资金守恒。只有能证明无副作用且关闭栅栏已提交，
才走既有幂等关闭合同；状态不明的一律保持隔离并继续对账。
修复后请用**新批准的 run**验证，不要改库复活旧单。

## 5. 协议收敛（步骤 4，未在本轮实施）

当前 legacy HMAC 回执门禁与 guardian 注册链并存。切换到单条 guardian 路径前，
必须验证：未登记或已撤权时启动闸与模型出口都会拒绝；撤权与 close fence 在两处均有效；
登记 ACK 丢失可对账。之后才移除该路径上重复的旧门禁。
**不能只删掉 `worker.ts` 的 throw 让请求继续。**

## 6. 回归命令

```bash
# 纯单测（无 DB）：71 项
npx tsx --test --test-concurrency=1 \
  tests/a1-model-registration.test.ts tests/a1-registration-v3.test.ts \
  tests/a1-registration-receipt-store.test.ts tests/a1-registration-revocation.test.ts \
  tests/a1-registration-receipt-prisma-races.test.ts tests/a1-binding-v2.test.ts \
  tests/a1-guardian-model-registration.test.ts \
  tests/a1-registration-repair.test.ts tests/a1-registration-issuer.test.ts

# Worker 整链（含本次新增的 auto-v2 与篡改零派发两例）
npx cross-env NODE_ENV=test BIOGENIUS_TEST_MODE=1 tsx --import ./scripts/test-env.ts \
  --test --test-concurrency=1 tests/a1-dispatch-worker.test.ts \
  tests/agent-runtime.test.ts tests/approved-a1-proposal-flow.test.ts \
  tests/scientific-data-adapter.test.ts

npx tsc --noEmit --pretty false
```

已知与本修复无关的下游阻断：`a1-dispatch-worker.test.ts` 的 3 个
`runWorkerCase` 用例在 **HEAD 基线（未打补丁）同样失败**，错误为
`approved_content_plan_owner_invalid`：`approve/route.ts` 在批准末尾把
`AnalysisPlan.status` 从 `locked` 改成 `confirmed`，而
`src/lib/agent/runtime/a1-approved-content-resolver.ts:83` 仍要求 `locked`。
这属于注册门禁之后、RPC 之前的另一道门禁，需单独评审，本轮未改动。
新增的整链用例因此把「注册门禁通过」作为硬断言（`a1_registration_refused` 为 0、
errorCode 非 `a1_model_registration_unconfirmed`），并如实打印下游实际状态，
待该门禁修复后自动升级为「适配器收到 +1 次请求」的强断言。
