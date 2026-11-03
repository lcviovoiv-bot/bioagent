# QC-DIALOGUE-01 回执（Qclaw）—— 动态澄清表单与多轮衔接（前端 UI 包）

- 派工: 32_动态对话改造启动令.md → QC-DIALOGUE-01（owner=Qclaw，state=awaiting_ack）
- 任务编号: QC-DIALOGUE-01（前端动态表单与多轮衔接；后端 WB-DIALOGUE-01 归 WorkBuddy）
- 计划 PR: #219（共用协议与计划）；本包新 PR base=codex/bioagent-dialogue-foundation-20261023

## 所有权 / 回执

- owner: Qclaw
- 工作树绝对路径: E:\BioGenius\BioGenius_QC01R（git worktree，实体在 E 盘）
- branch: qclaw/bioagent-dialogue-ui-20261023（新建）
- base_sha (40): 287e1f8744e1614d8cbff41746d61d38866befef（32 号启动令指定共同 base）
- base 分支: codex/bioagent-dialogue-foundation-20261023
- head_sha (40): 见提交后 SHA（本轮新 commit）
- 工作树 git status: 仅 5 个独占文件（见下）+ 未跟踪证据目录 qc01/、qc02/（前轮遗留，未纳入本包）

## 独占文件清单（32 号启动令 §4）

- src/components/workbench/ChatPane.tsx（modified）
- src/components/workbench/ClarificationQuestionnaire.tsx（新增）
- src/lib/agent/stream-client.ts（modified）
- tests/clarification-questionnaire.test.tsx（新增）
- tests/clarification-client.test.ts（新增）
- docs/biomni-rebuild/evidence/dialogue-20261023/qclaw.md（交付记录）

未碰：共用契约 clarification-contract.ts、engine.ts、history.ts、chat/route.ts、chat/stream/route.ts、
Prisma/钱包/Worker/schema/账单、技能库 PR #218、backend（WB-DIALOGUE-01）文件。未安装依赖。

## 实现内容（对应 32 号启动令 §4 必做 1-6）

### 1. 按服务端卡片动态渲染单/多/自由文本/自定义补充
- `ClarificationQuestionnaire.tsx`：完全由服务端 `ClarificationCard` 驱动，题数/题目/选项不写死；
  单选用 radio、多选用 checkbox、text 用 textarea；`allowCustomAnswer` 的选项题额外渲染补充输入。
  键盘可用（原生 input/textarea）、题目与输入关联（fieldset/legend + aria-label）、错误可读、屏幕不溢出（min-w-0 + 长文本截断）。

### 2. 提交走 clarification 专用路径，跳过文字锁计划分类与旧 planId
- `stream-client.ts` 新增 `ChatTurnBody.clarification?: ClarificationSubmission`；
  ChatPane 的 `submitClarification()` 用 `{ query:"提交澄清回答", conversationId, mode, clarification }`，
  **不传 planId**，从而不触发 `shouldInvokeLockApi` 的分类与 lock。提交前后共用契约 `validateClarificationSubmission`
  做结构预校验，但**不据此声称服务端鉴权通过**（卡片生命周期/所有权由服务端判定）。

### 3. 一次提交一个 submissionId，同内容重试保持、双发只一次、失败保留输入
- `clarificationFingerprint()` 对答案规范化（问题/选项排序稳定、text trim）后取指纹；
  问卷用 `submissionIdsRef: Map<fingerprint, submissionId>`，同内容重试复用同一 id，改内容换新 id。
- `submitClarification()` 用 `clarificationSubmittingRef` 守卫双发；失败时抛错给问卷 → 保留输入并允许重试。

### 4. 成功后只读；GET 恢复已答/过期；切换会话清理草稿并 abort；主题变化以后端 superseded 为准
- 问卷按 `state.status`（pending/submitted/superseded）渲染：submitted 只读展示服务端返回的规范化 answers，
  superseded 显示「已过期」且不可操作；未知状态（前端无权威）不提交。
- ChatPane 的 `Msg`/restore 增加 message 级 `clarificationState`，从 GET `/api/chat` 恢复权威状态；
  提交成功后调用 `restoreThread(cid)` 让卡片翻转为 submitted（以服务端为准，不本地猜测）。
- 切换会话/新线程沿用既有 `threadEpochRef` 递增 + `streamRef.abort()` 机制；
  问卷在 card.id 变化时重置草稿（不把旧卡片草稿泄漏到新卡片）。旧卡片继续误提交以后端 superseded 拒绝为准。

### 5. 本地 fixture 明确标注；交付前与 WB API 真接线
- 测试用内联 fixture 卡片，已在测试文件头注释明确标注「合成 fixture，不以 fixture 冒充真实后端验收」。
- 本包未接真实 WB API（后端未交付），故未做真实浏览器走通 —— 如实标注，见下「已知未验证项」。

