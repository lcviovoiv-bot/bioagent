# Swarm 对齐施工合同（2026-11-25）

来源：`DEEP-DIVE-20261125-swarm.md`（上游事实层）+ 本机基线 `D:/Temp/bioagent-ship-share-a92a1e2b`（= 生产 `b907c7a2`）
+ 本批新增 `src/lib/agent/swarm/plan.ts`（计划语言，16/16 断言）。

这份文档是**可施工的目标**，不是又一遍盘点。逐项给出「上游事实 → 我方目标 → 差集 → 批次 → 验收」。
凡上游没有、由我方定的，都标 **【我方裁决】** 并写理由；凡不确定的，写进 §九，不许含糊过去。

---

## 一、三条必须先裁决的产品冲突

### R1 批准只存在于 Swarm 路径 【我方裁决】

2026-11-22 的裁决是「对话路径不再中途停下确认」，那次删的是**计划卡 → 用户批准 → 才执行**的整条链。
Swarm 的批准不是同一样东西：它批准的是**成本承诺**（跑多少个 agent、多少轮、多少钱），不是「方案是否合理」。
两者并存的口径必须写死，否则又会退回到「结果区永远空」：

| 路径 | 确认次数 | 确认对象 |
|---|---|---|
| 单 agent（默认） | **0** | 无 |
| Swarm（用户显式开启） | **1，且仅 1 次** | 范围 + agent 数 + 预算 + 轮数，一张卡 |

批准之后**不再有任何确认**；steering 是改方向的消息，不是审批。

### R2 `subAgents` 开关必须真正 gate，并且只 gate「自动委派」【我方裁决】

现状：`settings-panels.tsx:598` 的开关只写进 `personalization`，`src/` 里没有任何执行代码读它
（`grep subAgents` 除设置面板与 `personalization.ts` 外为空）。开关是悬空的，文案却在承诺
「允许智能体把独立的研究、评审与核验工作交给子智能体」。

裁决：该开关语义收窄为**「允许主智能体自行委派（不询问用户）」**，默认 off；开启后单 agent 路径可自动建子任务。
Swarm 模式**不受它约束**——用户已经显式打开 Swarm 并批准了数量，再让另一个开关挡一道是重复授权。

### R3 排名不许裸叫 Elo 【我方裁决】

上游自己就降级了："Elo scores reflect the lead agent's judgments of arguments; these hypotheses have not been
experimentally validated."（P）我方沿用同一个词，但必须满足三条才允许出现在 UI：① 有 `comparisons` 计数；
② 每次比较存 rationale；③ 结论区固定带 `not_experimentally_validated` 标记。
没有比较记录就只有 `score`，不许显示 Elo。

---

## 二、规模口径：抄语义，不抄营销数字 【我方裁决】

| 项 | 上游 | 我方目标 | 理由 |
|---|---|---|---|
| 每任务 agent 上限 | 1000（beta） | schema 上限 `MAX_AGENTS_PER_SWARM=1000`；**部署上限** `BIOMNI_SWARM_MAX_AGENTS`，默认 **60** | 1000 是产品承诺，不是我方当前机器的能力。上限做成配置，数值由部署决定，代码里不写死 |
| 同时运行 | 10 | `BIOMNI_SWARM_CONCURRENCY`，默认 **10** | 这条可以直接对齐：10 个并发 LLM 调用是可行的 |
| 轮数 | 5（案例 B）、2 轮修订（案例 C） | `maxRounds` 默认 5，上限 10 | 轮数是计划属性，由 lead 声明、用户批准 |
| 层级 | 3 层（系统→疾病→方面） | **不限层**，因为层级是计划属性 | 见 §三 的架构判断 |

**架构判断（这是整份合同里最重要的一句）**：上游的层级是 `under` 树，**执行栈始终是平的**——
成员不派生子成员，由调度器按计划派活。所以我方现有的 `SUBAGENT_DEPTH=1` 限制**不需要动**：
它约束的是「子任务能不能再委派」，而 swarm 的树长在 `swarm_plan` 里，不长在调用栈上。
把这两件事分开，8 个子任务、1 层深度的旧闸门可以原样保留。

---

## 三、数据模型（字段名与上游同义）

> **2026-11-26 对齐裁决（R4）：成员就是会话，不是会话旁边的行。**
> 上游 `/swarm/tree` 的节点是
> `{session_id, session_name, task_name, session_status, parent_session_id, root_session_id, descendant_count, swarm_plan}`，
> 计划是文件 `execution_trace/SWARM.json`，轮次是同父兄弟批 + `builds_on` 边 —— 没有 swarm 实体表。
> 因此身份层用 `Conversation.agentSwarm / parentSessionId / rootSessionId / descendantCount`（上游同构），
> 下面三张表降级为**调度账本**：`SwarmRun.conversationId` / `SwarmMember.conversationId` 都唯一，
> 指向真实会话。成员列**已必填**（S2.1 落地：派发时同一事务建子会话，不存在「没有会话的成员」），
> 成员产出写在子会话的助手消息里（`payload.source = "swarm_member"`），账本只剩 `errorCode`。
> 证据与取舍见 `docs/biomni-parity/W15-SWARM-PERSIST-20261126.md` §五。

