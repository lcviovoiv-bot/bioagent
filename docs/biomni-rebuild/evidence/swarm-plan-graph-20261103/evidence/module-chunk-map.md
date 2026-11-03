# 模块 / chunk 映射（2026-11-03 构建）

抓取方式：`GET https://biomni.phylo.bio/_next/static/chunks/<file>`，未登录即可下载。
模块号取自 webpack 模块表的 `NNNNN:(e,t,n)=>{` 前缀，与本仓 `src/` 下的还原文件一一对应。

| 模块号 | 所在 chunk | 体积 | 作用 | 对应还原文件 |
|---|---|---|---|---|
| `11409` | `5978-c101c653fe376b45.js` | 1,842 B | 计划数据模型：zod schema、`parseSwarmPlan`、`buildSwarmEdges`、`effectiveCounts`、`countPlanTasks` | `src/swarm-plan-model.ts` |
| `3211` | `3211.97d57917df4c4862.js` | 3,178 B | Swarm 结构面板（卡片 + 85vh 展开弹窗） | `src/swarm-plan-graph.tsx` |
| `38552` | `7676-0b8e788787f2dcf5.js` | ~7,884 B（模块） | 共享图容器 `VX`：搜索 / 状态筛选 / 布局切换 / PNG 导出 / 悬浮聚焦 / 详情侧栏 | `src/task-graph-canvas.tsx` |
| `38552`（`w`） | 同上 | — | 节点详情侧栏 | `src/swarm-node-details.tsx` |

## 未纳入本次还原的模块

以下模块属于同一套图组件，但本次只做了调用面识别，未逐行还原（体积大且多为通用图形代码）：

| 模块号 | 作用 | 已知接口 |
|---|---|---|
| `45422` | 布局（`BX`） | `layout(nodes, edges, direction) -> graph` |
| `19625` | 节点渲染（`g`） | `<FlowNodes nodes edges />` |
| `66661` | 节点高度估算（`md`） / `nodeTypes`（`q2`） | `nodeHeight({kind, role, note, todos, expanded, childCount})` |
| `9745` | 默认节点数据（`o`） | `{ kind, label, fullName, ... }` |
| `88662` | React Flow 再导出（`Ln`/`VH`/`Gc`/`VS`/`H2`/`of`） | Provider / useReactFlow / ReactFlow / Background / Controls / MiniMap |
| `55076` | 状态徽章（`k`） | `<StatusBadge status tracksReadState />` |
| `7220` | viewport 变换（`Jo`/`R4`） | `getNodesBounds` / `getViewportForBounds` |
| `9608` | `html-to-image`（懒加载，导出时才拉） | `toPng` |

## data-testid 锚点

用于后续增量回归时定点校验，出现即代表该结构仍在：

| testid | 位置 |
|---|---|
| `swarm-plan-graph` | 任务视图内联卡片根节点 |
| `swarm-plan-graph-expand` | 卡片右上角展开按钮 |
| `swarm-flow` | 图画布根节点（三个入口共用） |
| `swarm-flow-search` | 画布左上搜索框 |
| `swarm-flow-status-filter` | 状态筛选下拉 |
| `swarm-flow-direction` | LR/TB 布局切换 |
| `swarm-flow-export` | 导出 PNG |
| `swarm-flow-details` | 节点详情侧栏 |
| `swarm-flow-open-task` | 侧栏底部「打开任务」 |
| `child-task-graph` | 子任务图容器（本构建新增展开/收起按钮） |
| `child-task-graph-expand-all` / `-collapse-all` | 子任务图工具条 |

## 数据字段

任务/会话载荷新增 `swarm_plan`（JSON 字符串）。基线采集（08:02 的 344 个 JSON）中不存在该字段，新构建的任务详情页 chunk `5564` 里出现 `plan: safeParseSwarmPlan(d.swarm_plan)`。
