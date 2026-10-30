# NEXT-02：T05 / T07 / T15 / T26 —— A1 broker 注册 / 撤权 / 账本 实施规划

> **状态：仅规划。** 未修改产品代码、未 commit、未 push、未跑 CI。本文不是验收结论，也不构成 T05/T07/T15/T26 任一验收通过。

---

## 0. 基线与取证方式

| 项 | 值 |
|---|---|
| 目标基线 | `origin/main` = `bff7cbd9`（#360 已入 main）；#361 合入版本 = `1b22ab67` |
| 工作树 | `E:\ResDomain\_tmp\a1-registration-revocation-20261030`，HEAD `01aa78ea` |
| 一致性核对 | `git diff 1b22ab67 01aa78ea -- src/lib/agent/runtime/a1-model-registration.ts services/biomni-worker/worker.ts tests/a1-registration-revocation.test.ts` **为空**（工作树多出的 TLS/loopback 收紧已包含在 `1b22ab67`）→ 本文按 `1b22ab67` 描述现状 |
| backlog | `docs/biomni-rebuild/production-plan-20261030/execution-backlog.json`（2.18 MB，41 tasks / 1686 work items） |
| 筛取结果 | T05/T07/T15/T26 相关 work_item **173** 条（T05 53 / T07 84 / T15 33 / T26 51，全部 P0）；按「注册 / 撤权 / 账本 / 额度 / 凭据 / 结算」收敛后 **65** 条、**62** 个不同 action，本文选 13 条主锚点 |

---

## 1. 四个任务的合同（backlog 原文）

| 任务 | 标题 | acceptance | acceptance_groups | exit_gates | depends_on |
|---|---|---|---|---|---|
| T05 | 接入A1优先的公开科研循环 | README/tutorial公开能力兼容；真实工具观测驱动下一步；超过3次工具往返样例；预算停止不假报成功 | A02/A05/A10 | G1 / G2-sandbox | T01,T03 |
| T07 | 模型路由与可选ReAct引擎适配 | provider能力与显式fallback；真实usage记录；A1核心协议能力不退化；ReAct进程策略不破坏会话namespace | A02/A06/A11 | G0-fixes / G2-A1 | T05 |
| T15 | 绑定批准版本与资源预算 | 旧版本批准失效；冻结失败不Submit；重复批准幂等 | A01/A11 | G0 / G1 | T14 |
| T26 | 计费限额与补偿收口 | 唯一权威；重复/取消/超时账本守恒；资源上限在调度前生效 | A01/A11/A15 | G0-fixes / G1 / G4-lifecycle | T15,T21 |

四任务 `implementation_status` 均为 `not_adjudicated`；`release_acceptance` 均要求「逐项原合同及全部新增工作项验收，未运行/阻塞不得视为完成」。

---

## 2. 主锚点工作项（13 条）