```prisma
model SwarmRun {
  id             String  @id @default(cuid())
  userId         String
  projectId      String
  conversationId String?
  /// 主任务；成员不挂在这里，成员挂 SwarmRun。
  parentRunId    String
  /// planning | awaiting_approval | running | paused | synthesizing | done | error | cancelled
  status         String  @default("planning")
  goal           String
  /// 范围问答的结构化结果（器官系统数、样本数、评估指标…）。
  scopeJson      String  @default("{}")
  /// 与上游同构的 swarm_plan（JSON 字符串）。见 src/lib/agent/swarm/plan.ts
  planJson       String  @default("{}")
  planRevision   Int     @default(1)
  approvedAt     DateTime?
  /// 用户批准时承诺的 agent 数 / 并发 / 轮数——成本闸，不是建议值。
  maxAgents      Int     @default(0)
  concurrency    Int     @default(10)
  maxRounds      Int     @default(5)
  round          Int     @default(0)
  repeatIf       String  @default("")
  budgetJson     String  @default("{}")
  consumedJson   String  @default("{}")
  /// Results：一份汇总报告的文件 id。
  summaryFileId  String?
  errorCode      String  @default("")
  createdAt      DateTime @default(now())
  startedAt      DateTime?
  endedAt        DateTime?
  members        SwarmMember[]
  rounds         SwarmRound[]
  notes          SwarmNote[]
  steers         SwarmSteer[]
  @@index([userId, status])
}

model SwarmMember {
  id          String  @id @default(cuid())
  swarmRunId  String
  /// 成员的身份就是这个子会话（上游 parent_session_id）。唯一 —— 一个子会话只能一行成员。
  /// **必填**：派发时同事务建子会话；成员产出不在本表，在子会话的助手消息里。
  conversationId String @unique
  userId      String
  /// 计划节点名（= swarm_plan.tasks[].name），扇出的第 ordinal 个实例。
  nodeName    String
  ordinal     Int     @default(0)
  /// 扇出区分后缀（sample_a / COL1A1 / disease name），供跨支配对与展示。
  suffix      String  @default("")
  /// researcher | reviewer | planner | proposer | critic | judge | synthesizer
  role        String  @default("researcher")
  round       Int     @default(1)
  /// queued | running | done | error | skipped
  status      String  @default("queued")
  /// 派发上下文：builds_on 的结果摘要 + 命中的黑板条目。
  inputJson   String  @default("{}")
  /// 失败原因。产出与 trace 都在子会话的助手消息里（`payload.source = "swarm_member"`）。
  errorCode   String  @default("")
  budgetFen   Int     @default(0)
  consumedFen Int     @default(0)
  startedAt   DateTime?
  finishedAt  DateTime?
  @@unique([swarmRunId, nodeName, ordinal, round])
  @@index([swarmRunId, status])
}

model SwarmRound {
  id           String  @id @default(cuid())
  swarmRunId   String
  index        Int
  /// open | closed | failed
  status       String  @default("open")
  /// 选择函数的结果（metric 名、best member、数值）。
  metricJson   String  @default("{}")
  bestMemberId String?
  /// lead 对本轮的决策摘要（为什么进下一轮 / 为什么停）。
  note         String  @default("")
  startedAt    DateTime @default(now())
  endedAt      DateTime?
  @@unique([swarmRunId, index])
}

model SwarmNote {          // 共享黑板
  id         String @id @default(cuid())
  swarmRunId String
  round      Int
  memberId   String?
  /// finding | entity | claim | caveat
  kind       String
  /// 具名实体：基因符号 / 化合物 / 队列 / 试验号。跨支连接全靠它。
  key        String @default("")
  text       String
  createdAt  DateTime @default(now())
  @@index([swarmRunId, key])
  @@index([swarmRunId, round])
}

model SwarmSteer {
  id         String @id @default(cuid())
  swarmRunId String
  userId     String
  text       String
  /// 生效轮次：steering 不打断当前轮，下一轮开工时读取。
  appliedRound Int
  createdAt  DateTime @default(now())
}
```

锦标赛（案例 C）另加两张，S5 才建：

```prisma
model SwarmIdea {          // 假设 / 方案 / 候选
  id, swarmRunId, round, proposerMemberId, parentIdeaId?, revision Int, text, status
}
model SwarmComparison {    // 两两比较的账本，没有它不许叫 Elo
  id, swarmRunId, aId, bId, winner("a"|"b"|"tie"), rationale, judgeMemberId, createdAt
}
```

**与既有表的关系**：成员**不复用** `SubagentTask`。理由：`MAX_SUBAGENTS_PER_RUN=8` 是对话面的成本闸
（`subagent.ts:24`），而 swarm 的成本闸是批准时承诺的 `maxAgents`；把两者塞进一张表会让 8 变成隐性上限。
复用只发生在**执行接口**：`SubagentRunner`（一次模型调用 + 计费）与 `appendSubagentTrace`（轨迹写）。
调度、状态机、预算由 `SwarmRun` 自己拥有。

**落地分批**：`prisma/sql/20261125_swarm_runtime_create.sql` 只建 S1 要用的三张
（`SwarmRun` / `SwarmMember` / `SwarmRound`）。`SwarmNote` / `SwarmSteer` 随 S4 建，
`SwarmIdea` / `SwarmComparison` 随 S5 建——它们此刻没有任何代码写，建了只是多一次
手工生产迁移（`BIOMNI_SKIP_DB_PUSH=1`，迁移不可回滚）。列与 `prisma schema` 的逐字段对齐
由 `tests/swarm-schema.test.ts` 守着，并已实测重建三表后 `prisma db push` 报 `already in sync`。

