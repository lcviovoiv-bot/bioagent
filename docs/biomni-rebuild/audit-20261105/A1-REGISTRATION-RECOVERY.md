# A1 注册失败修复方案

审查基线 `614f223784f3dc48daa777192fe4237ca8aca1b7`。本文将当前源码可确认的缺陷与某次运行的现场归因分开。该次运行的 run ID、实际部署 SHA 和脱敏事件尚无记录可供关联。

## 拒绝发生在哪

`src/app/api/agent-runs/[id]/plans/[revision]/approve/route.ts:115` 调用 `freezeA1ModelPolicy` 写 `AgentModelApproval`。这一步冻结模型与费率策略。随后 `services/biomni-worker/worker.ts:136` 读取并验证策略。第 145–194 行在 `executeAdapter` 之前校验按 run 绑定的注册回执。因此只要错误来自这个提交的这段分支，本次 worker 尝试在派发前停止。

`worker.ts:146` 的绑定只有 `runId/revisionId/policyHash`。`a1-model-registration.ts:259` 的旧门禁对 schema 2 还逐项比较 `provider/region/locked/organizationId/credentialScope`。已签名、未过期的 v2 回执也会在当前调用点产生 mismatch，因为五个期望字段未传。`verifyRegistrationReceipt` 只接受 v1/v2。虽然文件后部有 v3 验签函数，worker 这条路径没有调用它。仅更换或延长签发回执无法解决版本接线不一致。

在当前提交的应用和 worker 主链中找到了 `AgentModelRegistrationReceipt` 的读取、租约更新与撤销，没有找到把批准自动变成可信签发并入库的生产调用点。现存 `model-register` 路由在 guardian 已持有 dispatch grant 以后，记录的是 `A1ModelRegistration`，见 `a1-grant-service.ts:139` 和 `a1-model-register.ts:10`。它无法为 worker 前置校验提供 legacy 行。部署可能另有仓外签发服务，需现场确认。

## 第一步。定位这次运行

1. 取失败 run ID，确认运行进程的构建 SHA、worker 启动时间和其实际加载的配置来源。比对审批、`worker_started`、`failed`、派发记录及 broker 日志的时间。区分此前尝试与本次尝试。`AgentRun.startedAt` 可能来自 worker claim，不能代替执行启动凭证。
2. 只读核对同一 `runId` 的 `approvedPlanRevisionId`、`AgentModelApproval` 策略版本和 `policyHash`、回执表是否迁移、回执行数及状态、`issuedAt/validUntil`、schema version、kid 活跃状态、租约与 close fence。只报告匹配结果与枚举状态，回执正文和密钥留在原处。
3. 检查实际 worker 中 `BIOGENIUS_A1_MODEL_REGISTRATION_SECRET` 是否存在且去空白后至少 32 字符。当前代码即使配置了 key map 仍要求这个前置检查。核对 `model-routing/a1-registration-keys` 的 kid 是否存在、仍有效。可用的 key map 与签发端版本必须一致。
4. 检查 `BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL`、其认证配置和返回状态。使用受控测试回执从 worker 网络调用撤权查询，验证 TLS、HTTP 2xx、三秒内得到布尔 `revoked`。区分 401/403、超时、响应 schema 不符和真实撤权。空静态列表加无 URL 无法构成撤权来源。普通健康检查只验证服务可达，正式探针要覆盖这条合约。
5. 查看 `AgentExecutionGrant`、`RuntimeExecutionOutcomeDispatchBinding`、`RuntimeExecutionProvenance` 和 broker/guardian 记录，核对该 run 任何一次尝试是否已经获得可执行权限或发送模型请求。恢复判断从跨组件证据得出。

## 第二步。修复路径

**先做可诊断的门禁。** 在 `services/biomni-worker/worker.ts` 抽出注册 preflight helper，保留用户侧 `a1_model_registration_unconfirmed` 兼容。按固定枚举输出内部原因和阶段，至少覆盖 `receipt_missing`、`receipt_store_unavailable`、`receipt_schema_unsupported`、`binding_mismatch`、`key_unavailable`、`receipt_expired`、`receipt_revoked`、`revocation_unavailable`、`lease_or_close_fence`。`consumeReceipt` 已返回 `claim.code`，应在压平前映射。捕获 DB 异常与业务拒绝分开，日志字段采用白名单，不写 payload、token、环境变量值或异常原文。原有 lease/cancel/closing checks 继续生效。

**兼容部署补齐签发与绑定。** 若现场明确仍使用 legacy 注册协议，在控制器增加按批准运行签发并入库的受信接线。推荐独立持久注册状态及幂等请求，键由 run、revision 和 policyHash 派生。控制器从服务器已批准快照读取授权，向可信 issuer 请求，并在写回前用同一 live lease/close fence 验证。写入 `AgentModelRegistrationReceipt` 后才允许消费和派发。HTTP 调用不放进数据库事务，响应丢失用同一请求标识对账。启用 v2 时，先在 `a1-model-policy.ts` 版本化冻结 provider、region、locked、organizationId、credentialScope，再从该可信快照构造完整 `RegistrationBinding`。校验签名回执 model/configVersion 与冻结策略匹配。字段来源不能是回执自述或事后读取的可变配置。v3 只有在 worker 明确调用对应 verifier 并绑定其附加字段后才可启用。全局 env receipt 仅适用于与其绑定的单次兼容验证，不适合自动生成的新 run。

