# WB-DIALOGUE-01 证据：后端语义决策与会话澄清状态

本目录记录 WorkBuddy 在 32 号启动令（动态对话改造）中的后端包交付：让 智生 在起草/执行等副作用之前先做语义判定，信息不足时只问真正缺失的项，并把问答做成服务端持久化、可鉴权、可幂等、可恢复的会话状态。前端归 Qclaw；共用契约、Prisma、钱包、worker、技能库未改动。

- 共同 base：`287e1f8744e1614d8cbff41746d61d38866befef`（`feat(chat): define shared dynamic clarification contract`）
- base 分支：`codex/bioagent-dialogue-foundation-20261023`（本包 PR 的 base）
- 工作分支：`workbuddy/bioagent-dialogue-backend-20261023`
- 工作树：`E:/BioGenius/BioGenius_DLG01`（独立工作树，未动账务分支 `D:/tmp/biogenius-merge`）
- 交付 head：见 PR 回执评论（本文件随该提交一起提交，无法自引用自身 SHA）

## 0. WB-DIALOGUE-01R 返工（34 号精确复审，2026-10-23）

主控 34 号复审指出 WB-DIALOGUE-01（head `d36b674`）三处控制流缺口与一处协议勘误，本包在原 head 后追加修正（不重做原交付、不新建 PR）：

1. **P1-① 模型 propose 绕过资料充分性**：`parseModelDecision` 现强制 re-run `blockingMissing` 且要求 family ∈ `PROPOSE_FAMILIES`。模型自报 `missing:[]` 无法越过服务端事实缺口（如 counts 无 metadata 仍须问分组列）。负例：`counts_differential/propose/missing=[]` 在 counts-only 项目被拒绝，在已具备分组的项目才放行。
2. **P1-② 间接 tool 绕过 draftPlan 门禁**：`dispatchAgentTool` 新增 `mayDraft` 门禁——routed 工具在非 propose 轮被上游拒绝（返回可读说明，不触发 `runBiomniTool → routeToGateway → createDraftPlan`）；`callDeepseek` 的 ctx 传入 `mayDraft`；`isPaperReproductionIntent` 分支加 `mayPropose` 门禁。负例断言拒绝后零 AnalysisPlan/Job/冻结。
3. **P2-③ 后置失败释放 claim 导致重试重复副作用**：`runClarificationTurn` 区分两种失败——`runZhisheng` 抛错（无副作用）才 `releaseClarificationClaim` 回 pending；`completeClarificationSubmission` 抛错（助手消息/计划已持久化）则保留 `processing` 并抛 409 `clarification_processing`，重试命中 in-progress 冲突而非重复起草。
4. **协议接线（主控 b69a4dd 勘误）**：先 cherry-pick 共享契约 commit `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`（只整合，不自行改 DTO）；`toClarificationState` 不再把 `processing` 映射成 `submitted`（processing 保持 processing，submissionId 可带出但 answers 为空）；错误统一为 `ClarificationError`（`code/message/retryable`），code 采用 `clarification_` 前缀枚举，映射 invalid→400/false、not_found→404/false、superseded→409/false、conflict→409/false、processing→409/true、failed→503/true；JSON 与 SSE error.data 均用同一信封。

新增/更新测试：`dialogue-policy`（+1 P1-① 负例）、`clarification-state`（+1 P2-③ processing 状态负例）、`chat-clarification-api`（+2 P1-② 真实 dispatch 负例），并更新旧 code 断言为契约枚举。合并 117/117 全绿。

## 1. 交付内容