## 四、编排状态机

```
planning ──(lead 出计划)──► awaiting_approval ──(用户批准)──► running
                                   │                            │
                                   └──(取消)──► cancelled        ├─逐轮: dispatch → pump → close round
                                                                 ├─(预算耗尽/轮数到/无 eligible)─► synthesizing ─► done
                                                                 └─(pause)─► paused ─(resume)─► running
```

一轮（round）的三段：

| 段 | 做什么 | 硬约束 |
|---|---|---|
| `dispatch` | 按计划挑 eligible 节点（`under` 全 done、`builds_on` 全 done），按 `count` 实例化成员入队 | 有效成员总数 ≤ `maxAgents`；超了就按 `count` 等比例裁（记 `clampedFrom`，不许静默） |
| `pump` | CAS 领 `queued` 成员，最多 `concurrency` 个同时 running；跑 runner，写 result + notes | 两个 worker 不能跑同一成员；单成员失败不终止本轮 |
| `close` | 无 queued/running 时收轮：从成员自报的 `score` 选优 → 写 `SwarmRound.metricJson` / `bestMemberId` → 判是否进下一轮 | 进下一轮的唯一依据：本轮有**可比的胜者** 且 `repeat_if` 机械求值为真；没有指标就没有下一轮（重复而无择优＝把同一次实验再做一遍） |

**失败语义 【我方裁决】**：成员 `error` 记为完成（不重试，不阻塞），但同一节点**失败率 > 50%** 时该节点判 `error`；
`synthesizing` 必须在报告里列出失败成员数与原因，不许把 500 个 agent 当 500 个成功来写。

**预算语义**：`consumed >= budget` 时不再 dispatch，且在**当前轮收轮之后**才进 `synthesizing`——
先把这笔钱换来的结果与胜者记进账，再停；报告标注「预算耗尽，覆盖 N/M」。
S2 曾把该判定放在收轮之前，结果是：最后一个成员花光预算时，整轮连同 `bestMemberId` 一起被跳过，
账上只剩「预算耗尽」。S3 把判定挪到 `allTerminal → close_round` 之后（`schedule.ts`）。

**steering 语义 【我方裁决】**：消息写入 `SwarmSteer.appliedRound = round + 1`，下一轮 dispatch 时拼进
lead 的轮次上下文。**不改当前轮**——中途改写正在跑的 10 个成员只会让结果不可归因。

**判定层已落地**：上面这张图里"下一步做什么"的部分是纯函数
`src/lib/agent/swarm/schedule.ts::nextSchedulingStep({run, plan, members, totalMembers})`，
返回 `dispatch | run | close_round | synthesize | wait | halt` 六种之一，零 I/O、零数据库。
S1/S2 要做的只是把它的返回值翻译成「建行 / 认领 / 收轮 / 汇总」，判定本身已被 13 条断言锁住
（未批准不派发、批准数是全 run 上限、父节点未完成子节点等着、`builds_on` 未完成阻塞、在飞优先、
失败率过半才判节点失败、预算/轮数/取消三种收尾；另加 S2 暴露并修掉的两条：**到批准上限即视已有
实例为该节点的全部扇出**，否则被裁剪的节点永远等不齐；**按缺失 `ordinal` 补齐**，否则插入中途
崩溃的节点永远凑不齐）。

**收轮之后（S3 已落地）**：收轮做四件事，顺序固定——
①从本轮 `done` 成员的 `traceJson` 里读 `score` 条目，按**同一个指标名**选 best（指标名有分歧且票数相同 → 不选；优劣方向互相矛盾 → 不选）；
②写 `SwarmRound.metricJson`（含 `selection` 与 `repeat` 两段）与 `bestMemberId`，`note` 里写清谁赢、为什么进/不进下一轮；
③过闸：预算 → 轮数上限 → 本轮是否有节点失败率过半 → 有没有胜者 → `repeat_if` → **下一轮还养不养得起**；
   最后这道名额闸（`totalMembers >= maxAgents` → `agents_exhausted`，run 的 `errorCode = agent_ceiling`）是
   「条件已成立、但派不出人」的补充理由，不是独立的终止理由——单轮计划把名额用完了是**跑完了**，不能报成被裁；
④repeat 且名额够时 CAS 推进 `round` 并开下一轮的行（两个 worker 只有一个能推进），否则先落账再转 `synthesizing`。

**先收轮再停**：预算耗尽与名额耗尽都必须在 `closeRound` 之后才转状态，否则这一轮付过钱的胜者会连同账本一起消失；
反过来，名额不够就**不能**先 `advanceRound`——那会留下一条永远 `open`、无成员无 metric 的空轮行，并把「没人了」误报成「没钱了」。

下一轮的成员由 `builds_on` 之外的**显式通道**拿到上一轮胜者：dispatch 时把 `prior_best` 写进 `inputJson`，
run 时把胜者全文以 `上一轮最佳（<指标>=<值>）` 拼进 prompt 的「上游结果」。这是上游
「ten agents each try a different idea on the best model so far」的机械形态——不是靠同轮成员互相看。
**为什么不用 `builds_on` 这条边**：计划里的 `builds_on` 指向一个**节点**，而"上一轮谁赢"在写计划时还不存在；
把胜者塞进计划等于伪造一条指向未定结果的边。`builds_on` 表达的是层内依赖，跨轮基线是运行期事实，两者分开记。

