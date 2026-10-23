# WB-DIALOGUE-03 证据：持久 processing 恢复与无副作用重放

本目录记录 WorkBuddy-1 续作任务 **WB-DIALOGUE-03** 的交付：修复澄清卡（clarification card）卡死在 `processing` 后「永远 409、拿不回已生成结果」的问题。这是一个**堆叠 PR**，base 是上一包 `workbuddy/bioagent-dialogue-backend-20261023`，只做实现与测试，不推送、不建 PR、不合并；未重做上一包（WB-DIALOGUE-01/02）的动态澄清与幂等修正。

- 工作分支：`workbuddy/bioagent-dialogue-recovery-20261023`（从冻结起点 `d07af74a122f6a5a63ee4e5876012d855efcf10b` 创建）
- 工作树：`E:/BioGenius/BioGenius_DLG01_WB1`（独立 worktree；`node_modules` 为 junction 到 DLG01，只读复用）
- PR 目标：`workbuddy/bioagent-dialogue-backend-20261023`（堆叠 PR，不是 main）

## 1. 现状复现（问题）

`runClarificationTurn`（`src/lib/agent/engine.ts`）的持久化写入顺序是：

1. `ensureProject` / `conversation.create`（幂等脚手架）
2. `prisma.message.create` user turn（`payload.clarificationSubmission` 携带 `submissionId`）
3. 模型调用 / 起草计划等（可能有副作用）
4. `prisma.message.create` assistant 消息（`payload` 含 `{ cards, mode, ... }`）
5. 尾部 `supersedePendingCards` / `analysisPlan.updateMany`（可能抛错）

当 `runZhisheng` 在第 4 步成功后、但第 5 步或 `completeClarificationSubmission` 之前崩溃（进程死亡），卡片停在 `processing`。此时 assistant 消息（含完整 reply/cards）**已经落库**，但：
- `claimClarificationSubmission` 对 `processing` 返回 409 `clarification_processing`（retryable=true）；
- 用户同 payload 重试永远拿到这个 409，**拿不回已生成的结果**；
- 上一包（WB-DIALOGUE-02）把该场景保守地保留为「待人工恢复」，未做自动回填（其 §10.7 明确列为残余风险）。

本包把「待人工恢复」升级为「自动无副作用恢复」。

## 2. 最小关联设计（纯 payload 扩展，不碰 schema）

assistant 消息 payload 原先没有 `submissionId`，无法把「哪条 assistant 消息是这次 clarification turn 的结果」关联起来。本包在 `runZhisheng` 保存 assistant 消息时，当 `input.clarification` 存在，额外附加一个关联标记：

```ts
payload: JSON.stringify({
  cards, mode,
  ...(clarificationCard ? { clarification: {...} } : {}),
  ...(input.clarification ? {
    clarificationResult: {
      cardId: input.clarification.cardId,
      submissionId: input.clarification.submissionId,
      canonicalHash: input.clarification.canonicalHash,
    },
  } : {}),
})
```

- 这是 **payload-only 扩展**：`prisma/schema.prisma` 零变更，`Message.payload` 仍是 JSON 字符串。
- 恢复关联**只用** `cardId` / `submissionId` / `canonicalHash` 三个结构化键 + 持久 user/assistant 行归属，**不用时间、文本相似度、最近计划猜测**。
- `canonicalHash` 是「规范化答案」的 SHA-256（`canonicalAnswersDigest`），与认领时写入卡片的 hash 同源，保证内容绑定。

## 3. 核心恢复逻辑（`src/lib/agent/clarification-recovery.ts`，新建）

```ts
export type RecoveryResult =
  | { kind: "recovered"; reply: string; cards: unknown[]; state: ClarificationState }
  | { kind: "not_recoverable"; reason: string };

recoverClarificationIfComplete({ userId, conversationId, cardId, submissionId, canonicalHash })
recoverProcessingTurn({ userId, conversationId, submission })   // engine 面向入口：先校验规范化再调用核心
```

核心流程：

1. 用 `submissionId` 在**归属 owner 的** assistant 消息里查找 `payload.clarificationResult.submissionId === submissionId`（同时校验 `cardId`、`canonicalHash`）。
2. 找到 ⇒ 完整结果已落库 ⇒ 复用 `completeClarificationSubmission` 做 **CAS** 把 `processing → submitted`，并写入 `outcome: { reply, cards }`，返回 `recovered`。
3. 找不到 ⇒ 返回 `not_recoverable`，**绝不自动释放回 pending**（保持 `processing`，返回「待人工恢复」语义）。

关键原则：

- **不再次调用模型、不创建计划、不计费**：恢复就是重放已持久化结果。
- **部分/未知副作用保持 `processing`**：结果消息缺失时绝不回填。
- **CAS 原子转换**：`UPDATE … WHERE id=? AND payload=?`，并发恢复只有一个成功，另一个读回已提交结果，两者拿到一致 outcome。

## 4. 接入点

- `engine.ts` `runClarificationTurn`：claim 返回 `clarification_processing` 时，先 `recoverProcessingTurn` 尝试恢复；成功返回 `replayed: true` 重放结果，失败维持原 409 processing（`content_mismatch` 时抛 `clarification_conflict`）。
- `stream/route.ts`：SSE preflight 命中 `clarification_processing` 时同样先恢复；成功以 `replay` 事件流返回（`replayed: true`），失败维持 preflight HTTP 409。
- JSON `route.ts` / GET：无需改动；`runClarificationTurn` 恢复后 JSON 返回完整 result，GET 的 `listClarificationRecords` + `toClarificationState` 自然读出 `submitted` 状态与 answers。