**生产长期选择单条 guardian 注册链。** `prepareProductionA1Dispatch` 负责发短期签名 grant，`a1-grant-service.ts` 的 `model-bootstrap/model-register` 负责给当前 holder 建立模型登记。把 guard 判定放到实际受信启动和模型出口。按部署版本明确选择 legacy receipt 或 guardian v2，不能将一次旧门禁失败当成降级触发器。只有在测试证明未登记不得 release controller 或发送模型、撤权和 close fence 在入口及模型出口均有效、登记 ACK 丢失可对账后，才从 guardian 分支移除重复的 legacy HMAC 门槛。grant 的签发也需保留原有资金、批准快照、租约和 closing 检查。不能只删除 `worker.ts` 的 throw 让请求继续。

**恢复旧单和账务单独处理。** `failRun` 会请求账务关闭，关闭仍依赖可信证据。对已失败的 run 先对账。能够证明无已发 grant/dispatch、模型使用与后续副作用，且关闭栅栏已提交时，通过现有幂等关闭合同处理。`sealPrestartFailure` 明确返回 `externalHighWater:"unknown"`、`financialEvidence:false`，本地 fence 不等于可退证明。已有权限发放或账务状态不明则保留冻结并走对账。已经终态的旧 run 保持审计记录。修复后用新批准的 run 验证，避免改库复活旧单或重复冻结。

## 第三步。回归与上线验收

在与目标 SHA 一致、依赖已具备的独立验证环境运行，使用临时数据库、合成签名与 broker。目标回归命令沿用本仓 CI 的现有 tsx 入口。

```powershell
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/a1-model-registration.test.ts tests/a1-binding-v2.test.ts tests/a1-registration-revocation.test.ts tests/a1-registration-receipt-store.test.ts tests/a1-registration-receipt-prisma-races.test.ts tests/a1-dispatch-worker.test.ts tests/a1-guardian-model-registration.test.ts
```

1. 现有回归覆盖不正确签名、租约竞争、撤权和 close fence。新增 worker 整链用例必须使用真实 server-side 冻结快照与受信 issuer，验证有效 v2 回执能到达适配器。分别篡改五个字段、model、配置版本及回执状态，断言零派发。
2. 覆盖 DB 缺表、回执不存在、kid 退役、撤权响应 403/超时/错误格式、同一 run 并发、注册 ACK 丢失、关闭在登记过程中发生。断言稳定内部原因、用户码兼容、无敏感输出、至多一个实际派发。
3. guardian 模式要证明没有 `A1ModelRegistration` 或有效租约时启动闸和模型出口均拒绝。测试最终确认、重放与撤权，不以 `/model-register` 返回 200 单独认定调用安全。
4. 对旧失败回归检查 `billingSettledAt`、Go 账本和资金守恒。已证明无副作用才允许按合同释放一次。结果未知必须继续隔离，随后可重复对账。
5. 最终在隔离环境用新 run 观察完整顺序。批准快照 → 注册确认 → grant → guardian 登记 → 工具/模型调用 → 产物 → 账务终态。按部署路径锁定同一 SHA 及环境。用实际项目数据或付费模型的验收按已有授权范围另行执行。

## 实施优先级

P0 为受控定位与脱敏诊断。P1 选定实际部署协议并修复注册生产者和绑定。P2 完成关闭/对账和竞争回归。P3 完成 guardian 单路径切换验收。当前交付是源码审查与实施方案。现场运行归因待取得对应运行元数据。本轮未改业务代码，也未运行生产或付费调用。

## 本轮离线复现

从固定 Git 提交提取原样 `a1-model-registration.ts`，并将该提交的 `a1-binding-v2.test.ts` 复制到隔离目录，只改测试文件的本地 import 后缀以供 Node 24 运行。另用精确字节匹配确认固定提交的 worker 实际绑定是三个字段。`node --test a1-binding-v2.test.ts` 通过 8/8，其中一例明确验证合法 v2 回执在只有这三个字段时被拒，绑定补齐时通过。同一测试集也验证未知/退役 key 和 schema 2 锁定字段。结果限定在 verifier 和源码接线核对，未启动 worker、真实 issuer 或生产服务。

账务补充。当前 `adapter.ts` 的 authorized-v2 状态读取路径还缺终态/清理证据消费，这是已经派发且结果不明时的恢复缺口。本错误从前置门禁发出时，本次尝试尚未派发。此时的旧单冻结需核查可证实的无副作用关闭路径。两种资金恢复场景分别验收，不能用 adapter 缺口解释每一次前置拒绝。