**`repeat_if` 的判定边界 【我方裁决】**：上游把它当给人看的条件句（如 "if prediction error is still
above 0.75"）。我方只机械求值 `<指标> <比较符> <数值>` 这一种形状；**其余一律不重复**并把原文写进
`note`（`repeat_if_unparsed`）。理由：让模型去解释一句自然语言再决定要不要再花一轮的钱，
等于把成本闸交给被闸的那一方，且同一句话两次解释可以给出相反答案。计划作者要重复，就写成可判定的形状。

**没有指标就没有下一轮 【我方裁决】**：`score` 是成员自报的（成员输出契约的第四个字段），不是我们事后
从散文里抠数字。一个全员没报数的轮次 `bestMemberId` 为 `NULL`、`note` 写「未给 score」，
run 停在 `synthesizing`——宁可少一轮，也不假装选过优。

## 五、接口契约

| 方法 | 路径 | 作用 | 关键错误 |
|---|---|---|---|
| POST | `/api/agent-runs/[id]/swarm/plan` | 建 `SwarmRun`，跑 lead 分解，落 `planJson`，状态 `awaiting_approval` | 409 `run_not_terminal`、402 `budget`、503 `runner_unavailable` |
| POST | `/api/agent-runs/[id]/swarm/[swarmId]/approve` | `{planRevision, maxAgents, maxRounds}` → `running` | 409 `plan_revision_stale`、409 `agents_over_cap`、409 `invalid_state`（已不是待批准）、400 `invalid_scope` |
| GET | `/api/agent-runs/[id]/swarm/[swarmId]` | 状态 + plan + 成员摘要 + 轮次（等价上游 `child-tree`） | 404 归属不符 |
| POST | `/api/agent-runs/[id]/swarm/[swarmId]/steer` | `{text}` → 写 steer | 409 `swarm_not_running` |
| POST | `/api/agent-runs/[id]/swarm/[swarmId]/pause` · `/resume` · `/cancel` | 生命周期 | 409 `invalid_state` |
| GET | `/api/agent-runs/[id]/subagents` | **保留不动**：对话面子任务 | — |

鉴权沿用 `requireLinkedUser` + 归属过滤 + `assertSameOrigin`（与现有子任务路由同一套，
见 `src/app/api/agent-runs/[id]/subagents/route.ts:66`）。上游是纯 cookie 鉴权，我方多一层同源，保留。

**S1b 落地时的四条取舍**

| 取舍 | 理由 |
|---|---|
| plan 从请求体收，不在这里调模型 | `lead.decompose` 是 S2。同一个 `validatePlanForWrite` 将来直接吃模型输出，所以现在是「先装闸门、后装水泵」 |
| 父运行必须已终态才能起 swarm（409 `run_not_terminal`） | swarm 是对已完成结果再做一遍，不是给在跑的 run 加外挂 |
| 每个父运行只允许一个未结束的 swarm（409 `swarm_already_open`） | 两个并行的 swarm 会让"批准了 60 个 agent"这句话失去意义 |
| `concurrency = min(caps.concurrency, maxAgents)` | 60 个名额里的第 7 个并发槽毫无用处；给多了只是把账单变快 |
| 未实现 402 `budget` | 该错误属于 `runner_unavailable` 同族的**执行期**检查（S2 调 runner 时才有花费）。S1b 全程零花费，凭空返回 402 是假信号 |

**批准为什么是交互式事务**（2026-11-27 修）：`$transaction([updateMany, round.create])` 两个语句都会执行，
CAS 输掉的那一方照样插 `index=1` 的轮次行，撞 `@@unique(swarmRunId, index)` → 整笔回滚 → 被兜底 catch
成 `503 swarm_unavailable`。数据没错，但「别人已经批过了」被说成「服务挂了」，用户会原地重试那个不可能成功的动作。
现在 CAS 与开轮放在同一个交互式事务里，**只有赢了 CAS 才写轮次行**，输的一方按真实原因回 409 `invalid_state`
（或 `plan_revision_stale`）；上一次尝试死在两条写之间留下的轮次行按「复用」处理，不产生第二行。

## 六、提示词（五套，全部要求结构化输出）

| # | 角色 | 输入 | 输出 | 硬约束 |
|---|---|---|---|---|
| 1 | `lead.decompose` | goal + scope + `maxAgents` + `maxRounds` | `swarm_plan` JSON | 只输出 JSON；`kind` 用法正确；每个 `count` 必须与 `note` 里的理由一致；有效 agent ≤ `maxAgents`；`repeat_if` 要么给条件要么 null |
| 2 | `member.execute` | 节点 + role + `builds_on` 摘要 + 命中的黑板条目 | `{finding[], entities[{key,type,claim}], text}` | 没找到就写"未找到"；不许把上游结论当自己的结果；`entities.key` 用规范符号（基因用 HGNC symbol） |
| 3 | `critic.review` | 提案全文 + 其他提案标题 + 评审维度 | `{issues[{claim,severity,evidence}], verdict}` | 只批评，不复述；每条 issue 必须指向提案里的具体句子 |
| 4 | `lead.rank` | 两条提案 + 维度 | `{winner, rationale}` | 必须二者择一或 tie；rationale 不得引入提案里没有的证据 |
| 5 | `lead.synthesize` | 全部轮次 + 指标 + 黑板 + 失败清单 | 报告 + 缺口清单 + `not_experimentally_validated` 标记 | 数字必须能在成员结果里找到出处；失败成员必须列出 |