| work_item | tasks | disp | acceptance（原文） | evidence_required（原文） |
|---|---|---|---|---|
| `WP-f3a9c82ddd32` | T07/T15/T32/T35 | implement | 配置/权限变化不篡改已批准快照；禁用/锁定/未知模型拒绝；fast真实路由以运行回执确认，不从名字或缺flag推断 | 审批快照、模型路由测试、**broker绑定与撤权回执** |
| `WP-a002607acf2f` | T05/T06/T07/T15/T20/T26/T32/T35/T37 | implement | 同上 + 压缩保留批准版本/来源/未完成步骤；越界输入输出在 provider 前拒绝；**计费与实际请求ID可对账** | 同上 + 长会话回放、上限负例、脱敏 usage 和 prompt 摘要 |
| `WP-a908a562f840` | T07/T15/T26/T35 | implement | 无可用凭据明确 blocked；fallback 不得越区域/预算；声明 optional keys 不意味着工具不需要凭据 | 脱敏路由 trace、区域/费用负例、配置版本与调用账本 |
| `WP-c849c38075a0` | T07 | implement | source/base_url 冲突有明确定义；不支持 stop/temperature 只按能力移除，密钥不进日志 | 变更/验证记录（环境、版本、输入、稳定证据路径） |
| `WP-0879ec81d888` | T07/T24/T27/T32 | correction | GPU 需实际设备回执；temperature/effort/token/压缩均有版本来源；admin 配置服务端鉴权；**输出无 auth_token** | 设备回执、模型配置、权限/脱敏测试 |
| `WP-9a05f8eef304` | T14/T15/T27 | implement | **陈旧/重放/跨会话确认拒绝**；重复点击只执行一次；start-anyway 不能越过权限、预算或隔离硬门禁 | 状态机测试、真实 UI 确认与并发回执 |
| `WP-f0be6bd878c5` | T14/T15/T19/T20/T21/T24/T27 | implement | 同上 + 10 类 nf-core 流程合同/DAG 对照 | 状态机测试、真实 UI 确认、并发回执；10 流程合同 |
| `WP-ca8edbeef198` | T26 | verification | 重叠窗口、重复申领及崩溃恢复不重复扣费，**累计用量与账本守恒** | 基线第46轮报告:50-66 + 变更/验证记录 |
| `WP-4731ee4b7b1c` | T26/T32 | implement | 超预算停止有明确原因且不报成功；重复终态不重复结算 | 基线第46轮报告:119-125 |
| `WP-0a169ea4baf7` | T26/T32 | implement | 并发预留不超额；重试不重复收费；终态补偿守恒；未配置额度用显式默认；不得复制第三方价格当本产品合同 | **账本对账**、并发/失败测试、运营价格版本 |
| `WP-d398e8d7ada7` | T26/T32 | implement | balance=null 不当零钱包；并发不超额且幂等；跨日/月/DST 正确；政策可配置 | 账本对账、跨期并发/补偿测试 |
| `WP-795e006011be` | T26/T32/T21 | implement | 重复终态不重复扣费，停止后缓存与账本守恒；计费粒度可配置而非硬编码五分钟 | 基线 hpc_fetchngs_guide:262-281 + 实现/验证记录 |
| `WP-7df6e95fc3df` | T05/T13/T26 | implement | prompts 渲染不得触发 LLM 计费；**实际执行必须通过批准模型路由和 usage 账本** | 角色配置、结构校验、留出样本评测、模型/usage/失败账本 |

---

## 3. 现状（代码级，基线 `1b22ab67`）

### 3.1 TS 侧：已有

| 能力 | 位置 | 说明 |
|---|---|---|
| 模型政策冻结 | `src/lib/agent/runtime/a1-model-policy.ts`；`approve/route.ts` | 审批事务内写 `AgentModelApproval`（policyJson/policyHash/configHash/configVersion），SQL 触发器防更新/删除/重复 |
| 回执验签 | `a1-model-registration.ts`：`signRegistrationReceipt` / `verifyRegistrationReceipt` | HMAC-SHA256，`base64url(payload).base64url(sig)`；`timingSafeEqual`（先比长度）；9 字段严格集合；schemaVersion=1；绑定 runId/revisionId/policyHash；`validUntil` 未过期；secret <32 字符视为未配置 |
| 回执取证 | `readRegistrationEvidence(env)` | receipt + secret + （`REVOKED_IDS` 非空 **或** `REVOCATION_URL`）三者齐备才返回；否则 `null` |
| 撤权 | `assertRegistrationNotRevoked(payload, evidence, fetchImpl)` | 静态 id 集合命中 → `..._receipt_revoked`；配 URL → POST `{receiptId,runId,revisionId,policyHash}` + Bearer，3s AbortController，仅 2xx `{revoked:boolean}`；TLS 或 loopback |
| 派发门禁 | `services/biomni-worker/worker.ts`（A1 分支） | 策略校验 → 取证 → 验签 → 撤权；任一失败统一 `a1_model_registration_unconfirmed` |
| 取消/存储边界 | #347/#350 + P1/P2 | tombstone 保留期/退役、claim 前存储故障分类、退役回执结算 |

### 3.2 Python 侧：账本与 broker 已有

`services/biomni-worker/model_ledger.py`（605 行）已提供：`register_approval`、`issue_control_approval`、`acquire_broker_lease`、`authorize`、`validate_registered_approval`、`recover_interrupted_calls`（:406）、**`close_run`（:434）**、**`usage_receipt`（:454）**、`reserve`（:487）、`finalize`（:551）、`mark_unknown`（:602）、`get_cached_response`（:628）。
`ledgered_broker_http.py` 路由 `^/v1/approved-runs/{run}/revisions/{rev}/(chat/completions|usage)$`（:23），`usage` 端点直接返回 `ledger.usage_receipt`（:92）。`a1_control_main.py:76` 用 `with create_broker_llm(...)` 在子进程结束时关闭 broker 客户端。测试：`test_model_ledger.py`、`test_model_broker*.py`、`test_ledgered_broker_http.py`、`test_v49_model_credential.py`。

