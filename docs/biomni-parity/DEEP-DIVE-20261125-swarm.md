# Biomni Swarm 深挖：产品形态、chunk 级代码证据、计划语言与三种编排原型（2026-11-25）

只读盘点，未改产品代码。事实层逐条标来源，四类分标：

- **P** = 产品/官方口径（`https://phylo.bio/blog/biomni-agent-swarm`，Sanity `_createdAt=2026-11-24T04:43:13Z`，beta，Pro/Team）
- **C** = 前端代码契约（chunk 级：11-03 反编译 `docs/biomni-rebuild/evidence/swarm-plan-graph-20261103/`；11-25 抓取 `E:/work/ref-deep-20261125`，95 首屏 + 74 懒加载 chunk，全文 `evidence-20261125/blog-swarm.txt`）
- **R** = 三个官方 run 的公开回放（`biomni.phylo.bio/replay/share_*`）
- **I** = 我方推断（无直接证据，标出来是为了不被当成事实引用）

**一句话：这是 11-24 的增量，不是化学那条的附带；我方 `src/` 里 `swarm` 只有几处无关命中，编排侧零实现。**

---

## 一、产品形态（P）

> "You work with a single lead agent that divides the work among a team of thousands of agents. They pursue
> different routes in parallel, share what they find, and check each other's work, while you steer everything
> from one conversation."

拆开是四个动词，缺一不可：**分派（divide）、并行（in parallel）、共享与互评（share / check）、可干预（steer）**。
我方的子智能体只有第一个。

用户可见流程（逐字）：

1. 开新任务 → **`Run options`** → 打开 **`Swarm`**
2. 回答几个关于**范围**的问题
3. **批准计划**，计划里包含「跑多少个 agent」
4. 在 **`Agents`** 面板看进展，随时给 swarm 发消息调整方向
5. 在 **`Results`** 拿**一份**报告，每个 agent 的步骤都能展开核对

规模口径（P）："Biomni sizes each swarm to the task, **up to 1000 agents, with 10 running at a time**."
即 1000 是**每任务上限**、10 是**同时运行数**，两者都不是用户填的值——"sizes each swarm to the task" 说明 agent 数是**推导**出来的。

适用边界（P）：轮次递进（每轮基于上一轮）、大规模并行覆盖、开放式多假设互搏；日常分析单 agent 更快。

三个 demo（都是他们自己跑的）：

| demo | 规模 | 结果 |
|---|---|---|
| CYP 抑制模型（OpenADMET 公开数据） | 5 轮 × 10 个并行实验 = 50 次 | macro-RMSE 0.784 → 0.7037（−10.2%）；最终 blend 6 个模型，单模型最好 KPGT 0.730 |
| 100 个罕见病图谱 | 500 agents（器官系统/疾病/9 个侧面三层） | 每病一篇文章 + 器官系统章节 + 可探索知识图谱，共 4,539 triples；1,794 个开放试验；一半疾病无获批特异疗法 |
| 转移灶假设锦标赛 | 5 提假设 + 4 审稿 + 1 lead | 75 分钟，25+8 个假设，180 场对比排序，102 页 336 篇引用 |

---

## 二、代码面（C，chunk 级）

### 2.1 会话参数

`app/(app)/new/page` 的 `create_session` 入参里直接带布尔 `agentSwarm`（`agentSwarm=!1` 默认关）：

```js
let { message, files, …, autoMode, taskName, agentRuntime, agentSwarm = !1 } = e;
```

`projects/[projectId]/page` 与 `projects/[projectId]/tasks/[taskId]/page` 同样透传 `agentSwarm`。

### 2.2 运行选项（`chunks/7008`）

| testid | 语义 |
|---|---|
| `run-options-swarm` | 整行可点：开/关 Swarm |
| `swarm-mode-beta` | 行内 `Beta` 徽标 |
| `swarm-mode-lock` | 锁图标 = 套餐不含 |
| `run-options-swarm-row-new-indicator` | 新功能小圆点 |
| `run-options-try-swarm` | 「Try Swarm」升级引导（`entryPoint:"swarm_mode"`） |

行为细节：`disabled = n.disabled || n.swarmTask || (!canUse && locked)`——**已有 swarm 任务时开关禁用**（`swarmModeActiveTooltip`），不能中途换模式；点锁定行弹升级面板而不是静默失败。

### 2.3 三个读接口（`chunks_lazy/7597`、`9052`、`files/new/projects` 页共用同一段）

