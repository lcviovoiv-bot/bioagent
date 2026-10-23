# WB-DIALOGUE-03R 证据：恢复收尾完整性与历史 payload 边界（CTRL-230）

本目录记录 WorkBuddy-1 收口批次 **WB1 / WB-DIALOGUE-03R** 的交付，续原 PR #230，目标 `main`。base SHA `909c9e78fd05d95d5996d8b0f2ec994996c9a80b`，branch `workbuddy/bioagent-dialogue-recovery-20261023`。只做实现与测试，本地提交，不 push。

本次只修两个 CTRL 发现，不重做 WB-DIALOGUE-01/02/03 既有能力。

## 1. 两个 CTRL 发现

### CTRL-230-finalization（assistant marker 早于 plan 绑定与旧卡清理）

原实现里 `runZhisheng` 先写 assistant 结果（含 `clarificationResult` marker），**之后**才做 `supersedePendingCards`（旧卡清理）和 `analysisPlan.updateMany`（plan conversationId 绑定）。因此：

- marker 存在 **不等于** 计划已归属本会话、旧卡已清理；
- 单凭 marker 报 `submitted` 会把「计划尚未绑定」「旧卡尚未清理」误判为完整完成。

### CTRL-230-payload-shape（历史合法 JSON 的 null/primitive/array/损坏 payload/缺 cards）

`findResultMessage` 直接 `JSON.parse` 后读 `parsed.clarificationResult`。当历史行 payload 是 `"null"`（JSON null）、原始值、数组、损坏 JSON，或对象缺 `cards` 时，会抛 TypeError 或把坏记录当完整结果。

## 2. 修复方案

### 2.1 归属验证的幂等收尾（engine 保留 marker 早写 + recovery 补收尾）

采用「带归属验证的幂等收尾」而非强行重排写入顺序（重排会牺牲 CTRL-221 已确立的「计划已持久化即可恢复」能力）：

- `engine.ts` 新增 `clarificationFinalizeFaults`（生产恒空）故障注入点，分别落在「旧卡清理前」与「计划绑定前」两处真实进程死亡位置；
- `clarification-recovery.ts` 在找到 marker 后、完成 CAS 前：
  1. **校验计划真实归属与会话关联**：结果 `cards` 里每个 `plan` 卡必须真实存在、`userId` 属本 owner、`conversationId` 为 null 或本会话；null 时用 `updateMany(where { id, userId, conversationId: null })` 幂等绑定（**不重跑模型/起草/计费**），绑定失败或存在外部/借用计划 → `result_ownership_mismatch`，卡保持 `processing`；
  2. **幂等补跑旧卡清理**：`supersedePendingCards({ keepCardId })` 把其它 pending 卡转 `superseded`；
  3. 再用原有 `completeClarificationSubmission` CAS 把 `processing → submitted`。

### 2.2 解析后校验 object 与完整结果形状

- `findResultMessage`：`JSON.parse` 后先 `asRecord` 校验为**非数组对象**；`clarificationResult` 必须是完整 marker 对象且 cardId/submissionId/canonicalHash 三者匹配；`cards` 必须是数组，否则该行**不当完整结果**（`continue`），绝不抛错；
- `chat/route.ts` GET 新增 `messageCards`：解析后校验对象 + `cards` 为数组，坏 payload 返回 `cards: []`，不把损坏对象透传给客户端；
- `clarification-state.ts` `parsePayload`：拒绝数组（`!Array.isArray`），保持 null/primitive/损坏 payload 一律回退 `{}`。

关联保持：owner（`conversation: { userId }`）、conversation、card、submission、hash 全部沿用原有结构化过滤，未放宽任何归属边界。

## 3. 逐持久点故障矩阵

| 注入点 | 已落库 | 结果 |
| --- | --- | --- |
| 旧卡清理前（`card-cleanup`） | user + assistant(marker) + 计划 | 409 `clarification_processing`；重试恢复：绑定计划 + 补跑清理 + 完成，不重复 |
| 计划绑定前（`plan-bind`） | user + assistant(marker) + 计划（未绑定） | 409 `clarification_processing`；重试恢复：幂等绑定计划 + 完成，不重复 |
| 完成 CAS 前（marker 已写、complete 前崩溃） | user + assistant(marker) | 恢复 `recovered`（无副作用重放） |
| 完成 CAS 后（card 已 submitted） | user + assistant + outcome | 幂等返回同一 `submitted` outcome，不再写 |