### 3.3 未实现（本包差距）

1. **回执不落库、不消费、不防重放**：唯一来源是进程环境变量，一个 worker 只能携带**一个** receipt（只能授权一个 run/revision/policyHash）；同一 receipt 在 `validUntil` 前可无限次重放；无 `receiptId` 消费记录、无审计行。
2. **绑定不足**：payload 未显式绑定 provider/base_url、region、`locked` 状态、organizationId、凭据作用域；这些只间接受 policyHash 覆盖（policyJson 含 model/configVersion/费率）。
3. **无签发、无轮换**：secret 与 receipt 同处部署环境，能读 env 者即可自签；无 `kid`、无多密钥、无 retired 期；变更需重启。
4. **终止后不 close**：`close_run` 在整个仓库**没有任何调用方**（仅定义）；broker HTTP 面**没有 close 路由**；只有子进程退出关客户端。
5. **账本不守恒/不对账**：平台侧 `billing.ts` 的 `closeRuntimeBilling` / `reconcileRuntimeBilling` 走 `taskBill`（fen）；模型账本在 Python（microfen + reservation/finalize）。两者无对账；`/usage` 已存在但平台不读。
6. **Prisma 无回执/撤权表**：仅 `PlatformConfig`、`PlatformConfigChange`、`AgentModelApproval`。

---

## 4. 差距矩阵

| 要求（本包口径） | 现状 | 缺口 |
|---|---|---|
| 注册回执持久化/消费/防重放 | env 单值 + 内存校验 | 无表、无消费、无重放防护、单 worker 只能授权单 run |
| run/revision/model/config 绑定 | runId + revisionId + policyHash | 无 provider/region/locked/org/凭据作用域显式绑定；未与审批快照字段交叉核对 |
| broker 真实签发/撤销/轮换 | 自签 + 静态表 + 可选 POST | 无签发端点、无 `kid` 轮换、无撤权推送/热刷新、无收据回执 |
| 终止后 close | 仅子进程退出关客户端 | `close_run` 无调用方；broker 无 close 路由；平台无 close 事件 |
| 额度守恒/凭据不泄漏 | 两套账本各自记账；TS 侧无日志调用；Python 有脱敏测试 | 无跨账本对账；`/usage` 未被平台消费；无"调度前共同前置约束"的单一判定点 |

---

## 5. 规划：工作项 → 文件级改动 → 测试 → 迁移/回滚

### G1 回执持久化 / 消费 / 防重放 → 锚点 `WP-9a05f8eef304`、`WP-f3a9c82ddd32`、`WP-ca8edbeef198`

| 项 | 内容 |
|---|---|
| 改动 | `prisma/schema.prisma` + `prisma/sql/20261030_a1_registration_receipt.sql`：新表 `AgentModelRegistrationReceipt`（`receiptId` unique、`runId`、`revisionId`、`policyHash`、`payloadJson`、`issuedAt`、`validUntil`、`consumedAt`、`consumedByWorker`、`revokedAt`、`createdAt`）+ 不可变/只增触发器（沿用 `20261028_a1_model_approval.sql` 风格）；`a1-model-registration.ts` 增 `loadStoredReceipt(prisma, runId)`、`consumeReceipt(prisma, binding)`（条件 UPDATE：绑定匹配且 `consumedAt IS NULL`）；`worker.ts` 门禁改为「DB 行优先，env 兜底」，并在撤权检查前消费，失败统一 `a1_model_registration_unconfirmed` |
| 测试 | 新增 `tests/a1-registration-receipt-store.test.ts`（真实 SQLite：并发两 worker 仅一个消费成功；重放拒绝；跨 run/revision/policyHash 拒绝；过期/撤销拒绝；迁移两次幂等；无行时仍拦截） |
| 迁移/回滚 | 纯增量表 + 触发器；回滚 = 删表 + 门禁回退到 env-only（无数据迁移） |
| 证据类型 | 状态机测试 + 并发回执（对应 `WP-9a05f8eef304` 的 evidence 要求） |

### G2 绑定扩展 + `kid` 轮换 → 锚点 `WP-f3a9c82ddd32`、`WP-a002607acf2f`、`WP-a908a562f840`