### 6. 保留既有 epoch 隔离与文字聊天，不改 engine/API/schema/账单
- 未改 engine.ts / history.ts / route.ts / schema / 账单 / 技能库界面；
  既有 `threadEpochRef` 线程隔离与 `send()` 文字聊天路径保持不变。

## 验证

- `tests/clarification-client.test.ts`（13 项，纯函数+契约）：
  - 契约解析、规范化、指纹（同内容不同顺序同指纹 / 内容变不同指纹）；
  - buildClarificationSubmission 合法/必填缺失/单选多选/text 带 optionIds/不允许自定义带 text 均正确拒绝；
  - ChatTurnBody 提交不携带 planId（运行时断言 `"planId" in body === false`）；
  - validateClarificationSubmission 对多余字段 fail-closed。
- `tests/clarification-questionnaire.test.tsx`（4 项，react-dom/server renderToStaticMarkup）：
  - pending 渲染题目/选项/必填星号/推荐标签/提交按钮；text 渲染 textarea；
  - submitted 只读不出现提交按钮；superseded 只读显示「已过期」。
- 汇总：**17 pass / 0 fail**（`npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/clarification-client.test.ts tests/clarification-questionnaire.test.tsx`）。
- `npx tsc --noEmit` → **全库 0 错误**。
- 新增/改动文件的 ESLint：`stream-client.ts`、`ClarificationQuestionnaire.tsx`、两个测试文件 → **0 问题**。

## 已知未验证项（诚实边界）

- 仓库无 jsdom / @testing-library/react / vitest，交互行为（点击选择、提交、双发、失败重试、迟到响应）
  只能由纯函数/契约测试 + SSR 静态渲染覆盖，**未用真实浏览器 + 真实后端走通**。
- 未接真实 WB API（后端 WB-DIALOGUE-01 未交付）；`clarificationState` 的 GET 恢复依赖后端返回，前端仅做消费。
- 未安装浏览器运行时或测试依赖；未改 engine/API/schema/账单/钱包/Worker；不声称 Linux 隔离或后端已完成。

## 下一步（交主控）

- 待主控复审精确 head 后，与 WB-DIALOGUE-01 后端联调，再合并隔离副本回归 + 真实浏览器走通，
  对话改造才算完成。本包不自行合并、不推送他人分支、不向 main 推送。

---

# QC-DIALOGUE-01R（34 号复审收口，2026-10-23）

本段是上一轮 QC-DIALOGUE-01（head `3cb664a`）之后按 [34 精确复审](../../34_220与221精确复审.md)
「QC1 / PR220」三条要求做的追加修正，不重做原交付、不新建重复表单。

- 工作树：`D:/Bioserver/agent-worktrees/qclaw-1`（原 E: 工作树不在本机可达范围，分支/PR 未变）
- 已整合主控共享提交：`b69a4dd`（processing 状态 + `ClarificationError` 信封），merge `409d409`
- 本包代码 head：`7b543c737172a78ebd8f40d37c586300689add96`

## 1. P1：abort 悬置 promise → 跨线程永久锁

**成因（复审第 1 条）**：`ChatPane.submitClarification` 用 `new Promise` 包住流，只有
`onDone`/`onError` 能 settle；`stream-client` 的 `abort()` 只调 `controller.abort()`，
catch 里又对 `signal.aborted` 静默返回。切会话后 `finally` 不执行，守卫永久为 true，
新会话提交在守卫处静默 return。

**修法**：
1. `streamZhisheng` 增加 settle-once 语义：每轮**恰好一次**终态回调
   （`onDone` / `onError` / 新增 `onAbort`）；`abort()` 立即触发 `onAbort`，不等 reader 抛错；
   200 但无 `done` 帧的断流也按可重试错误收尾，不再永久挂起。
2. 新增 `submitClarificationTurn()`：把提交变成可 `await` 的 promise，abort 以
   `{aborted:true}` 拒绝 —— 组件不再手写 promise。
3. 守卫从布尔改为 **token**：`finally` 无条件释放「本轮自己的」token
   （`if (ref.current === token) ref.current = null`），既不会因 epoch 变化漏放，
   也不会误清下一轮刚拿到的守卫。

**修前/修后对照（真实运行，同一复现脚本）**：

```
# 旧实现 stream-client（3cb664a），提交中 abort：
RESULT terminal=none     ← 三个终态回调都没触发 = promise 永久 pending
# 新实现：
RESULT terminal=abort    ← 取消立即进入终态，守卫必然被释放
```

复现脚本留档：`D:/Bioserver/_trash/qclaw1/_repro-abort.ts`（未入库，避免占用共享测试文件）。

## 2. 状态与 GET 接线（复审第 2 条）

- `processing`：显示「处理中」徽标 +「答案已送达，正在生成下一步；处理中不可修改，也不会重复提交」，
  字段只读、无提交按钮；**不再把 processing 说成已提交**。