```js
const map = { tree:"child-tree", channel:"task-channel",
              workspace:"swarm-workspace", "workspace/url":"swarm-workspace/url" };
url = `${API}/v2/agent/${sessionId}/${map[kind]}`
// replay（分享出来的会话）走另一条：
url = `${API}/v2/public/replays/${token}/swarm/${kind}`
```

调用点：`fetch tree`（失败文案 `Failed to fetch the task tree of session …`）、`fetch workspace`（带 `?path=`，失败文案 `Failed to fetch the swarm workspace of …`）。也就是 **Swarm 的执行树 / 任务频道 / 工作区浏览器是三个独立只读端点**，不是塞在 session 详情里。

### 2.4 执行图（`chunks_lazy/6741`）

testid：`swarm-flow`、`swarm-flow-stage`、`swarm-flow-legend`、`swarm-flow-details`、`swarm-flow-open-task`、`swarm-flow-search`、`swarm-flow-status-filter`、`swarm-current-task`。
i18n 键：`swarmLegendUses/Branch`、`swarmDetailRole/Stage/Count/Feeds/Output/Note`、`swarmKind`。
导出：整图 `toPng` 2400×1600（失败 `taskGraphExportFailed`）；点节点可跳对应子任务（`swarm-flow-open-task`）。

### 2.5 计划卡（`chunks_lazy/8395`）

```js
// 从消息 source 解析出 plan，再渲染成图卡
p({source}) { const plan = parsePlan(source); return plan ? <PlanGraph plan={plan}/> : null }
```

`data-testid="swarm-plan-graph"`，头部三段：标题 `swarmPlanTitle`、任务数 `swarmPlanTaskCount{count}`、可选重复条件 `swarmPlanRepeat{condition: plan.repeat_if}`，`Expand` 展开（`swarm-plan-graph-expand`）。

→ 「批准 plan」不是聊天里一句话，而是**结构化 plan 消息 + 可展开图卡**，`repeat_if` 是它的循环语义字段（对应「每轮在前一轮最好模型上继续」）。

### 2.6 工作区（`chunks/3852`）

testid：`swarm-workspace-view`、`swarm-workspace-help`、`swarm-workspace-file-tab`；文案键 `swarmWorkspaceRoot/Help/Refresh/Preview/Download/Empty/NoMatches`，失败 `swarmWorkspaceDownloadFailed`；回放页同名（`swarmFile`）。

---

## 三、计划语言：`swarm_plan`（C，唯一可抄的硬合同）

上游整个 swarm 计划就是任务载荷上的一个 JSON 字符串 `swarm_plan`，前端用 zod `.strict()` 解析。
**关键结论：上游没有任何 plan 写接口**（81 条 `/v2` 路径，`sessions/create` 的 body 里也没有 `plan`），
所以计划只能由**服务端 agent 循环**写入。这决定了：想对齐 Swarm，必须自己实现写入方，抄不到。

Schema（字段名、类型、默认值逐字取自 chunk `11409`）：

| 字段 | 类型 | 默认 | 编排语义 |
|---|---|---|---|
| `tasks[]` | 数组，≥1 | — | 计划节点表 |
| `tasks[].name` | 非空字符串 | — | **同时是图节点 id**（所以必须唯一） |
| `tasks[].kind` | `task` / `step` / `decision` | `task` | `task`=调度单元（吃 agent）；`step`=流程步骤；`decision`=分支点 |
| `tasks[].under` | string? | null | 父节点 → 决定 `starts` 边起点，**这是层级**（器官系统→疾病→方面） |
| `tasks[].count` | int 1..1000 | 1 | 扇出倍数，**这是并行度** |
| `tasks[].builds_on[]` | string 或 `{name,label?}` | `[]` | 数据依赖 → `uses` 边（"在上一轮最佳模型上继续"就是这条） |
| `tasks[].next[]` | string 或 `{name,when?}` | `[]` | 决策分支 → `branch` 边，`when` 是条件文本 |
| `tasks[].role/note/output/stage` | string? | null | 只进详情侧栏，不参与拓扑 |
| `repeat_if` | string? | null | 渲染成 `repeats if {condition}`，**这是轮次** |

计数规则（C）：`effectiveCounts` 沿 `under` 链**逐级相乘**——`count:9` 的 step 挂在 `count:10` 的 task 下，实际是 90 次；
表头那个 `# tasks` 只累加 `kind==="task"` 的**有效**值。带 visited 集合防环。