| 文件 | 性质 | 作用 |
| --- | --- | --- |
| `src/lib/agent/dialogue-policy.ts` | 新增 | explain / inspect / clarify / propose 决策；缺槽判定；动态卡片生成；模型决策严格校验；topic 键 |
| `src/lib/agent/clarification-state.ts` | 新增 | 服务端卡片加载、状态派生、CAS 认领、幂等重放、过期/替代、认领释放、已答槽位 |
| `src/lib/agent/engine.ts` | 修改 | 每轮先决策；`draftPlan` 统一副作用门禁；只读事实采集；澄清轮编排；移除虚构 token 用量 |
| `src/lib/agent/history.ts` | 修改 | 澄清卡进入可回放摘要（题目原文），避免下一轮重复追问 |
| `src/app/api/chat/route.ts` | 修改 | GET 派生 `clarificationState`；POST 接受 `clarification` 专用路径 + 错误映射 |
| `src/app/api/chat/stream/route.ts` | 修改 | 开流前预校验（返回真实 HTTP 错误）；重放走既有事件；流内错误沿用 error 事件 |
| `tests/dialogue-policy.test.ts` | 新增 | 30 例 |
| `tests/clarification-state.test.ts` | 新增 | 9 例（临时 SQLite） |
| `tests/chat-clarification-api.test.ts` | 新增 | 8 例（两个 HTTP 入口 + 临时 SQLite） |
| `tests/chat-memory.test.ts` | 语义更新 | 区分「决策调用」与「作答调用」，仍断言历史回放 |

未触碰：`src/lib/agent/clarification-contract.ts` 及其测试、`prisma/schema.prisma`、钱包/计费核心、worker、技能库、workflow、`src/components/**`。

## 2. 根因修复：副作用之前的统一提案门禁

旧逻辑 `if (!utterance) { …关键词级联… }` 在模型已经作答之后仍然执行：知识问题命中 `/测序/`、模糊需求命中 `/fastq/` 时都能走到 `createDraftPlan`，甚至用 SKU 默认样本数直接报价。

现在的处理：

1. 每轮先算 `DialogueDecision`（action / family / topic / missing / language / pipelineId）。
2. `action === "explain"` 与 `action === "clarify"` 直接短路，不进入关键词级联。
3. 其余路径中所有 `createDraftPlan` 调用点（8 处）统一改为 `draftPlan(...)`，非 `propose` 时抛 `ProposalNotReadyError`（一句可读说明，不建计划、不冻结）；`biogeniusPlan` 网关调用前同样加 `mayPropose`。
4. `clarification` 提交轮不参与 `classifyPlanUtterance`：回答里写「确认」「批准」不会触发锁计划/审批。

## 3. 决策语义

- `explain`：概念/知识问题（FDR 是什么、方法学区别），直接答，不建计划、不冻结。
- `inspect`：只读查看（余额、目录、已有文件/日志）；或数据尚未到位（刚说「我马上上传」）时等待而不重复追问。
- `clarify`：要推进但缺关键信息，`missing` 只列真正卡住下一步的项（每轮 1–2 个，最多 6）。
- `propose`：`missing` 为空 **且** 项目里确有对应数据（`hasFamilyData`），才允许起草。

缺槽来自真实项目状态（`collectDialogueFacts`：owner-scoped `ProjectFile` + 每个表最多 64 KB 头部读取），例如：

- counts 有、metadata 无分组列 → 只问「样本分组写在哪一列？」，选项就是该文件真实表头；
- 差异表表头缺 `padj` → 只问列映射；
- 已有差异表 + 画图 → 直接 `plot-agent-v1`，不要求 FASTQ/比对/完整 RNA 流程；
- FASTQ 有读段 → 不追问物种（SKU 默认参考可用）；提到斑马鱼等非模式物种才问物种；
- 公共数据无 accession → 只问 accession。

模型决策为可选增强：JSON 模式、temperature 0、严格校验（action/family/language/槽位闭集、禁止 propose 带缺口、禁止对无数据 propose、禁止额外键）；任何失败（无 key、HTTP 错、坏 JSON、越界槽位）都退回确定性决策，不做「已看过文件」这类虚构陈述。

## 4. 协议接线（与共用契约一致）

- `POST /api/chat` 与 `/api/chat/stream` 新增可选 `clarification: ClarificationSubmission`；结构先用共用 `validateClarificationSubmission` 校验，再对 **服务端持久化的卡片** 校验。
- 卡片由服务端生成，存于助手 `Message.payload.cards`，生命周期存于 `payload.clarification`；回答的规范化内容存于该轮用户 `Message.payload.clarificationSubmission`（原文 + 展示用的题目/选项文字）。
- `GET /api/chat` 在消息对象上返回可选 `clarificationState`（`pending` / `submitted` / `superseded` + 规范化 answers + submissionId），完全由持久记录推导，不信任客户端状态。
- 错误语义：非法回答 400；无权访问会话/卡片不存在 404；已过期/已被替代/已提交/同 id 内容不同/进行中 409（进行中带 `retryable: true`）。SSE 在开流前返回真实 HTTP 错误；流内错误仍是既有 `error` 事件，并附带同样的 `code`。