| 项 | 内容 |
|---|---|
| 改动 | `a1-model-registration.ts`：payload `schemaVersion:2` 增 `keyId`、`provider`、`region`、`locked`、`organizationId`、`credentialScope`；`platformConfig` 键 `model-routing/a1-registration-keys`（`{kid:{secret,notBefore,retiredAt}}`）；verify 按 `kid` 选 key，v1 仍兼容；`worker.ts` 从 run 读 organizationId 并扩展 binding；`approve/route.ts` 冻结 `provider/region/locked` 到 `policyJson`（若不新增列） |
| 测试 | 轮换（新 kid 通过 / retired 拒 / 未知 kid 拒 / v1 兼容）；provider、region、locked、org 不匹配拒绝；`auth_token` 类字段不进入任何错误消息 |
| 迁移/回滚 | 仅签名内容 + 一个 `platformConfig` 键，无表结构变化；回滚 = 停用 v2 解析 |
| 证据类型 | 脱敏路由 trace + 配置版本（对应 `WP-a908a562f840`） |

### G3 终止后 close → 锚点 `WP-0a169ea4baf7`、`WP-ca8edbeef198`

| 项 | 内容 |
|---|---|
| 改动 | `services/biomni-worker/ledgered_broker_http.py`：路由扩为 `.../(chat/completions|usage|close)$`，`close` 调 `ledger.close_run`（幂等，close 后 `reserve` 拒绝）；`src/lib/agent/runtime/a1-model-close.ts`（新）：组 close 请求 + 记录结果；`worker.ts` 终态路径（`finalizeRecoveredExecution`、`failRun`、`finalizeCancelled`）best-effort 调 close 并写 `agentRunEvent(type="model_ledger_closed")`；`reconcileRuntimeBilling` 增读 `/usage` 的差异比对（只记录，不自动改账） |
| 测试 | 新增 `tests/test_ledgered_broker_close.py`（close 幂等、close 后 reserve 拒绝、重复 close 不改变余额）与 `tests/a1-model-close.test.ts`（stub：2xx 记事件；非 2xx 记事件且不阻断终态；终态重放不重复 close） |
| 迁移/回滚 | Python 路由 + TS 调用，均可由 `BIOGENIUS_A1_MODEL_CLOSE`（默认关）控制；回滚 = 关开关，保留事件表 |
| 证据类型 | 账本对账 + 并发/失败测试（对应 `WP-0a169ea4baf7`） |

### G4 单一权威 / 调度前共同前置 → 锚点 `WP-4731ee4b7b1c`、`WP-d398e8d7ada7`、`WP-795e006011be`

| 项 | 内容 |
|---|---|
| 改动 | `billing.ts` 增 `assertA1BudgetAuthority(runId)`：以 `AgentModelApproval`（政策 `maxCostMicrofen`）与 `taskBill`（fen）共同前置；审批时写一条 `a1ModelQuota` 预算行（fen↔microfen 换算版本化常量放 `platformConfig`）；`worker.ts` 在 claim 后、派发前调用 |
| 测试 | 并发预留不超额；重复终态不重复结算；扩额需授权；`budget_reached` 与 `credits_exhausted` 区分；换算常量版本化 |
| 迁移/回滚 | 新增预算行/常量键；回滚 = 删除调用点（行保留） |
| 证据类型 | 账本对账 + 运营价格版本 |

### G5 凭据与脱敏（横切）→ 锚点 `WP-c849c38075a0`、`WP-0879ec81d888`

| 项 | 内容 |
|---|---|
| 改动 | 统一错误码表（禁止回显 secret/token）；`a1-model-registration.ts` 仅在失败码中区分 invalid/mismatch/expired/revoked/unavailable，**永不拼接 payload**；worker 事件与日志只写 `receiptId`/`policyHash` 摘要 |
| 测试 | 断言所有错误消息不匹配 `secret|token|authorization`；事件 payload 白名单 |
| 迁移/回滚 | 无 |

---

## 6. 现在可做 vs 必须等 broker