> **这就是为什么这套语言值得照抄**：`under` / `count` / `builds_on` / `next` / `repeat_if` 五个字段，正好覆盖
> 层级、并行、依赖、分支、循环。上游没有另造一套调度 API，编排语义全在这五个字段里。

四条连边规则（C，读侧容错）：task 恒挂父节点（无 parent 挂 `__plan_root__`）；step/decision 仅在无上游时挂根；
每条 `builds_on` 一条 `uses`；每条 `next` 一条 `branch`。自引用与不存在的名字**静默丢弃**。

---

## 四、三种编排原型（R，从回放数字反推）

### A. 扇出—汇总：100 种罕见病知识图谱

| 事实 | 值 |
|---|---|
| 结构 | 三层：器官系统 agent → 疾病 agent → 每病 9 个方面 agent（遗传、诊断、已批疗法、在研试验…） |
| 覆盖 | 10 个器官系统 × 每系统 10 病 = 100 病，全部 Orphanet 且患病率 < 1/2000 |
| 参与 agent | **500** |
| 产出 | 每病一篇文章 + 每系统一章（含对比表）+ 每病一张可交互图 = **4,539 条三元组** |
| 跨支连接 | 因为 agent 边跑边共享发现，"Eleven genes link diseases across organ systems"，例：`COL1A1` 把成骨不全（骨骼章）连到血管型 Ehlers-Danlos（心血管章） |
| 派生缺口 | 统计出 1,794 个在研试验；一半疾病无已批特异疗法；14 个病无任何在研试验 → 每个缺口"a place to send agents for a deeper search" |

**编排要求**：① 三层 `under` 树；② 共享**具名实体**（基因符号）而不只是文本摘要，否则跨支连接不可能出现；
③ 汇总阶段要做**去重与合并**（4,539 条三元组不是 100 份小图拼起来）；④ 汇总能产出**新任务**（缺口→下一轮）。

> **I（推断，勿引用为事实）**：500 与「10 系统 + 100 病 + 100×9 方面 = 1,010」对不上，说明 `count` 是
> **按预算裁量**的，不是机械相乘。官方那句 "sizes each swarm to the task" 与 `MAX_NODE_COUNT=1000` 一起看，
> 更像是：计划声明满扇出，实际按预算/上限裁剪。我方若照字面全展开，1000 上限会先把图谱类任务挡死。

### B. 轮次—择优：CYP 抑制模型

| 事实 | 值 |
|---|---|
| 数据 | OpenADMET CYP challenge，4 个酶（CYP1A2/2C9/2D6/3A4），**981** 个验证化合物 |
| 起点 | LightGBM + RDKit 描述子，macro-RMSE **0.784** |
| 循环 | **5 轮 × 每轮 10 个并行方案 = 50 次实验** |
| 每轮动作 | 先读文献找思路，然后 10 个 agent 各自在**上一轮最好的模型**上试一个新想法（新架构 / 新融合方式） |
| 结果 | 0.784 → **0.7037**（−10.2%）；最终融合 50 次里的 6 个模型；最佳单模 KPGT 0.730；ChemBERTa 单模只 0.852 但进了融合仍有增益 |
| 选型口径 | **同一个冻结验证集**；官方测试集未评估 |
| 反直觉结论 | 第一轮之后的全部增益都来自**融合不同模型**，不是找到更好的单模；public data mixing、伪标签、多数大预训练模型都输给简单方法 |

**编排要求**：① 轮次边界由**指标**决定而非 agent 自己说"我好了"（`repeat_if` 是条件文本，选择函数是外部 metric）；
② 每轮并行 10 个**变体**，必须有统一评估入口（同一验证集、同一指标）；③ 下一轮的种子是**当前 best**，
用 `builds_on` 指向 best 节点；④ 单轮失败不能终止整轮（50 次里显然不是每次都赢）。

### C. 锦标赛：转移灶免疫治疗反应假设

| 事实 | 值 |
|---|---|
| 角色 | **5 提案者**（分别负责器官环境 / 肿瘤遗传 / 免疫遗传 / 治疗史 / 测量方式）+ **4 评审者** + **1 lead** |
| 时长 | 约 75 分钟 |
| 迭代 | 首轮 25 个假设 + 两轮修订 **+8** = **33** 个假设 |
| 排名 | **180 次两两比较** → Elo |
| 产出 | 102 页报告，336 篇参考文献 |
| 榜首 | 亚克隆性抗原提呈缺失只有在系统性 T 细胞压力下才逃逸（解释同一基因改变在应答与不应答患者中都出现） |
| 效力声明 | "Elo scores reflect the lead agent's judgments of arguments; these hypotheses have not been experimentally validated." |