`member.execute` 的输出格式是**黑板能用的前提**：`entities` 让跨支连接成为可能（案例 A 的 11 个跨器官系统基因），
纯文本摘要做不到这件事。

**`lead.decompose` 我方实现（S8）**：`src/lib/agent/swarm/decompose.ts` 只做三件事——组装提示词、调一次模型、
严格解析。三条口径都是有意选的：

- **严格到「一个字段错就整份失败」**：解析复用 `validatePlanForWrite`，错误码固定五个
  （`not_json` / `schema_invalid` / `unknown_reference` / `agents_over_cap` / `rounds_out_of_range`）。
  `unknown_reference` 与 `schema_invalid` 分开报，因为修法不同：前者是计划内部不自洽（模型把上一轮的名字记混），
  后者是字段写错。不做补默认值、不做裁掉非法字段再放行——那会把一份错误计划伪装成合法的，代价在派发时才付。
- **不重试**：解析失败就回 422，由调用方决定要不要再来一次。自动重试会把「这个模型写不出这份 JSON」
  翻译成「多烧几次钱」，并让成功的那次掩盖失败原因。
- **不写库**：只产出计划，落库仍走 `POST /swarm/plan`。重跑 decompose 不会留下孤儿 `SwarmRun`，
  批准前反复调整计划只花模型调用的钱。路由 `POST .../swarm/decompose` 的检查顺序是
  闸（403 `swarm_disabled`）→ 执行器（503 `runner_unavailable`）→ 上限（422，不花调用）——
  反了会让用户因为「自己关了开关」收到「执行器没配」的误导。

## 七、UI 面与 i18n

| 面 | 位置 | 上游同名 | 必须有的行为 |
|---|---|---|---|
| Run options 的 Swarm 开关 | 任务启动菜单 | `Swarm` | 关闭时整条链路不可达（不是隐藏按钮，是接口拒绝） |
| 计划批准卡 | 消息流内 | 批准计划含 agent 数 | 展示：范围摘要、计划树（用 §三 的图）、agent 数、轮数、预算上界；一个「开始」 |
| Agents 面板 | 任务侧栏 | `Agents` | 按 plan 树分组、按轮次过滤、成员状态、失败标记、steer 输入框 |
| 消息内联 `swarm` 围栏 | markdown 渲染 | `Swarm structure` 卡片 | 解析失败**退回代码块**（上游这条路径的容错就是退回原文） |
| Results | 结果区 | 一份报告 | 汇总 + 每个成员步骤可展开（复用 `trace-timeline.tsx:233` 的卡片） |
| 互评账本（锦标赛） | 集群分区里的第二个子视图 | 比较账本 | 按胜场排序的提案列表 + 逐条比较（胜者在前、理由原文）+ 「未经实验验证」标记；**不出现任何评分** |

i18n 键（照上游命名，前缀 `swarm.`）：`swarm.toggle` / `swarm.scope.title` / `swarm.plan.title` /
`swarm.plan.agents` / `swarm.plan.rounds` / `swarm.plan.budget` / `swarm.plan.approve` / `swarm.agents.title` /
`swarm.agents.steer` / `swarm.agents.empty` / `swarm.round.label` / `swarm.results.summary` /
`swarm.results.failed` / `swarm.rank.notValidated`。
`data-testid` 沿用上游：`swarm-plan-graph`、`swarm-plan-graph-expand`、`swarm-flow`、`swarm-flow-details`，
本批新增 `swarm-plan-approve`、`swarm-agents-panel`、`swarm-steer-input`。

### 挂载（2026-11-26 落地，S6 的后半截）

上表这些面在 S6 那批里只有组件、没有接线：`POST /swarm/plan` 没有客户端，批准卡/Agents/Results
不可达。本轮把它接起来，形状如下。

| 环节 | 挂在哪 | 数据源 |
|---|---|---|
| 计划 → 开跑 | 消息里的 `swarm` 围栏卡底部一个「按此计划开跑」 | 围栏正文 + 任务标题（`planFenceOf`） |
| 建计划 / 批准 / Agents / Results | 右栏第五块分区 `SwarmDock`（`LayoutPanelKey = "swarm"`） | `GET /api/conversations/[id]/swarm` |
| 成员会话 | 点成员行直接开会话（S2.1：成员就是会话） | `members[].conversationId` |
| 报告 | 结果区顶部 `SwarmReportBlock`（终态才取） | `GET .../swarm/[swarmId]/report`；409 = 还在写，给重试 |

### 位置改判：第五块分区，不是独立列（2026-11-27）

上一版把 swarm 做成 dock 之外的一条独立列，理由是「四分区默认全开、swarm 是开跑后才存在的支线」。
去上游实拍之后这条被推翻 —— 前面那个理由只支持「默认关闭」，不支持「另开一列」：

- 上游 Biomni Lab 的右栏（`/projects/<pid>/tasks/<sid>`）是**四块纵向堆叠、各自可折叠可关闭**的面板：
  待办 · 结果 · 计算 · 笔记，每块头部即工具栏；显隐统一由顶栏「布局」弹出的**「布局配置」四个复选**控制。
  首页没有右栏。过程信息不占面板，走回答里的 `Show traces` 折叠行（行头是工具名 + 耗时）。