- 每次成功 `done` 后 GET 当前会话同步**所有**卡片状态，**普通文本轮也做**（新话题会 supersede 旧卡）；
  错误轮同样补一次 GET（重试可能已把卡片推进到 conflict/superseded）。
- **未知状态**：GET 已成功但该卡片没有状态时，按 `unknown` 处理，显示「状态待同步」+「重新同步」，
  不可提交；GET 失败不做任何猜测（保持原状态，不擅自解锁）。
- 卡片状态改为 **按 cardId 索引**（`clarificationStates`）而不是按消息 id：本轮内新建消息的本地 id
  与服务端 id 不同，按消息 id 匹配会让同步永远落空。

## 3. 错误线（复审第 2 条 / 33 号 §3 勘误）

- 新增 `parseStreamError()`：同构解析 HTTP 错误 JSON 与 SSE `error` 数据
  （`{code,message,retryable}`、`{error:{...}}`、`{error:"..."}`、`{message:"..."}` 旧体、纯字符串）。
- 重试性只来自 `code` 映射（`clarification_processing`/`clarification_failed` → true），
  显式 `retryable` 字段优先；**不从错误文案推断权限**。
- HTTP 状态码仅在响应体缺 `code` 时兜底（400/404/409/503），401 保持「未登录」文案且不可重试。
- 组件侧：可重试错误在文案后附「（可重试）」并保留同 submissionId 的重试入口（指纹复用）。

## 4. ChatPane 移除 HeroUI（任务书第 4 条）

`@heroui/react` 的 5 个导入全部移除，`ChatPane.tsx` 内 **0 处 HeroUI 引用 / 0 个 `onPress` / 0 个 `isDisabled`**：

| HeroUI | 替换 | 真实改造点 |
| --- | --- | --- |
| `Button` | `@/components/ui/button` | `onPress`→`onClick`、`isDisabled`→`disabled`、`variant="primary"`→class |
| `Input` | `@/components/ui/input` | 去 `fullWidth`/`variant`，`flex-1` + 显式边框/焦点样式 |
| `Chip` | `@/components/ui/badge` | `size="sm"` 无对应，改 `text-xs` + `truncate` |
| `ScrollShadow` | 原生 `<div overflow-y-auto>` | `ref` 直连（`listRef.scrollTo` 保持可用）、`hideScrollBar` 删除 |
| `Typography`(37 处) | 原生 `span` / `p` + Tailwind | `body-xs`→`text-xs`、`color="muted"`→`text-muted-foreground`、`weight="medium"`→`font-medium` |

保留：长回答不抢滚动的既有策略（只有 user 轮自动滚到底）、epoch 隔离、plan 锁定按钮语义不变。

## 5. 验证（本机实跑，命令与结果）

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 澄清客户端 | `node node_modules/tsx/dist/cli.mjs --test tests/clarification-client.test.ts tests/clarification-questionnaire.test.tsx` | **28 pass / 0 fail** |
| 类型 | `node node_modules/typescript/bin/tsc --noEmit --incremental false` | **全库 0 error** |
| HeroUI 残留 | `grep -n "heroui\|onPress\|isDisabled\|ScrollShadow\|Typography" src/components/workbench/ChatPane.tsx` | 无匹配（exit 1） |
| 修前复现 | 旧 `stream-client` + 同一脚本 | `terminal=none`（永久挂起） |
| 修后对照 | 新 `stream-client` + 同一脚本 | `terminal=abort` |

新增用例（client 21 项 / questionnaire 7 项）：

- abort：挂起中的提建立刻以 `aborted` 结束；终态回调恰好一次（`onAbort`，不是 `onError`）；
  重复 abort 是 no-op。
- 断流：200 但无 `done` 帧 → 可重试错误「对话意外中断」；正常 `done` 触发 `onDone`。
- 信封：SSE `error` 的 `code/retryable` 原样归一化；HTTP 409 旧 message-only 体仍可读且由状态码补 `code`；
  HTTP 500 空体给中文兜底；重试性来自 code 映射而非文案。
- 问卷 SSR：`processing` 有处理中反馈且无提交按钮、不出现「已提交」；未知态显示「状态待同步」+「重新同步」
  且不可提交；未同步过的 live 卡仍按 pending 可提交。

## 6. 未验证项 / 依赖（诚实边界）

- **无真实浏览器**：仓库无 jsdom / @testing-library/react / vitest，点击/键盘/滚动/双击等
  交互仍只有纯函数 + SSR 静态渲染覆盖；「提交中切换会话」用流层复现脚本证明终态，未在真实 DOM 点过。
- **后端依赖未解除**：PR220 base 不含澄清路由与 GET `clarificationState`，单独运行会丢 clarification。
  本包只做前端消费与 fail-closed，未越权改 API/registry；组合验收须主控在 WB1 修正后真实提交 + GET 恢复。
- 未安装/下载任何依赖，未改 package/lockfile/CI/schema/账务/调度，未合并、未部署、未推他人分支。
