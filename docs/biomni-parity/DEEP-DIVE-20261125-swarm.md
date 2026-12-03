# Biomni Swarm 深挖（2026-11-25，v2：页面实测 + plan 契约）

来源：`https://phylo.bio/blog/biomni-agent-swarm`（Sanity `_createdAt=2026-11-24T04:43:13Z`，beta，Pro/Team）。
代码证据：`E:/work/ref-deep-20261125`（11-25 抓的 95 首屏 + 74 懒加载 chunk）。
页面证据：`E:/work/ref-swarm-20261125`（本机持久 profile 登录态，1560×980 实测）。
原文与指纹：`evidence-20261125/swarm/`。

> v1 只做了 chunk 字符串反解析（testid 级）。v2 补上三块**v1 推断不出**的东西：
> ① plan 的 **zod 全量 schema**（含 `count.max(1000)` 的真实出处）；
> ② plan 的来源是消息里的 **```swarm 代码块**，由 `manage_biomnis` + `EnterPlanMode` 驱动；
> ③ 开关的**三层 gate** 与真实页面锁定态（本账号实测）。

---

## 〇、一句话

Swarm 不是「Run options 里的一个开关」，而是**一套会话级的父子 agent 协议**：父会话带 `agent_swarm`，
产出结构化 plan（```swarm 块）等用户批准，再派发子会话，用三个只读端点回显执行树/任务频道/工作区。
我方 `src/` 里 `swarm` 只有 4 处无关命中，**零实现**。

---

## 一、三层 gate（页面实测，比 v1 更严）

同一个能力被三道条件分别把守，**flag 为真不等于可用**：

| 层 | 字段 | 本账号实测值 | 作用 |
|---|---|---|---|
| 服务端 flag | `feature_flags["agent-swarm"]` | `true`（reason `evaluated`） | 放行整个功能面 |
| 用户偏好 | `preferences.agent_swarm_enabled` | `false` | 服务端算出的用户级开关，**无 UI 可改** |
| 套餐 | `billing/balance.pricing_tier` | `"free"`（`daily_limit 40`, `enforced true`） | 决定 UI 是开关还是「解锁」 |

前端判据（`chunks/7008`）：

```js
const { pricingTier: I, pricingTierKnown: R } = usePricingTier();
const { enterpriseDeployment: T } = useEnterpriseDeployment();

q (locked)  = swarmTask !== true && I === "free" && !T;   // 锁定
B (unusable)= !R && !T;                                    // 套餐未知
disabled    = n.disabled || n.swarmTask || (!q && B);
U (锁着却勾上) = q && checked === true;  // useEffect 里强制回滚成 false
```

实测结论：`agent-swarm=true` + `pricing_tier=free` → **面板显示「解锁」，开关不可用**（截图 `swarm/runopts-locked.png`）。

面板实测文案（中文，两行）：

| testid | 标题 | 副标题 | 右侧 |
|---|---|---|---|
| （autoMode 行） | 自动 | 自动回答澄清问题并批准计划审核。 | 开关（off） |
| `run-options-swarm` | 集群 + `swarm-mode-beta`「测试版」 | 可并行运行数百个智能体，应对复杂任务。会消耗更多积分。 | `swarm-mode-lock` 🔒 + 「解锁」 |

`swarm_task_tried` 单独的埋点：`PATCH /v2/users/me/preferences {swarm_mode_tried:true}` + `localStorage["swarm-mode-tried"]`，
两者任一为真就不再显示新功能圆点（`run-options-swarm-row-new-indicator`）。

---

## 二、plan 契约（v2 核心，`chunks/3191` 模块 46293）

plan 是 **zod 逐字段校验**的对象，不是自由文本：

```js
buildsOn = union(string, { name: string.min(1), label?: string }).strict()
nextRef  = union(string, { name: string.min(1), when?: string }).strict()

task = {
  name:   string.min(1),                                  // 节点 id，必须唯一（edges 用它做 key）
  kind:   enum(["task", "step", "decision"]).default("task"),
  role?:  string,
  note?:  string,
  output?:string,
  stage?: string,
  builds_on: array(buildsOn).default([]),                 // 依赖
  under?: string,                                         // 归属（层级）
  count:  int().min(1).max(1000).default(1),              // ★ 并行份数，单节点上限 1000
  next:   array(nextRef).default([]),                     // 分支
}.strict()

plan = { tasks: array(task).min(1), repeat_if?: string }.strict()
```