- 独立列的代价：`swarmOpen` 与 `panels` 是两套真相，右栏会出现**两条并排的窄列**（dock + swarm），
  在大屏上各 320px、在窄屏上直接被裁掉；而这件事本来就该用一个开关表达。

所以现在：`LayoutPanelKey` 加 `"swarm"`，`LAYOUT_PANELS` 末尾加一行，`DEFAULT_PANEL_VISIBILITY.swarm = false`。
「布局配置」因此自动多一个复选（菜单是 `LAYOUT_PANELS.map` 渲染的，不需要第二处硬编码），
`DockPanel` 为它开一条独立分支 —— 外壳（拖高、折叠、关闭、`SectionBar` 标题）与其它四块逐字一致，
正文整块由 `SwarmDock` 注入（四套数据源 files/jobs/todo/状态对它都不成立，不硬塞空入参）。
开跑入口不再 `setSwarmOpen(true)`，只做一件事：`setPanelVisible("swarm", true)`；刷新后自动展开
仍保留（`shouldPollSwarm` 命中才开），否则那份已付费的结果在界面上会消失。

默认关闭这一条**没有变**，所以老任务与回放的像素仍与之前一致：`swarm: false` 时
`openPanels` 里没有它，堆叠与宽度与今天完全相同。`isDefaultVisibility` 也从「全是 true」改成
「逐键对默认值」，否则「集群默认关」会让「恢复默认」永远置灰。

`variant="column"`（自带标题栏与关闭按钮的独立列形态）保留在 `SwarmDock` 里，只作为万一要在
别的容器（比如未来的分享页）单独挂载时的出口；生产路径一律 `variant="panel"`。

### 互评（锦标赛）进面板：第二个子视图（2026-11-27）

锦标赛的接口和纯函数从 S5 起就在（`GET/POST .../swarm/[swarmId]/tournament`、`tournament.ts`
33 条路径），但**没有任何调用方** —— 也就是说 `SwarmIdea` / `SwarmComparison` 永远是空表，
这条链在界面上是死的。这一批把它接上：

- **位置**：集群分区里加「过程 / 互评」两个页签（`data-swarm-view`），待批准那一屏不出页签。
  不并排、不再开第五块分区：两面读的是同一条 swarm，320px 的栏并排只剩两列 150px。
- **必须能发起**：`POST` 是唯一写账本的入口，所以「用成员答案互评（N 次批评 + M 次裁决）」
  这个按钮就是唯一的写路径。批评与裁决都是真实模型花费，因此：**只在用户点击时发**、
  成本写在按钮上、`readOnly` 不渲染、集群没跑完（`runnable={mode === "results"}`）不给入口。
- **提案来源只有一处**：`members[].resultText`。这正是「把成员交出的答案两两比较」的字面意思，
  不从散文里另猜提案；少于两份就说「没有可比较的对象」，不造一个空账本。
- **重跑不重复建提案**：服务端只对**比较**幂等（`(swarmRunId,aId,bId)`），提案是照单再建一行。
  所以界面按**正文完全相同**去重后再发（`freshProposals`），第二次点「再比一遍」只对账本里
  已有的提案做批评与比较。
- **口径照旧**：只显示胜/平/负与场次，`eloAvailable` 决定说「账本可复核」还是「只按胜场排，
  不叫评分」；`swarm.rank.notValidated` 固定出现在名次旁边。界面里没有 `elo` 这个词（有测试钉住）。
- 面板里 `#n` 是提案的稳定编号（创建顺序），名次会随比较变化、编号不会，两个列表靠它互相引用。

新增 i18n：`layout.swarm`（布局配置里的名字）、`panel.swarm`（面板标题）、
`panel.emptySwarm` / `panel.emptySwarmHint`（类型完整性要求的空态文案）、
`swarm.dock.statusHint`（分区模式那条状态条的左文）。`layout.reset` 的措辞同步改成
「四个分区全开、集群关闭」——「恢复默认」现在不再是「五个全开」。

实拍证据（本机，未入库）：`E:/tmp/bio-shot/out/` 六张 —— 任务页四面板堆叠、布局配置四开关、
`Show traces` 步骤行、`/pipelines` 的流水线拓扑画布（点阵底 + 白色节点 + 箭头连线 + 左下缩放 +
右下小地图，集群的 rounds × members 直接套这套视觉语言）。

**错误码不直出**：`swarmErrorKey(code)` 是唯一的码→句映射（`client.ts`），dock、批准卡、Agents 面板、
结果区四处都走它，码本身留在 `data-swarm-*-error` 上供测试与线上排查。此前批准卡与 Agents 面板把
`invalid_state` / `http_409` 用等宽字体印在按钮下面——读起来像崩溃日志，而且「别人已经批过了」和
「网络断了」长得一模一样。停止原因（`budget_exhausted` / `agent_ceiling`）也在这张表里，因为它们
同样会以 `errorCode` 的形式出现在报告区，不能落到「操作失败，请重试」。
失败后批准卡与 Agents 面板各回调一次 `onRejected`，侧栏据此**重读真实状态**：批准/插话可能已在
服务端生效、只是响应丢了，把用户留在旧卡片上只会让他再点一次那个必然 409 的按钮。