**编排要求**：① 提案者视角**互斥**（5 条不同思路，不是 5 份同质复述）；② 批评要**回流**给原作者修订（否则只是打分）；
③ 两两比较要**记账**（180 次是可比数，不是全组合 528 次）；④ 排名结论必须带**效力声明**——这是上游主动做的降级，不是免责套话。

> **I**：33 个假设理论全组合 528 场，实际 180 场，说明比较是**抽样**的（很可能是 Elo 的增量配对 + 只比相邻名次）。
> 抄的时候不要宣称"全比较"，也不要自己发明采样规则还声称与上游一致。

---

## 五、我方现状（代码级，非估计）

| 维度 | 上游 | 我方 | 位置 |
|---|---|---|---|
| 会话参数 | `agentSwarm` 布尔 + `swarmTask` 派生 | 无（`src/` 里 `swarm` 只剩蜂群图与抓取的技能正文） | — |
| 计划数据 | `swarm_plan` 五种原语齐全 | **本批已补**计划语言模块（无持久化） | `src/lib/agent/swarm/plan.ts` |
| 扇出上限 | 1000 agents / 任务 | 每父运行 **8** 个子任务 | `src/lib/agent/subagent.ts:24` |
| 层级 | 至少 3 层（系统→疾病→方面） | **深度固定 1**，子任务不能再派生 | `subagent.ts:30` |
| 并发 | 同时 10 | 无并发池；接口一次触发一个（判定层已有上限裁剪） | `src/app/api/subagents/[id]/route.ts`、`swarm/schedule.ts` |
| 子任务能力 | 能读文献、跑实验、产图 | **单轮、无工具、无文件、无再委派** | `subagent-runner-default.ts:138` |
| 轮次 | 5 轮 / 2 轮修订 | 无轮次概念 | — |
| 共享发现 | 跨支共享实体 + 任务频道 + 工作区文件 | 无共享存储；结果只在各自 `resultText` | `prisma/schema.prisma:1351` |
| 互评 | 4 评审 + 两两比较 + Elo | 有 `reviewer` 角色，但只是一次单轮意见 | `subagent.ts:21` |
| 入口 | Run options → Swarm → 批准计划 | 聊天/引擎**零引用**；前端**零**创建调用 | `src/lib/agent/engine.ts`（grep 0） |
| 开关 | 真实 gate | `subAgents` 布尔**只写不读**（只落 `personalization`） | `settings-panels.tsx:598`、`settings/personalization.ts:29` |
| 执行器 | 内建 | **生产已开**（`BIOMNI_SUBAGENT_RUNNER=default`），但没人调用 | `/opt/biomni/biomni.env` |
| 树查询 | `child-tree` / `task-channel` / `swarm-workspace` 三端点 | 有 `GET /api/agent-runs/[id]/subagents`，返回扁平列表、无 plan | 同名路由 `:48` |
| 执行视图 | 力导向图 + 搜索 + 状态过滤 + PNG 导出 + 跳子任务 | 时间线里可展开子任务卡片 | `trace-timeline.tsx:233` |
| 工作区 | 文件树 + 预览 + 下载 | 无 | — |

---

## 六、差距清单（G1–G12，按依赖排序）

| # | 缺口 | 上游依据 | 我方现状 |
|---|---|---|---|
| G1 | 计划语言（schema + 计数 + 连边） | §三 | **本批已补** `src/lib/agent/swarm/plan.ts`（16/16） |
| G2 | lead 分解器：目标 → 计划 | §一 第 2–3 步 | 无 |
| G3 | 计划批准面（含 agent 数） | §一 第 3 步 | 无（与 11-22「不再中途确认」冲突，见 §七） |
| G4 | 扇出实例化：`count` → N 个成员 | §三 `count` | 判定层**已补**（`schedule.ts`）；持久化仍 8 封顶、无扇出 |
| G5 | 并发池（10） | §一 规模口径 | 判定层**已补**（在飞优先/上限裁剪）；无真实池 |
| G6 | 层级（`under` 多层） | 案例 A | depth=1 硬限制 |
| G7 | 成员能力：工具/文件/产图 | 案例 A、B | 单轮纯文本 |
| G8 | 共享黑板（具名实体）+ 任务频道 | 案例 A 跨支连接、§二 2.3 | 无 |
| G9 | 轮次与选择函数 | 案例 B、`repeat_if` | 无 |
| G10 | 提案—批评—修订回流 | 案例 C | 无 |
| G11 | 两两比较 + 排名 + 效力声明 | 案例 C | 无 |
| G12 | Agents 面板 + steering + Results 汇总 + 工作区 | §一 第 4–5 步、§二 2.4/2.6 | 只有只读轨迹 |