- `parsePlan(s)` = `JSON.parse(s)` → `validatePlan`（`safeParse` 失败返回 `null`，即**坏 plan 整块不渲染**）。
- root 节点 id 固定 `"__plan_root__"`。
- 边生成 `edges(plan)`：

| 条件 | 边 | kind | label |
|---|---|---|---|
| `kind === "task"` | `under`（若存在且合法）→ 自己；否则 root → 自己 | `starts` | null |
| `kind !== "task"` 且 `builds_on` 为空 | root → 自己 | `starts` | null |
| 每条 `builds_on` | 依赖 → 自己 | `uses` | `builds_on[].label` |
| 每条 `next` | 自己 → 目标 | `branch` | `next[].when` |

- `totalTaskCount(plan)`：只累加 `kind === "task"` 的节点，沿 `under` 链**递归相乘** `count`。
  → 博文「最多 1000 个 agent」对应的是**单节点 `count.max(1000)`**，总任务数是乘出来的，可能远超 1000。
  这一点 v1 写错（把 1000 当成总量），此处更正。

---

## 三、plan 从哪来：```swarm 代码块 + 两个工具

`chunks/7008` 模块 84755 里是三条**前端哨兵字符串**（`IN` 追加、`sg` 剥离、`ON`）：

```text
① Run this as an agent swarm with child tasks (`manage_biomnis`). Plan it first and wait for my
   approval: in plan mode (`EnterPlanMode`) when you have it, otherwise in a message, ending the
   plan with a `swarm` block, the graph of the swarm. Start no child tasks until I approve the plan.

② Use child tasks (`manage_biomnis`) to help with this work. If it is very complex and highly
   parallel (about 10 or more agents), plan the swarm first (plan mode, ending with a `swarm`
   block); otherwise just start them.

③ Run this as an agent swarm: start agents for the parts of the work that can run in parallel,
   then combine their results.
```

行为：
- 用户在 composer 打开 Swarm 开关 → 若无哨兵则**追加 ①** 到消息末尾（`IN`）。
- 发送时若检测到任一哨兵 → **从正文剥离该行**，并置 `agent_swarm: true`（`sg`）。
  → 即「口头触发」是前端改写的，不靠模型识别；正文里那句指令用户看不到。
- ① 明确了两条约束：**plan 先等批准**、**批准前不派发任何子任务**。

配套工具（`chunks/9033` 工具状态表、`chunks/4216` 统计）：

`Read` `Write` `Edit` `ApplyPatch` `WebSearch` `WebFetch` `LiteratureSearch` `Task`
`PlanWrite` `TodoWrite` `BashOutput` `KillShell` `MemoryRead` `MemoryWrite` `DatabaseQuery`
`Gpu` **`EnterPlanMode`** **`ExitPlanMode`** `RequestScientificReview`
`ApplyScientificReviewFixes` `Skill`，以及子 agent 管理器 **`manage_biomnis`**。

`planning.used_plan_mode` 的判定是**数工具调用**：
`!!(calls.get("EnterPlanMode") || calls.get("ExitPlanMode"))`，后端另有 `planning.used_plan_mode` 优先。

> 待验证（本轮未定位）：```swarm 块的**提取点**。哨兵说「ending the plan with a `swarm` block」，
> 而 `parsePlan` 直接吃 `JSON.parse(source)`，说明 `source` 已是块内容；把该块挂到 `<PlanGraph>` 的
> markdown 组件注册位置没搜到（`case "swarm"` / `lang === "swarm"` 均零命中），可能走动态映射。

---

## 四、执行树契约（`chunks/6091` + `6741`）

两个 hook，queryKey 与轮询节奏都是硬编码：

```js
["child-task-tree", sessionId]  →  GET /v2/agent/{sid}/child-tree
   响应 { session_status, nodes: [...] }
   轮询 30s：session_status 处于运行态，或 nodes 里任一节点处于运行态

["task-channel", sessionId]     →  GET /v2/agent/{sid}/task-channel[?before=<cursor>]
   响应 { tree_monitor, monitors: [...] }
   轮询 10s：tree_monitor 为真，或 monitors.length > 0
```

节点渲染数据默认值（`6741` 模块 62229）：

```js
{ role:null, note:null, output:null, stage:null, status:null, planned:false, notStarted:false,
  count:1, todosDone:0, todosTotal:0, todos:[], todosStale:false,
  expanded:false, onToggleTodos:null, childCount:0, childrenCollapsed:false,
  onToggleChildren:null, href:null, isRoot:false, isCurrent:false, group:null }
