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