## 5. 恢复前 / 后

| 时点 | 卡状态 | 用户重试 | 计划数 | 消息数 | 钱包 |
| --- | --- | --- | --- | --- | --- |
| 恢复前（assistant 已落库、complete 前崩溃） | `processing` | 409 `clarification_processing`（拿不回结果） | 已含 1 | 已含 user+assistant | 不变 |
| 恢复后 | `submitted` | 200 `replayed: true`（重放已存结果） | 不变（不重复） | 不变（不重复） | 不变（不扣费） |

JSON / SSE / GET 三入口在恢复后都读到 `submitted` + `submissionId` + `answers`，结果一致。

## 6. 逐持久点故障矩阵

| 故障点 | 已落库 | 恢复结果 |
| --- | --- | --- |
| 首次写入前崩溃（user turn 未写） | 无 | 上一包：释放回 `pending` 可重试（不变） |
| user turn 已写、assistant 未写 | user turn | `not_recoverable`（保持 `processing`，待人工） |
| assistant 已写、complete 前崩溃 | user + assistant（含 `clarificationResult`） | `recovered`（重放） |
| complete 已写（正常完成） | user + assistant + outcome | 正常 `replay`（原路径，不变） |

## 7. 测试命令与退出码

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/clarification-recovery.test.ts \
  tests/clarification-state.test.ts \
  tests/chat-clarification-api.test.ts \
  tests/chat-memory.test.ts
```

退出码 **0**；**43 tests / 43 pass / 0 fail / 0 cancelled**。

类型检查：`node node_modules/typescript/bin/tsc --noEmit --incremental false` → 退出码 **0**。

| 套件 | tests | pass | fail | 说明 |
| --- | --- | --- | --- | --- |
| clarification-recovery（新增） | 10 | 10 | 0 | 见下方覆盖清单 |
| clarification-state（未改） | 11 | 11 | 0 | 基线回归 |
| chat-clarification-api（更新 1 例） | 11 | 11 | 0 | CTRL-221-retry 重试由 409 改为 200 恢复 |
| chat-memory（未改） | 11 | 11 | 0 | 基线回归 |

### 7.1 `clarification-recovery.test.ts` 覆盖清单（10 例）

1. assistant 结果已落库、complete 前崩溃 → `recovered` 且 reply/cards/state 正确，卡片转 `submitted`。
2. 仅 user turn 已写、assistant 未写 → `not_recoverable`（`result_not_persisted`），保持 `processing`。
3. 恢复不重跑：消息数、计划数、job、bill、钱包冻结/可用全部不变。
4. 并发恢复：两个并发请求都拿到一致的 `recovered`，卡片最终 `submitted`（CAS 只有一个赢，另一个读回同一结果）。
5. 同 id 不同内容（canonicalHash 不匹配）→ `not_recoverable`（`content_mismatch`），保持 `processing`。
6. 不同 submissionId → `not_recoverable`（`content_mismatch`）。
7. 跨 owner → `not_recoverable`（`card_not_found`）。
8. 结果 marker 的 canonicalHash 不匹配 → `not_recoverable`（`result_not_persisted`）。
9. JSON 恢复后 GET / SSE 三入口一致读到 `submitted` + `answers` + `replayed: true`。
10. SSE 自身在 preflight 命中 `processing` 时直接恢复并重放（`replayed: true`）。

## 8. 改动文件清单

| 文件 | 性质 | 作用 |
| --- | --- | --- |
| `src/lib/agent/clarification-recovery.ts` | 新增 | 核心恢复 + engine 面向入口 |
| `src/lib/agent/engine.ts` | 修改 | assistant 消息写 `clarificationResult` 标记；claim processing 错误路径接入恢复 |
| `src/app/api/chat/stream/route.ts` | 修改 | SSE preflight processing 命中时恢复重放 |
| `tests/clarification-recovery.test.ts` | 新增 | 10 例恢复覆盖 |
| `tests/chat-clarification-api.test.ts` | 修改 | CTRL-221-retry 重试断言更新为恢复重放（409→200） |

未触碰（严格文件锁之外）：`src/lib/agent/clarification-contract.ts`（共享契约）、`prisma/schema.prisma`（无 schema 变更）、Qclaw 前端、`clarification-state.ts` / `history.ts` / `chat/route.ts` 无改动（恢复完全复用其导出函数）。

## 9. 未验证 / 残余风险

1. **无需向主控提交 schema/contract 扩展**：本包为纯 payload 扩展（`Message.payload.clarificationResult`），不新增 Prisma 模型、不新增 DTO，`clarification-contract.ts` 未改。若主控希望把 `clarificationResult` 提升为共享契约的正式字段（例如前端依赖它做更细的恢复 UI），需主控统一决定并回填 `clarification-contract.ts`，本包不越权。
2. **跨进程恰好一次**仍依赖单库原子 CAS（与上一包 §8.2 一致）；多实例各自本地 SQLite 副本不成立。
3. **「user turn 已写、assistant 未写」的窄窗口**仍保守保持 `processing`（结果消息缺失即真实无副作用可重放的内容，故不自动回填，避免把「未完成」误报为「已完成」）。
4. **真实模型/计费**未验证：恢复路径不调用模型、不创建计划、不记账，由「计数不变」的数据库断言覆盖，未做真实计费侧走查。
5. **前端真接线**归 Qclaw，本包未验证浏览器端 `replayed` 后的渲染。

## 10. 提交约定

- 前缀 `feat(chat):`（新增恢复能力）。
- 只本地提交到 `workbuddy/bioagent-dialogue-recovery-20261023`，**不推送、不建 PR、不合并**（主理人统一处理）。