```

视觉契约（照抄即可复刻）：

| 状态 | 样式 | testid |
|---|---|---|
| 已计划未开始 | `border-dashed opacity-60 shadow-none` | `child-task-graph-planned-node` |
| 已派发 | 实线 | `child-task-graph-node` |
| `kind === "decision"` | `border-amber-600` | — |
| `isRoot` | `border-primary bg-primary/10` | — |
| `isCurrent` | `ring-2 ring-primary ring-offset-2` | — |
| `dimmed` | `opacity-25` | — |

节点宽度固定 `232px`；最小高度 72（`step`/`decision` 为 56）；有 role/note/todos/childCount 时每项 +21px。
节点上角标：`×count`（>1 时）+ `· Planned` / `· Not started`（`planned && notStarted`）。
todos 项 `{status, title}`，`status ∈ {completed, in_progress, pending}`，完成项加 `line-through`。
分组进度：`child-task-graph-group-progress` 显示 `running` / `done` 计数。

边样式：`starts` 实线灰（`--muted-foreground 0.55`, 1.25px）、`uses` 虚线（`6 4`）、`branch` 橙色 `rgb(217 119 6)`。
布局默认 `LR`，可切 `TB`；间距 `{TB:{nodesep:20,ranksep:64}, LR:{nodesep:18,ranksep:88}}`。
整图导出 `toPng` 2400×1600，导出名 `swarm-plan`（失败 `taskGraphExportFailed`）。

---

## 五、完整 session API 面（v1 只写了 3 个只读端点，实际是 12 个）

`chunks/9052`（唯一权威副本，`files` / `projects/new` / `onboarding` 三页共用同一段）：

| 方法 | 路径 | 备注 |
|---|---|---|
| POST | `/v2/agent/sessions/create` | 见下方 body；**`agent_swarm` 仅 true 时才带** |
| GET | `/v2/agent/{sid}/child-tree` | 执行树 |
| GET | `/v2/agent/{sid}/task-channel?before=` | 任务频道，游标向前翻页 |
| GET | `/v2/agent/{sid}/swarm-workspace?path=` | 工作区目录 |
| GET | `/v2/agent/{sid}/swarm-workspace/url?key=&inline=` | 取单文件 URL，返回 `{url}` |
| GET | `/v2/agent/{sid}/children?limit=&skip=` | 该会话派生的子任务（**分页**） |
| GET | `/v2/agent/{sid}/forks` | fork 列表 |
| POST | `/v2/agent/{sid}/fork` | fork，错误码 `invalid_cut` / `source_changed` / `not_yet_supported` / `forbidden` |
| PATCH | `/v2/agent/{sid}/title` | `{session_name}` |
| PATCH | `/v2/agent/{sid}/settings` | 会话设置 |
| PATCH | `/v2/agent/{sid}/move` | `{target_project_id}` |
| PUT/DELETE | `/v2/agent/{sid}/archive` | 归档 / 取消归档 |
| 回放 | `/v2/public/replays/{token}/swarm/{kind}` | sessionId 以 `replay-` 前缀触发，无鉴权头 |

`create` body（`agent_swarm` 是**只有 true 才出现的字段**，不是布尔恒发）：

```js
{ project_id, session_mode,
  ...(visibility), ...(extra), ...(swarm ? { agent_swarm: true } : {}),
  content, submit_initial_message: true, creation_context,
  ...(llm), ...(!llm && model_profile), ...(session_name),
  ...(app_id), ...(app_context), ...(auto_mode ? { auto_mode: true } : {}),
  ...(attached_files), ...(attached_skills), ...(attached_resources),
  ...(referenced_tasks) }
```

错误分层：`429` 走限流错误、`402` 走欠费（`throw new yr(e.detail || {})`）、其余 `DZ(res, msg)`。

session 归一化字段（`chunks/7597`，回答「会话对象里有哪些 swarm 相关字段」）：

```js
{ session_id, project_id, user_id, session_status, session_mode, session_name,
  plan_mode, auto_mode, agent_swarm, llm, model_profile, llm_parameters, llm_capabilities,
  created_at, updated_at, last_user_message, last_assistant_message, app_id, ... }
```

「这是一个 swarm 会话」的判据（`chunks/7008`）：

```js
isSwarm = s.agent_swarm === true || !!s.parent_session_id
       || (s.descendant_count ?? s.child_count ?? 0) > 0;
rootOf  = s.root_session_id ? {id:s.root_session_id, name:s.root_session_name}
                            : (descendants>0 ? {id:s.session_id, name:s.session_name} : null);