**新增读端点** `GET /api/conversations/[id]/swarm`：按会话列（最多 8 条，创建倒序），回
`{ enabled, caps, latestRun, swarms[] }`。按会话而不是按 run，是因为 UI 侧只有 `conversationId`
（`TaskShell` 从不持有 run id）；`latestRun` 顺手带回「该线程最近一次已结束的 run」，客户端建计划
时直接用它。`caps` 由服务端给：批准卡不能自己编一个部署上限。开关关闭时**不返回 `planning` /
`awaiting_approval`**，与 `GET [swarmId]` 的读口径一致。

**诚实边界（必须写下来）**：仓库里没有后台 worker —— pump 只有路由、没有调用方。为了让
「批准 → 真跑 → 出结果」在浏览器里走通，`SwarmDock` 在批准后与轮询（3 s）时各踢一次 pump。
代价是**关掉页面就不再推进**；真正的解耦要等产线加一个 worker 或 cron，届时把这两行删掉即可，
判定函数（`shouldPollSwarm`）不用改。

**报告为什么要单独取一次**：`pump` 只在收轮时把报告写进 `consumedJson`，`SwarmRun` 上只有一个
`summaryFileId` 指针。结果区不取它就只剩成员列表 —— 用户拿不到那份「结论」，也不知道哪些支线失败。
`reportText` 为空按「还没写完」处理（服务端 409 `report_pending`），不渲染空白结果区冒充成功；
失败态同时显示 `swarm.errorCode`，把「没写完」和「跑挂了」分开。

**`done` 的判据是正文落库，不是附件发布成功**（2026-11-27 修）。原规则「只有发布成功才置 `done`」
留下一个没有出口的状态：`/pump` 只推进 `running`，所以停在 `synthesizing` 的 run 谁也叫不动它，
而 `/report` 其实已经能返回写完的正文 —— 一次对象存储抖动（或 `saveReport` 抛错）就把一条跑完的
run 变成永远转圈的界面。现在：正文写进 `consumedJson` 即为 `done`（`summaryFileId` 为 `null`
只表示没有附件，`errorCode` 保留原本的 `budget_exhausted` / `agent_ceiling`）；正文本身写不进去
才是真失败，直接置 `error` + `report_failed`，让界面停下来说清楚，而不是假装还在写。

## 八、批次与验收

| 批次 | 内容 | 验收判据 | 状态 |
|---|---|---|---|
| **S0** | 计划语言（schema / 四规则 / 计数 / 写侧严格校验 / 容量与波次）+ 调度判定纯函数（`nextSchedulingStep`） | `tests/swarm-plan.test.ts` **16/16**、`tests/swarm-schedule.test.ts` **12/12**；两文件合跑 **28/28**；全项目 `tsc --noEmit` 零错；已登记 `.github/workflows/agent-guards.yml`（nightly）+ `scripts/check-reviewed-ci-coverage.mjs`（`packages: S0-swarm`） | **已落地** |
| S1 | `SwarmRun`/`SwarmMember`/`SwarmRound` + 迁移 + plan 落库 + 批准闸 | 未批准不建成员；`planRevision` 不符 409；agent 数超配置上限 409；GET 只回自己的 | **已落地**：表与迁移（`prisma/sql/20261125_swarm_runtime_create.sql`，`db push` 实测 no-op）+ 批准闸三接口（`swarm/plan`、`swarm/[swarmId]`、`.../approve`）+ `tests/swarm-schema.test.ts` **4/4**、`tests/swarm-run.test.ts` **10/10** |
| S2 | 扇出实例化 + 并发池 + runner 接入 | 同一时刻 running ≤ `concurrency`；两个 worker 抢同一成员只成功一个（CAS）；单成员失败不终止本轮；失败率 >50% 判节点 error | **已落地**：`pump.ts` + `prisma-store.ts` + `runner.ts`（claim 单语句带子查询计数、租约 `leaseUntil` + `leaseToken` 双匹配、`/pump` 路由 503 fail-closed）+ `tests/swarm-pump.test.ts` **11/11** |
| S3 | 轮次 + 选择函数 + `repeat_if` | 5 轮上限；best 经 `prior_best` 通道传进下一轮（**不走 `builds_on`**）；预算耗尽/agent 名额用尽都**先收轮记账再停**，`errorCode` 分别标 `budget_exhausted` / `agent_ceiling`，报告标「覆盖 N/M」 | **已落地**：`select.ts`（`readMemberScore` / `selectRoundBest` / `parseRepeatCondition` / `decideRepeat`，`score.value` 只认真实有限数、`higher_is_better` 按显式白名单判 false）+ 成员输出契约加 `score` + 收轮四步（选优→记账→过闸→推进/收尾）+ 上一轮胜者经 `prior_best` 进下一轮；`tests/swarm-select.test.ts` **27/27**、pump 扩到 **18/18**（跨轮、预算、agent 名额、散文条件、无指标、`value:null` 不造 0、CAS 推轮）。计划接口回 `repeatIfEvaluable`，批准前就能看出这份计划会不会真的跑多轮。**未做**：报告正文（S4） |
| S4 | 黑板 + 跨支连接 + 汇总 | 同 `key` 跨节点可查；synthesis 输入含 entities；报告列出失败成员 | **已落地**：`blackboard.ts`（entities/findings 入板、`linkEntities` 按规范化 key 跨节点聚合、`digestForPrompt` 按跨支覆盖度发给下一个成员）+ `report.ts`（`buildSwarmReport` 纯函数：目标/覆盖 N/M｜逐轮指标与胜者/跨支连接/失败成员逐条/缺口）+ `report-save.ts` + `GET .../report` 路由；`pump.ts` 在收轮的同一次请求里生成报告、写 `summaryFileId`，**正文落库即 `done`**（发布成文件只是附件，失败不改状态；见 §挂载）；`tests/swarm-report.test.ts` **14/14**。本波不再引入第二套 synthesis 实现（见 PR #724 的裁决） |
| S5 | 锦标赛：提案/批评/修订/比较/排名 | 33 条路径可复现（25+8）；比较账本计数 ≥ 声明值；无账本不得显示 Elo；`not_experimentally_validated` 必在 | **已落地**：`tournament.ts`（配对/严格解析/计分/准入）+ `tournament-run.ts`（pass 编排，先落库再统计）+ `tournament-store.ts` + 路由 + `tests/swarm-tournament.test.ts` **33/33**。**UI 于 2026-11-27 接上**（集群面板的「互评」子视图），此前 `POST` 无调用方、账本只能为空 |
| S6 | UI：开关/批准卡/面板/结果 + i18n | 关闭时接口 403；批准前零成员；14 个键齐全；解析失败退回代码块 | **已落地**：#734 挂载（批准卡 / Agents / Results / 报告）+ #744 收进右栏第五块分区；`tests/swarm-ui-contract.test.ts` **36/36**（含五分区与互评子视图） |