关键断言不止 200/submitted：计划真实归属、会话关联、有效卡状态、消息/计划/账务/模型次数不重复、钱包不变。

## 4. 测试命令与退出码

```
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/clarification-recovery.test.ts \
  tests/chat-clarification-api.test.ts \
  tests/clarification-state.test.ts
```

退出码 **0**；**40 tests / 40 pass / 0 fail / 0 cancelled / 0 skipped**。

类型检查：`npx tsc --noEmit` → 退出码 **0**。

| 套件 | tests | pass | fail | 说明 |
| --- | --- | --- | --- | --- |
| clarification-recovery（更新） | 16 | 16 | 0 | 新增 payload-shape 3 例 + finalization 3 例 |
| chat-clarification-api（更新） | 13 | 13 | 0 | 新增 plan-bind / card-cleanup 故障注入 2 例 |
| clarification-state（微改） | 11 | 11 | 0 | 基线回归 |

### 4.1 新增覆盖清单

`clarification-recovery.test.ts`：

1. null/primitive/array/损坏 payload 扫描不抛错，仍能恢复后面的有效结果；
2. 有 marker 但缺 `cards` 数组 → `result_not_persisted`，卡保持 `processing`；
3. 只有坏 payload（无有效结果）→ `result_not_persisted`，不抛错；
4. 结果引用外部（他人）计划 → `result_ownership_mismatch`，卡保持 `processing`；
5. 结果引用未认领计划 → 恢复时幂等绑定到本会话，且不新增第二个计划；
6. 恢复补跑旧卡清理：另一 pending 卡转 `superseded`，被恢复卡转 `submitted`。

`chat-clarification-api.test.ts`：

7. `plan-bind` 故障注入：409 processing → 重试 200 `replayed: true`，计划由未绑定被恢复绑定，计划数不重复、钱包不变；
8. `card-cleanup` 故障注入：409 processing → 重试 200 `replayed: true`，无重复计划，计划被恢复绑定。

## 5. 改动文件清单

| 文件 | 性质 | 作用 |
| --- | --- | --- |
| `src/lib/agent/clarification-recovery.ts` | 修改 | payload-shape 硬化；`ensureResultPlansBound` 归属校验 + 幂等绑定；`supersedePendingCards` 补跑清理 |
| `src/lib/agent/engine.ts` | 修改 | 新增 `clarificationFinalizeFaults` 故障注入点（card-cleanup / plan-bind） |
| `src/app/api/chat/route.ts` | 修改 | GET `messageCards` 硬化历史 payload 解析 |
| `src/lib/agent/clarification-state.ts` | 修改 | `parsePayload` 拒绝数组 |
| `tests/clarification-recovery.test.ts` | 修改 | 新增 6 例（payload-shape / ownership / 幂等收尾） |
| `tests/chat-clarification-api.test.ts` | 修改 | 新增 2 例故障注入（plan-bind / card-cleanup） |

未触碰（文件锁之外）：`src/lib/agent/clarification-contract.ts`（共享契约）、`prisma/schema.prisma`、`src/app/api/chat/stream/route.ts`（本次未改动，沿用已有 preflight 恢复路径）、前端、其它包。

## 6. 未验证 / 残余风险

1. **浏览器端交互未验证**：未在真实浏览器验证 `replayed` 后的渲染与「processing 保持」的 UI 呈现，不能据此报全链路闭环。
2. **真实模型/计费未验证**：恢复路径不调用模型、不记账，由「计数不变」的数据库断言覆盖，未做真实计费侧走查。
3. **真实 Linux/HPC 未验证**：本包不操作生产/天河/资金/付费模型。
4. **旧卡清理的 topic 语义**：恢复端用 `keepCardId` 补跑清理（保守把其它 pending 卡 supersede），与 `runZhisheng` 正常路径的 `topic` 语义在极端「同 topic 多 pending 卡」场景下可能略有差异；该差异不改变「被恢复卡 submitted、其余 pending 卡不再可提交」的安全不变量。