## 5. 恰好一次与恢复

- 认领用 SQLite 上的 compare-and-swap：`UPDATE Message SET payload=? WHERE id=? AND payload=?`（旧 payload 字符串比对）。并发两请求不可能同时匹配同一前像，只有一个能进入模型调用与起草。
- 成功后写入 `outcome`（reply + cards），同 `submissionId` 同规范化内容的重试直接**重放**，不再调用模型、不重复建计划。
- 同一卡第二个 `submissionId` → 409 `clarification_card_already_submitted`；同 id 不同内容 → 409 `clarification_submission_conflict`。
- 捕获到的失败会把认领释放回 `pending`（可重试）；进程真中断时保持 `processing`，后续请求诚实返回「进行中/待恢复」，不伪装成从未发生。
- 每会话最多一个有效卡：新卡或话题变化时把旧 pending 卡置为 `superseded`；24h TTL 后视为过期，均不可再提交。

## 6. 测试命令与结果（独立临时库，不写部署 DATABASE_URL）

```
npx tsc --noEmit                                        # exit 0
npx eslint <本包 9 个改动文件>                            # 0 error, 0 warning
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/dialogue-policy.test.ts \
  tests/clarification-state.test.ts \
  tests/chat-clarification-api.test.ts \
  tests/chat-memory.test.ts \
  tests/chat-isolation.test.ts \
  tests/plan-catalog-fastq.test.ts \
  tests/plan-nl-confirm.test.ts \
  tests/retrieve-revise.test.ts \
  tests/clarification-contract.test.ts \
  tests/agent-data-tools.test.ts
```

合并运行：**113 tests / 113 pass / 0 fail**。逐套件（单独运行，有重叠不相加）：

| 套件 | tests | pass | fail |
| --- | --- | --- | --- |
| dialogue-policy | 30 | 30 | 0 |
| clarification-state | 9 | 9 | 0 |
| chat-clarification-api | 8 | 8 | 0 |
| chat-memory | 11 | 11 | 0 |
| chat-isolation | 4 | 4 | 0 |
| plan-catalog-fastq | 5 | 5 | 0 |
| plan-nl-confirm | 10 | 10 | 0 |
| retrieve-revise | 13 | 13 | 0 |
| clarification-contract（未改动） | 15 | 15 | 0 |
| agent-data-tools | 8 | 8 | 0 |

数据库隔离：每个套件在 `before` 里删除并 `prisma db push` 自己的 `file:./*.db`（落 `prisma/`，随 worktree 在 E 盘），`after` 删除 db 与 journal。

## 7. 正负例证据（断言数据库副作用，不只断言文案）

未就绪（无文件时提问）：`POST /api/chat`「帮我做个 RNA-seq 差异分析」→ `decision.action=clarify`，卡 1 题；`AnalysisPlan`/`AgentRun`/`Job`/`TaskBill` 计数不变，钱包 `frozenFen=0`、`availableFen` 不变；GET 显示 `status: "pending"`。

知识问答：`FDR 是什么？` → `explain`，无澄清卡、无计划卡，计数与钱包不变。

提交与幂等：首次提交 200 且 `clarificationState.status="submitted"`；重复同 id 同内容 200 且 `replayed=true`；同 id 改答案 409 `clarification_submission_conflict`；换 id 再提交 409 `clarification_card_already_submitted`；伪造选项 400、伪造卡片/跨账号 404、缺 conversationId 400；全程无新增计划/任务/账单、无冻结。

「批准」当答案：`answers[0].text="批准"` → 200，但 `decision.action != propose`，无 locked 计划、无 Job、`frozenFen=0`。

已具备数据（正例）：seed `dlg_counts.tsv` + `dlg_metadata.tsv`（表头 `sample/tissue/age`，无分组列）→ 提问只问分组列且选项就是真实表头；回答 `tissue` 后 `decision.action=propose`，起草 `bulk-rnaseq-v1` 草案（`status=draft`），`AnalysisPlan=1` 但 `Job=0`、`TaskBill=0`、`frozenFen=0`（原审批门禁未被绕过）。

