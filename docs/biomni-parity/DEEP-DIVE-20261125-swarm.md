# Biomni Swarm 深挖（2026-11-25）

来源：`https://phylo.bio/blog/biomni-agent-swarm`（Sanity `_createdAt=2026-11-24T04:43:13Z`，beta，Pro/Team）。
代码证据：`E:/work/ref-deep-20261125`（11-25 抓的 95 首屏 + 74 懒加载 chunk）。全文 `evidence-20261125/blog-swarm.txt`。

**一句话：这是 11-24 的增量，不是化学那条的附带；我方 `src/` 里 `swarm` 只有 4 处无关命中，零实现。**

---

## 一、产品形态（博文口径）

- 一个 **lead agent** 拆活给「最多 1000 个 agent」，**同时 10 个在跑**；agent 各走一条路、互相同步发现、互相查错。
- 入口：任务开始的 **`Run options` → 打开 `Swarm`** → 回答几个范围问题 → **批准 Biomni 提的 plan（含 agent 数）** → 在 **`Agents` 面板**看执行、随时插话 → **`Results`** 收一份报告，每个 agent 的步骤可展开。
- 定位：只给「多轮迭代 / 大量条目并行 / 开放问题」；日常任务单 agent 更快。

三个 demo（都是他们自己跑的）：

| demo | 规模 | 结果 |
|---|---|---|
| CYP 抑制模型（OpenADMET 公开数据） | 5 轮 × 10 个并行实验 = 50 次 | macro-RMSE 0.784 → 0.7037（−10.2%）；最终 blend 6 个模型，单模型最好 KPGT 0.730 |
| 100 个罕见病图谱 | 500 agents（器官系统/疾病/9 个侧面三层） | 每病一篇文章 + 器官系统章节 + 可探索知识图谱，共 4,539 triples；1,794 个开放试验；一半疾病无获批特异疗法 |
| 转移灶假设锦标赛 | 5 提假设 + 4 审稿 + 1 lead | 75 分钟，25+8 个假设，180 场对比排序，102 页 336 篇引用 |

---

## 二、代码面（我们语料里已有的硬证据）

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

→ 说明「批准 plan」不是聊天里一句话，而是**结构化的 plan 消息 + 可展开图卡**，`repeat_if` 是它的循环语义字段（对应「每轮在前一轮最好模型上继续」）。

### 2.6 工作区（`chunks/3852`）

testid：`swarm-workspace-view`、`swarm-workspace-help`、`swarm-workspace-file-tab`；文案键 `swarmWorkspaceRoot/Help/Refresh/Preview/Download/Empty/NoMatches`，失败 `swarmWorkspaceDownloadFailed`；回放页同名（`swarmFile`）。

---

## 三、与我方现状的差

| 维度 | 上游 | 我方 |
|---|---|---|
| 会话参数 | `agentSwarm` 布尔 + `swarmTask` 派生 | 无（`src/` 4 处无关命中） |
| 计划 | 结构化 plan + 图卡 + 显式批准（含 agent 数） | 11-22 裁决把「计划层」整体删了 |
| 执行视图 | child-tree / task-channel / swarm-workspace 三端点 + 力导向图 | 无 |
| 规模控制 | 1000 agents / 10 并发 | 无 |

### 必须修正的一条裁决

2026-11-22 的「用户给目标，A1 自主规划执行，不再中途停下确认」对**单 agent** 成立；上游 **Swarm 是例外**：它要求先答范围、再批准 plan（含 agent 数）。所以正确表述是两态：

- 单 agent：目标 → 直接执行（我方现状正确）。
- Swarm：范围问答 → plan 批准（人数/轮数）→ 并行执行 → 汇总。

这不是要把计划层加回聊天主路径，而是**只在 `agentSwarm=true` 时**启用一个小范围的 plan 面。

---

## 四、要复刻的最小闭环（若要做）

1. `create_session` 增 `agentSwarm`；`Session`/`AgentRun` 存 `swarmTaskId`。
2. 三个只读端点对应：`/api/agent-runs/[id]/child-tree`、`/task-channel`、`/swarm-workspace?path=`（回放同形）。
3. 前端：`RunOptions` 一行开关（含 locked/beta/active 三态）、plan 图卡（`repeat_if`）、执行图（含 PNG 导出与跳子任务）。
4. 编排：lead 生成 plan → 用户批准 → 并发派发（上限 10 在跑）→ 回传共享发现有两条路：任务频道 + 工作区文件。

第 4 步是真正贵的地方：它不是 UI，是**并发 run 的调度与共享状态**。在没有 GPU 预算与多 run 账本之前，只做 1–3 会得到一个「能开开关、看不到东西」的空壳——这与我们踩过的「计划卡但不执行」同型，**不建议先做 UI**。