```

→ 即 **子任务也是普通 session**，靠 `parent_session_id` / `root_session_id` 串成树。
这对我们是关键设计输入：不需要新建「swarm 实体」，只要给 Session 加父子三列。

---

## 六、task 视图的 tab 契约（v2 新增）

`chunks/6091` 的 `taskTabs` 类型枚举，决定「点开一个东西时开哪个 tab」：

```
plan | notes | started-tasks | file-preview | trace-detail | report | webpage
| app | pipeline-progress | swarm-file
```

定位键：`file-preview → file.result_id | file_name`、`trace-detail → toolCallId | messageId`、
`report → reportFile.result_id | file_name`、`webpage → webpageUrl`、`app → appConfig.appId`、
`pipeline-progress → pipelineRunId`、**`swarm-file → contentProps.swarmFile.key`**。

→ Swarm 工作区里的文件不是外挂浏览器，而是**主视图的一个 tab 类型**，key 复用 workspace 的 `key`。
`swarm-file` 与 `pipeline-progress` 是并列的平级类型，说明上游把「跑出来的东西」统一收敛到 tab 体系。

---

## 七、与我方现状的差（v2 更新）

| 维度 | 上游 | 我方 |
|---|---|---|
| 会话参数 | `agent_swarm` + `parent_session_id` + `root_session_id` + `descendant_count` | 无 |
| plan | ```swarm 块 → zod 校验 → 图卡；`repeat_if`；`count` 累乘 | 计划层已按 11-22 裁决整体删除 |
| plan 工具 | `EnterPlanMode` / `ExitPlanMode` / `PlanWrite` / `manage_biomnis` | 无 |
| 执行视图 | `child-tree` / `task-channel`(游标) / `swarm-workspace`(含 url 端点) / `children`(分页) / `forks` | 无 |
| 规模 | 单节点 `count ≤ 1000`，总数累乘 | 无 |
| 触发 | 开关 → 追加哨兵 → 发送时剥离并置位 | 无 |

> 上表的「无」指的是**上游那套会话级参数与 UI 面**，不是计划语言本身。11-25 起已按本稿重建：
> `src/lib/agent/swarm/plan.ts`（计划语言，16 条断言）、`schedule.ts`（轮次判定，11 条）、
> `prisma/sql/20261125_swarm_runtime_create.sql`（`SwarmRun`/`SwarmMember`/`SwarmRound` 三张运行表）。
> 我们删掉的是自建的 `AnalysisPlan` 数据层，不是「计划」这件事——见下面那段裁决修正。

### 必须修正的裁决（不变，且更硬）

11-22 的「用户给目标，A1 自主规划执行，不再中途停下确认」对**单 agent** 成立；
上游 Swarm 是**显式例外**，而且不是「弹个确认框」，是：
**plan（结构化块）→ 用户批准 → 才允许派发子任务**（哨兵原话 "Start no child tasks until I approve the plan"）。

另一个新事实：`plan_mode` 是**会话级字段**，`used_plan_mode` 由 `EnterPlanMode`/`ExitPlanMode` 调用统计。
所以上游的「计划」是**工具驱动的模式**，不是我们当初那套 `AnalysisPlan` 数据表。两者形态不同，
不能因为「我们删过计划层」就推断「上游没有计划」。**这是 v1 没有说清、v2 必须纠正的一点。**

---

## 八、复刻最小闭环（按依赖顺序，不是按 UI 顺序）

1. **数据模型**：`Session.parentSessionId` / `rootSessionId` / `agentSwarm` / `descendantCount`（后三个可派生但上游落库）。
2. **plan 契约**：把 zod schema 1:1 抄过来（含 `.strict()`、`count 1..1000`、`kind` 三值、`repeat_if`）；
   `edges()` 与 `totalTaskCount()` 是纯函数，可直接单测（不依赖任何 UI）。
3. **批准语义**：`agent_swarm=true` 时，未批准前**不得创建子 run**；批准是状态机事件，不是聊天文本。
4. **只读三端点**：`child-tree` / `task-channel(before)` / `swarm-workspace(path, url)`；`children` 分页与 `forks` 可后置。
5. **UI**：Run options 一行（三态）+ plan 图卡（复用同一套节点组件于 plan 与执行图）+ 执行图 + workspace tab。
6. 编排（lead 派发、10 并发、共享发现）最后做 —— 它是调度问题，UI 做得再像也补不了。

> v1 的结论「第 4 步最贵，不建议先做 UI」在 v2 需微调：**2（契约 + 纯函数）比 1 更便宜且可独立验证**，
> 应作为第一步；但「只做 UI 得到空壳」的判断仍然成立。