| 可做（无外部 broker 也可合入） | 必须等 broker / 外部能力 |
|---|---|
| G1 回执入库、一次性消费、防重放 | 真实 **签发**（私钥在 broker，平台不得持有签发能力） |
| G2 绑定扩展 + `kid` 轮换（运维预置 key 集） | 撤权**推送/回调**与运营侧撤权控制台 |
| G3 仓库内 ledgered broker 的 `close` 路由、平台 close 事件、`/usage` 对账 | 外部 broker 等价 close/usage 语义、Idempotency-Key 契约 |
| G4 预算共同前置 + 换算常量版本化 | 真实 provider usage 回执（token/cost 由 provider 侧给） |
| G5 脱敏与错误码收敛 | provider/region 能力表与真实路由回执（T07 `fast` 路由） |

---

## 7. 三个最小可合并切片（每片 ≤ 1 PR）

### 切片 A：回执入库 + 一次性消费（G1）—— 无 broker 依赖
- **映射**：`WP-9a05f8eef304`（重放拒绝）、`WP-f3a9c82ddd32`（持久化证据）、`WP-ca8edbeef198`（幂等）
- **文件**：`prisma/schema.prisma`、`prisma/sql/20261030_a1_registration_receipt.sql`（新）、`src/lib/agent/runtime/a1-model-registration.ts`、`services/biomni-worker/worker.ts`、`tests/a1-registration-receipt-store.test.ts`（新）
- **测试**：并发消费唯一成功、重放拒绝、跨绑定拒绝、过期/撤销拒绝、迁移幂等、无行仍拦截
- **回滚**：删表 + 门禁回退 env-only
- **风险**：消费发生在派发前但 RPC 可能已执行；崩溃窗口会留下「已消费未执行」——需在同一 PR 内定义「消费后无 RPC 行 → 事件 + 人工/对账释放」规则，否则会永久卡死该 run

### 切片 B：绑定扩展 + `kid` 轮换（G2 + G5）—— 无 broker 依赖
- **映射**：`WP-f3a9c82ddd32`、`WP-a002607acf2f`、`WP-a908a562f840`、`WP-0879ec81d888`
- **文件**：`a1-model-registration.ts`（v2 payload + key set）、`services/biomni-worker/worker.ts`（binding 扩展）、`tests/a1-model-registration.test.ts`、`tests/a1-registration-revocation.test.ts`、新增 `tests/a1-registration-rotation.test.ts`
- **测试**：v1/v2 双兼容、kid 未知/retired 拒绝、provider/region/locked/org 不匹配拒绝、错误消息无密钥
- **回滚**：停用 v2 解析（payload 不落库，无数据影响）
- **风险**：双版本解析面扩大；`platformConfig` 存密钥集需 admin 写权限审计（已有 `PlatformConfigChange`）

### 切片 C：终止后 close + usage 对账（G3）—— 部分依赖 broker
- **映射**：`WP-0a169ea4baf7`、`WP-ca8edbeef198`、`WP-4731ee4b7b1c`
- **文件**：`services/biomni-worker/ledgered_broker_http.py`（+close 路由）、`src/lib/agent/runtime/a1-model-close.ts`（新）、`services/biomni-worker/worker.ts`（终态后置调用）、`tests/test_ledgered_broker_close.py`（新）、`tests/a1-model-close.test.ts`（新）
- **测试**：close 幂等、close 后 reserve 拒绝、非 2xx 不阻断终态、终态重放不重复 close、fen↔microfen 差异只记录
- **回滚**：`BIOGENIUS_A1_MODEL_CLOSE` 默认关
- **必须等 broker 的部分**：外部 broker 的 close/usage 契约与幂等键；本切片先对齐仓库内 ledgered broker，不声称生产等价

---

## 8. 明确不能声称的

1. 本文**不是** T05/T07/T15/T26 验收；四任务 `implementation_status` 仍为 `not_adjudicated`，exit gates（G0/G1/G2-A1/G2-sandbox/G4-lifecycle）均未过。
2. 当前 A1 派发在未配置 receipt+撤权源时**仍然被拦死**；配置后也只有 HMAC+绑定+有效期+未撤销全过才放行——这是"默认关闭"，不是"能力已可用"。
3. 无真实 broker 签发/撤权/轮换证据，无真实 provider usage，无真实 Linux cgroup 隔离证据，无真实付费调用；`/usage` 对账在切片 C 之前不存在。
4. 任何切片合入后，仍**不得**写"T05/T07/T15/T26 完成"或"A1 科研验收通过"；只能写"新增 N 条工作项证据，其余阻塞"。