依赖：S1 → S2 → S3；S4 依赖 S2；S5 依赖 S3+S4；S6 可在 S1 之后并行做静态面，但验收要等 S3。

## 九、明确不做

- **不做「1000 agent」的容量承诺**。默认 60，配置可调；对外只说配置值，不说上限值。
- **不做计划中途改写**。steering 只影响下一轮（§四）。上游有没有这个能力我不知道，不假装有。
- **不复刻 Elo 算法**。不宣称与上游数字可比；只承诺「有账本、有声明」。
- **成员不调工具**（S2 的成员是纯文本单轮，复用现有 runner）。要能跑训练/产图，成员得是完整 A1 run，
  那是独立一批（对应深挖 §六 G7），不要混进这条链里发布，否则「已对齐」是假的。
- **账本保持 owner-only**：成员成本仍记主任务名下，不给成员单独计费路径。
- **不做「自动选 Swarm」**：必须用户显式开。上游也是显式（Run options）。
- **不放开 `chat-access`、不做跨 run 全局调度**。

## 十、复算方式

```bash
# 仓库根目录（任一份 checkout 均可）

# S0：计划语言 + 调度判定，合跑 28/28
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/swarm-plan.test.ts tests/swarm-schedule.test.ts

# S1：三张表与建表 SQL 逐列对齐（S0+S1 合跑 32/32）
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/swarm-plan.test.ts tests/swarm-schedule.test.ts tests/swarm-schema.test.ts

# S1b：批准闸（S0+S1+S1b 合跑 42/42）
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/swarm-plan.test.ts tests/swarm-schedule.test.ts tests/swarm-schema.test.ts tests/swarm-run.test.ts

# S2：扇出 + 认领 + 收轮（S0–S2 合跑 52/52；pump 跑真实 SQLite，并发认领与上限是真的在争）
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/swarm-plan.test.ts tests/swarm-schedule.test.ts tests/swarm-schema.test.ts \
  tests/swarm-run.test.ts tests/swarm-pump.test.ts

# S3：选优 + repeat_if + 跨轮（S0–S3 合跑 79/79；下面这条就是 CI 的两步）
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/swarm-select.test.ts
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/swarm-plan.test.ts tests/swarm-schedule.test.ts tests/swarm-schema.test.ts \
  tests/swarm-run.test.ts tests/swarm-select.test.ts tests/swarm-pump.test.ts

# 建表 SQL 与 db push 是否等价（换掉三表再 push，必须报 already in sync）
cp dev.db /tmp/parity.db && sqlite3 /tmp/parity.db \
  'DROP TABLE "SwarmMember"; DROP TABLE "SwarmRound"; DROP TABLE "SwarmRun";'
sqlite3 /tmp/parity.db < prisma/sql/20261125_swarm_runtime_create.sql
DATABASE_URL='file:/tmp/parity.db' npx prisma db push --skip-generate   # already in sync

# 与 CI 同口径的全项目类型检查（先 npx prisma generate，否则 prisma client 陈旧会误报）
npx prisma generate && npx tsc --noEmit                                       # 0 error

# 两条门禁
node scripts/check-public-brand.mjs                                           # ok
node scripts/check-reviewed-ci-coverage.mjs --strict                          # 41 covered; pending=0

# 现状三条硬限制（swarm 不动它们，理由见 §二）
grep -n "MAX_SUBAGENTS_PER_RUN\|SUBAGENT_DEPTH" src/lib/agent/subagent.ts
grep -c "subagent" src/lib/agent/engine.ts                                   # 0

# 生产执行器已开（深挖 §五）
ssh -i ~/.ssh/biogenius-tencent.pem ubuntu@1.117.65.211 \
  "sudo grep SUBAGENT /opt/biomni/biomni.env"                                # BIOMNI_SUBAGENT_RUNNER=default
```