SSE：已消费卡片再提交 → **HTTP 409**（不是 200 + error 事件）；伪造选项 → HTTP 400；正常提交 → `text/event-stream`，含 `event: reply` / `event: done`；模糊需求 → 事件流里出现 `"kind":"clarification"`。

## 8. 未验证 / 残余风险

1. **前端真接线**：本包只保证服务端契约；`ChatPane`/`ClarificationQuestionnaire` 由 Qclaw 提供，浏览器端渲染与双击去重未在本包验证。
2. **跨进程恰好一次**：CAS 依赖单库（SQLite/Postgres）原子 UPDATE；多实例共享同一数据库成立，多实例各自本地 SQLite 副本不成立（与仓库既有部署方式一致）。进程中断留下的 `processing` 需人工/后续任务恢复，未实现自动回收定时器。
3. **模型决策只做了 stub 边界**：测试用固定响应证明「坏 JSON/无 key 时退回确定性决策」，未用真实模型评测科学场景召回率；§5 的九个动态场景中，知识问答、模糊 RNA、counts 缺分组、DE 画图、FASTQ 缺数据、公共数据缺 accession、文献缺 PDF 有自动化覆盖，「已有日志排障」「多轮话题切换后旧卡不可复用」以状态机与 topic 规则覆盖，未做真实浏览器多轮走查。
4. **fastq/single_cell 的「等待上传」语义**：回答「我马上上传」后本轮为 `inspect`（不重复提问、也不起草）；上传完成后的下一轮依赖真实文件出现才 propose，未接入上传事件自动续跑。
5. **未新增 Prisma 模型**：卡片与回答都放在 `Message.payload` JSON 里（启动令要求）。因此没有数据库级唯一约束，幂等靠 payload CAS；如需强约束需主控授权改 schema。
6. **本包无 SQLite 迁移**，故 `python -m unittest` 迁移负例不适用（未改 schema/migrations）。

## 9. 基线既有失败（非本包引入，未修改）

在 base `287e1f8` 上即失败，与本包无关，仅记录以便主控核对：

- `tests/literature-pdf.test.ts` 的 `biomni literature tools` 10 例：测试调用 `runBioAgentTool`，base 的 `src/lib/agent/biomni/registry.ts` 只导出 `runBiomniTool`（`git show 287e1f8:src/lib/agent/biomni/registry.ts | grep -c runBioAgentTool` = 0）。
- `tests/heroui-adopt-wave.test.ts` 的 `keeps muted Typography mapped to muted-foreground`：断言 `--accent: #0284c7`，base 的 `src/app/globals.css` 已改为 HeroUI token 结构（该文件与本包 diff 为空）。

## 10. WB-DIALOGUE-02 返工（35 号复审，2026-10-23）

主控 35 号复审 + 真实故障注入探针复现了 **CTRL-221-retry 阻断项**：真实 JSON 入口创建计划后注入 `prisma.analysisPlan.updateMany` 失败，再用同一 submissionId 同内容重试，计划数 1→2，违反幂等。本包修复两项根因并新增真实故障注入负例（继续 PR #221，追加于 `fe7700f`，不新建 PR、不推送、不合并）。

### 10.1 修复 1：澄清轮幂等（核心 P2，`src/lib/agent/engine.ts`）

根因：`runClarificationTurn` 只在 `await runZhisheng` 返回后置 `ran=true`，而 `runZhisheng` 内部**先创建计划、保存助手消息，再执行尾部的 `supersedePendingCards` / `analysisPlan.updateMany`**。尾部后置失败时 `ran` 仍为 false，catch 把 claim 释放回 pending，重试再建计划。注释「runZhisheng 抛错所以无副作用」不成立。

修复：
- 删除内存 `ran` 标记，改用持久化判定 `clarificationTurnStarted`：`runZhisheng` 的**第一条持久化写入**是该轮用户消息（`payload.clarificationSubmission.submissionId`）。该行存在 ⇒ 该轮已（或可能已）产生助手回复/草案等副作用 ⇒ **保留 `processing`**，重试命中 in-progress 冲突而非重复执行；该行不存在 ⇒ 在首次写入前失败 ⇒ 才释放回 `pending`。
- 失败时抛 409 `clarification_processing`（retryable=true），已持久化的计划/助手回复即恢复点，绝不静默重跑。