---

## 七、必须修正的一条裁决（2026-11-22）

2026-11-22 的「用户给目标，A1 自主规划执行，不再中途停下确认」对**单 agent** 成立；上游 **Swarm 是例外**：
它要求先答范围、再批准 plan（含 agent 数）。所以正确表述是两态：

- 单 agent：目标 → 直接执行（我方现状正确）。
- Swarm：范围问答 → plan 批准（人数/轮数）→ 并行执行 → 汇总。

这不是要把计划层加回聊天主路径，而是**只在 `agentSwarm=true` 时**启用一个小范围的 plan 面。
批准的是**成本承诺**（多少 agent / 多少轮 / 多少钱），不是方案合理性——这条口径写进施工合同
`docs/biomni-parity/ALIGN-SWARM-20261125.md` §三。

---

## 八、要复刻的最小闭环（若要做）

1. `create_session` 增 `agentSwarm`；`Session`/`AgentRun` 存 `swarmTaskId`。
2. 三个只读端点对应：`/api/agent-runs/[id]/child-tree`、`/task-channel`、`/swarm-workspace?path=`（回放同形）。
3. 前端：`RunOptions` 一行开关（含 locked/beta/active 三态）、plan 图卡（`repeat_if`）、执行图（含 PNG 导出与跳子任务）。
4. 编排：lead 生成 plan → 用户批准 → 并发派发（上限 10 在跑）→ 回传共享发现有两条路：任务频道 + 工作区文件。

第 4 步是真正贵的地方：它不是 UI，是**并发 run 的调度与共享状态**。在没有 GPU 预算与多 run 账本之前，
只做 1–3 会得到一个「能开开关、看不到东西」的空壳——这与我们踩过的「计划卡但不执行」同型，**不建议先做 UI**。

批次切分（S0–S6）、数据模型、接口契约与验收判据见 `docs/biomni-parity/ALIGN-SWARM-20261125.md`。

---

## 九、上游没写、我方必须自己定的（不许假装对齐）

- **谁写 `swarm_plan`、何时写**：静态分析到此为止。
- **轮次边界**：是 lead 判断、指标阈值、还是预算耗尽？案例 B 看起来是指标，但那是任务性质决定的，不是机制。
- **10 并发是每 run 还是全局**：官方只说 "10 running at a time"，没说是谁的上限。
- **steering 语义**：用户中途发消息，是改计划、改当前成员 prompt、还是下一轮生效？
- **`repeat_if` 的执行者**：条件文本由谁求值（lead 读、还是调度器正则）？
- **失败语义**：500 个 agent 里 30 个失败，是重试、跳过还是整轮重跑？
- **预算**：1000 agent 的成本上界如何事前告知（这直接关系到我方 billing）。

---

## 十、复算方式

```bash
# 计划语言的字段与四条连边规则（11-03 反编译）
node -e "const p=require('fs').readFileSync('docs/biomni-rebuild/evidence/swarm-plan-graph-20261103/src/swarm-plan-model.ts','utf8');console.log(p.split('\n').length)"

# 会话参数与三个只读端点（11-25 抓取）
grep -rl "agentSwarm" "E:/work/ref-deep-20261125" | head
grep -rn "child-tree\|task-channel\|swarm-workspace" "E:/work/ref-deep-20261125" | head

# 我方扇出/深度/单轮三条硬限制
grep -n "MAX_SUBAGENTS_PER_RUN\|SUBAGENT_DEPTH" src/lib/agent/subagent.ts
grep -n "不调用工具、不再派发子代理" src/lib/agent/subagent-runner-default.ts

# 聊天路径确实没有子智能体
grep -c "subagent" src/lib/agent/engine.ts src/app/api/chat/route.ts src/app/api/chat/stream/route.ts   # 0 0 0

# 开关只写不读
grep -rn "subAgents" src/ | grep -v settings-panels | grep -v personalization   # 空

# 本批新增的计划语言与调度判定（合跑 27/27）
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/swarm-plan.test.ts tests/swarm-schedule.test.ts
```