### 10.2 修复 2：processing 冲突误判（`src/lib/agent/clarification-state.ts`）

原 processing 分支 `const same = ...; void same;` 把**不同 submissionId / 同 id 不同答案**也一律返回 processing/retryable=true。现改为：
- 同 submissionId + 同 canonicalHash → 409 `clarification_processing` / retryable=true（可重试）
- 不同 submissionId，或同 submissionId 不同 canonicalHash → 409 `clarification_conflict` / retryable=false（不可重试）

另把 `errorResult` 改为始终携带布尔 `retryable`，满足共享 `ClarificationError` 契约（`retryable: boolean`），不再对不可重试错误缺字段。分别覆盖同 id 同内容 / 同 id 异内容 / 异 id 三种情况（`clarification-state.test.ts` 新增 1 例）。

### 10.3 修复 3：真实故障注入负例（关键，`tests/chat-clarification-api.test.ts` 新增 CTRL-221-retry）

seed counts + metadata（无分组列）→ 提问分组列 → 回答 tissue → 在单例上注入 `prisma.analysisPlan.updateMany` 抛错 → 断言（全部为数据库副作用，非文案）：

| 时点 | 计划数 | 卡状态 | 钱包 frozenFen | 钱包 availableFen |
| --- | --- | --- | --- | --- |
| 注入前 | N | pending | 0 | 50000 |
| 首次提交（updateMany 注入失败） | N+1（非 N+2） | processing | 0 | 50000 |
| 同 id 同内容重试 | N+1（不变） | processing | 0 | 50000 |

即：**计划数 1（非 2），钱包冻结/可用不变，卡保持 processing 不重开**。

### 10.4 修复 4：既有修正保留

`parseModelDecision` 的 PROPOSE_FAMILIES + blockingMissing、dispatch 前 `mayDraft` 检查、processing/error envelope 接线均未回退。

### 10.5 DB 初始化障碍（非业务缺陷）的复跑方式

主控 Windows 探针「原测试新建 SQLite 的 `db push` 先失败」为环境障碍：本 worktree 复用主工作树 node_modules，相对 `file:` URL 被解析到主工作树的 `prisma/` 目录，与 `db push` 写入本 worktree 的目录不一致。三个 DB 套件（clarification-state / chat-clarification-api / chat-memory）改为**显式创建空 SQLite 文件 + 绝对临时 URL**（`file:<cwd>/prisma/*.db`），使 Prisma CLI 与生成客户端解析到同一文件；业务断言不变。

### 10.6 测试命令与结果

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/dialogue-policy.test.ts tests/clarification-state.test.ts \
  tests/chat-clarification-api.test.ts tests/chat-memory.test.ts
```
退出码 **0**；**64 tests / 64 pass / 0 fail / 0 cancelled**。

类型检查：`node node_modules/typescript/bin/tsc --noEmit --incremental false` → 退出码 **0**。

| 套件 | tests | pass | fail |
| --- | --- | --- | --- |
| dialogue-policy | 31 | 31 | 0 |
| clarification-state（+1 processing 三态负例） | 11 | 11 | 0 |
| chat-clarification-api（+1 CTRL-221-retry 故障注入） | 11 | 11 | 0 |
| chat-memory | 11 | 11 | 0 |

### 10.7 未验证 / 残余风险

1. **processing 恢复是人工/后续语义**：故障后卡停在 processing，同内容重试返回 409/retryable=true，未实现把已持久化助手回复自动回填为 `submitted` 的自动恢复定时器（与 §8.2 一致）。
2. **跨进程恰好一次**仍依赖单库原子 CAS（同 §8.2）。
3. `runZhisheng` 在「用户消息已写、但助手消息/计划尚未写」的极窄窗口（助手消息 `message.create` 自身抛错）同样保守保留 processing，不做自动回填。
4. 未新增 Prisma 模型/唯一约束（启动令要求），幂等仍靠 payload CAS + 持久化判定（同 §8.5）。
