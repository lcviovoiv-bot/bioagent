# Biomni 增量拆解：Swarm 结构图 + 任务图交互（2026-11-03）

> 目标站点：`https://biomni.phylo.bio`（Next.js App Router + React Flow）
> 基线：本地采集 `_ui_capture/pages`（2026-11-03 08:02，344 个文件）
> 观测：2026-11-03 12:16 ~ 12:35
> 结论：**一次静默部署，新增「Swarm 结构」整套能力，无新增路由、无新增功能开关、无删除项。**

---

## 1. 摘要

| 层 | 增量 |
|---|---|
| 数据 | 任务/会话载荷新增 `swarm_plan` 字段（JSON 字符串，zod 严格校验） |
| 模型 | 全新模块 `11409`：计划解析、边构造（starts / uses / branch）、嵌套数量相乘 |
| UI | 助手消息里的 `swarm` 围栏代码块渲染成「Swarm structure」卡片（380px）+ 85vh 弹窗；任务视图把同一份计划合并进子任务图 |
| 画布 | 共享图容器新增：搜索、状态筛选、LR/TB 布局切换、PNG 导出、悬浮聚焦与变暗、点击详情 |
| 子图 | `5564` 里的 child-task-graph：真实 session + 计划占位 + 步骤节点三路合并，按后缀扇出配对 |
| 接口 | `GET /v2/agent/:sid/child-tree` 是唯一携带 `swarm_plan` 的响应；81 条 `/v2` 路径里没有任何 plan 写接口 |
| 文案 | `taskView.*` 新增 31 个键，删除 0 个 |
| 未变 | 路由 58 条不变、`main-app` chunk 哈希不变、feature flags 不变、What's New 仍停在 10-28 |

---

## 2. 证据链

| 维度 | 08:02 基线 | 12:29 线上 | 判读 |
|---|---|---|---|
| webpack runtime | `webpack-9b53f477…` | `webpack-65b2a588…` | 有新构建 |
| 首屏 chunk 数 | 43 | 44（+3 / −2） | 部署已生效 |
| 共有 chunk 哈希变化 | — | 6 个（563 / 4276 / **5978** / 9243 / 9826 / 9896） | 代码改动 |
| `main-app` chunk | — | 哈希未变 | **路由清单未变** |
| app 配置 / flags | — | 仅 `sentry.dsn` 差异（基线被打码） | **无新开关** |
| i18n 键数 | 1195 | 1226（+31 / −0） | 纯增量 |
| app `sitemap.xml` lastmod | — | `2026-11-03T01:48:15Z` | 构建时间 09:48 CST |

逐项数据见 `evidence/build-fingerprints.json`。

补充旁证：老 chunk 仍可访问（`5978-6c36750631978431.js` 返回 200），所以"新老双取 + 字面量 diff"是可持续使用的增量检测手段，比截图比对精确得多。

---

## 3. 数据层：`swarm_plan`

任务详情页 chunk `5564` 中出现：

```js
plan: safeParseSwarmPlan(d.swarm_plan)
```

基线采集的 344 个 JSON 里检索不到 `swarm_plan`，说明这是后端随本次发布新增的字段。字段内容是 JSON 字符串，前端只在解析成功时渲染，失败则**静默不渲染**（`SwarmPlanGraph` 返回 `null`，没有错误提示）。

Schema（`.strict()`，多字段即解析失败）：

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `tasks[]` | array，最少 1 项 | — | 计划任务列表 |
| `tasks[].name` | string，非空 | — | 同时作为图节点 id |
| `tasks[].kind` | `task` / `step` / `decision` | `task` | 决定连边规则与图例 |
| `tasks[].role` | string? | null | 详情侧栏 Role |
| `tasks[].note` | string? | null | 详情侧栏 Note |
| `tasks[].output` | string? | null | 详情侧栏 Output |
| `tasks[].stage` | string? | null | 详情侧栏 Stage |
| `tasks[].builds_on[]` | `string` 或 `{name, label?}` | `[]` | 上游依赖，生成 `uses` 边 |
| `tasks[].under` | string? | null | 父任务，决定 `starts` 边起点 |
| `tasks[].count` | int 1..1000 | 1 | 扇出倍数 |
| `tasks[].next[]` | `string` 或 `{name, when?}` | `[]` | 决策分支，生成 `branch` 边 |
| `repeat_if` | string? | null | 渲染成 `repeats if {condition}` |

`builds_on` / `next` 两种简写都支持：字符串会自动 normalize 成 `{name, label:null}` / `{name, when:null}`。

---

## 4. 模型层：连边与计数规则

`buildSwarmEdges(plan)` 的四条规则，按序执行：

1. **`kind === "task"` 恒挂父节点**：起点取 `under`（若存在于任务表），否则取合成根 `__plan_root__`，边类型 `starts`。任务被视为调度单元，不参与数据依赖。
2. **`step` / `decision` 仅在无上游时挂根**：有 `builds_on` 时它们的入口就是 `uses` 边，不再额外画 `starts`，避免重复。
3. **每个 `builds_on` 一条 `uses` 边**，label 透传。
4. **每个 `next` 一条 `branch` 边**，label 取 `when`。

自引用（`builds_on` 指向自己）和不存在的名字会被静默丢弃。

`effectiveCounts(plan)`：沿 `under` 链向上递归相乘——一个 `count:3` 的 step 挂在一个 `count:5` 的 task 下，实际是 15 次。带 visited 集合防环。
`countPlanTasks(plan)`：只累加 `kind === "task"` 的**有效**数量，就是卡片标题右侧那个 `# tasks`。

> 注意：节点 data 上的 `count` 用的是**原始值**，有效值只用于标题计数和详情侧栏的 `×N` 徽标。

---

## 5. UI 层：同一份数据的两种呈现

上一版把「Swarm structure」卡片写成「任务视图内联卡片」，**这是错的**。追 chunk 的引用关系才发现：整份 bundle 里 `n.e(3211)` 只出现一次，在 markdown 渲染器里。任务视图从来不渲染这张卡片。

真实结构是两条传输、两个组件：

| | 消息内联 | 任务视图 |
|---|---|---|
| 传输 | 助手消息里的 `swarm` 围栏代码块 | `child-tree` 响应的 `swarm_plan` 字段 |
| 组件 | `SwarmPlanGraph`（chunk `3211`） | 合并进 `child-task-graph`（chunk `5564`） |
| 形态 | 独立卡片 380px + 85vh 弹窗 | 虚线占位 + step/decision 节点，和真实 session 画在一张图里 |
| 解析失败 | 退回代码块，原文仍可见 | **什么都不渲染** |

同一份数据、两种容错，这个差异不是疏忽——消息里的代码块本来就是用户能看见的原文，退回原文是合理的；而任务视图那张图是自动生成的，没有"原文"可退。

### 消息内联：`swarm` 围栏代码块

助手输出这样一段，前端就把它换成图：

````
```swarm
{"tasks":[{"name":"Load and QC counts","kind":"task"},
          {"name":"Normalize per sample","kind":"step","under":"Load and QC counts"}]}
```
````

`SWARM_SOURCE = "swarm"` 这个常量就是**围栏语言标签**，不是会话模式。渲染器里两个 override 必须配合：

```tsx
// code: 正则取语言 → 命中 swarm 且能解析 → 换成懒加载的图
const lang = /language-(\w+)/.exec(className || "")?.[1] ?? "";
const src = String(children).replace(/\n$/, "");
return lang === SWARM_SOURCE && parseSwarmPlan(src)
  ? <Suspense fallback={<RawCode>{src}</RawCode>}><SwarmPlanGraph source={src} /></Suspense>
  : /* 语法高亮 / 纯代码块 */;

// pre: 必须原样透传，否则会套成 <pre><graph/></pre>
pre: ({ children }) =>
  isSwarmBlock(children) ? children : <div><pre>{children}</pre></div>;
```

`pre` 那个判断用的是**字符串全等** `className === "language-swarm"`，而 `code` 用的是正则。所以 `language-swarm extra` 会被画成图、又被 `pre` 重新包一层——两个判断不一致是线上的真实行为，抄的时候别"顺手统一"。

懒加载也值得注意：图不是单独一个 chunk，而是一次预载 9 个依赖再取 3211：

```js
React.lazy(() => Promise.all([
  n.e(8815), n.e(161), n.e(7552), n.e(9547), n.e(9639),
  n.e(9766), n.e(3639), n.e(7831), n.e(7676), n.e(3211),
]).then(n.bind(n, 3211)))
```

加载期间显示的是**原始 JSON**（`RawCode`），不是骨架屏——所以慢网下你会先看到一坨 JSON 再变成图。

卡片头部结构：标题 → 任务数 → `· repeats if …`（可截断，hover 显示全文）→ 右侧展开按钮。

---

## 6. 实现要点（复刻时最容易踩的四处）

**① 悬浮聚焦是双向前缀遍历**
hover 一个节点时，同时向上（沿 `target→source`）和向下（沿 `source→target`）做 BFS，得到「祖先 + 后代」集合；集合外节点 `dimmed=true`，边 `opacity:0.12` 且**清掉 label**。这是全图信息密度可读的关键，不做的话 30+ 节点会糊成一片。

**② 搜索与筛选是"变暗"而不是"过滤"**
匹配失败的节点仍然留在图里（只是变暗），布局不会跳动。只有按 Enter 时才 `fitView` 到命中节点（padding 0.3，duration 200）。搜索字段覆盖 `label / fullName / role / note` 四个。

**③ 导出是重排 2400×1600，不是截当前视口**
取 `getNodesBounds` → `getViewportForBounds(bounds, 2400, 1600, 0.05, 2, 0.08)` → 把算出的 transform 写进 `style`，再用 `html-to-image` 的 `toPng` 渲染 `.react-flow__viewport`。背景色取容器的 `getComputedStyle().backgroundColor`，兜底 `#ffffff`。失败时 `console.error` + toast「Couldn't export the graph」。
`html-to-image` 是**懒加载**（chunk 9608），不点导出不下载。

**④ React Flow 关掉了一切编辑态**
`nodesDraggable / nodesConnectable / elementsSelectable / selectionOnDrag / zoomOnScroll / zoomOnDoubleClick` 全关，`minZoom 0.05`，`proOptions.hideAttribution`（去掉右下角 React Flow 水印）。内联态额外关 `panOnScroll` + `preventScrolling`，否则用户滚不动页面。

---

## 7. 对 BioGenius 的落地清单

按依赖顺序，最小可跑的实现路径：

1. **数据契约**：任务/会话返回体加 `swarm_plan`（JSON 字符串）。建议存 TEXT 而非 JSONB——前端自己 zod 解析，后端不感知结构，升级不用迁移。
2. **模型**：直接落地 `src/swarm-plan-model.ts`（零依赖除 zod），配单测覆盖四条连边规则 + 嵌套计数 + 环。
3. **画布**：`src/task-graph-canvas.tsx` 依赖 `reactflow` + `html-to-image`（懒加载）。先做内联态（`embedded`），再做弹窗态。
4. **挂载（两条，别只做一条）**：
   - **任务视图**：`swarm_plan` 解析成功后**合并进子任务图**（占位 + step/decision 节点），不是单独一张卡片。失败静默，建议加 `console.warn`。
   - **消息内联**：markdown 渲染器里加 `swarm` 围栏分支（`src/markdown-swarm-block.ts`）。这条路径失败要**退回代码块**，别照搬任务视图的"静默"——用户在消息里本来就该看见原文。
5. **i18n**：见下面这节，**只搬 31 个新键是不够的**。

### i18n 覆盖审计

把新 UI 实际调用的键全部扫出来，与线上目录逐条比对，结论是三类键、一个死键：

| 类别 | 数量 | 文件 |
|---|---|---|
| 本次新增 | 31 | `i18n/taskView.swarm.new-keys.json` |
| 旧图已在用 | 4 | `i18n/taskView.taskGraph.preexisting.json` |
| **被新 UI 借用** | **6** | `i18n/taskView.borrowed-by-swarm.json` |
| 上线了但无人调用 | 1 | `swarmLegendStarts` |

31 个新键与线上**逐字节一致**（重新拉了一次 RSC 载荷做全量 diff，0 处差异）。真正容易漏的是那 6 个借用键：

```
startedTasksTitle     Tasks
startedTasksLoading   Loading tasks
startedTasksError     Couldn't load tasks.
startedTasksNested    {count, plural, one {# task} other {# tasks}}
untitledTask          Untitled task
childTaskTodos        {done} / {total} to-dos
```

节点卡片会调 `untitledTask` / `childTaskTodos` / `startedTasksNested`。只搬新键的话，这三处会直接显示原始键名——而且是**最显眼的三个位置**（标题占位、todo 进度、嵌套计数）。我第一版 demo 就是自己编了 `"{count} nested"`，后来才发现线上是 ICU 复数，实际渲染成 `7 tasks`。

两处模板拼接，别写成 if 分支：

```ts
t(`taskGraphFilter_${status}`)   // all / running / done / failed / planned
t(`swarmKind_${kind}`)           // root / task / step / decision
```

**死键 `swarmLegendStarts`**（"Starts"）值得单独说：图例只渲染 `uses`、`branch`、`step`、`decision`、`planned` 五种，**没有 `starts` 那一行**。也就是说图上最常见的容器边（每个 task 都有一条）在图例里完全没解释，而对应文案却已经上线了。这更像是漏做，不像有意省略——落地时建议补上。

`demo/scripts/verify.mjs` 加了 4 条断言守着这件事：组件调用的每个字面键都必须在目录里、三个文件不许重叠、两个模板族必须覆盖全部取值、`swarmLegendStarts` 必须仍然无人调用（哪天被用上了说明上游补了图例）。

> 上游没做、值得补的两点：解析失败没有任何用户可见提示；`swarm_plan` 一旦变大（1000 任务上限）没有截断策略，`taskGraphTruncated` 这个既有文案目前只被旧图用到。

---

## 8. 布局与节点渲染（已补齐）

上一版把模块 `45422`（布局）、`66661`（节点）、`19625`（图例）只做了接口识别，现已逐常量还原。布局是这套图能不能读的关键，四条规则按序执行：

| # | 规则 | 为什么 |
|---|---|---|
| ① | `branch` 边覆盖同一对节点的 `uses` 边 | 决策分支语义更强，两条叠在一起会变成双线 |
| ② | `starts` 边指向**已有真实依赖**的节点时 `hidden: true` | 容器边不进画面，但保留在图里，悬浮聚焦的 BFS 还能走通 |
| ③ | 边标签去重，键为 `out:src:label` / `in:tgt:label` | 同一个 label 从同一节点出/入多次时只画一次，避免叠字 |
| ④ | 会成环的 `branch` 从 dagre 图里摘掉，改用 `type:"default" + animated` 直线画 | dagre 只吃 DAG；摘掉后布局仍是 DAG，画面仍然是真话 |

几何常量取自 bundle，未做调整：

```ts
export const NODE_WIDTH = 232;
const RANK_SPACING = {
  TB: { nodesep: 20, ranksep: 64 },
  LR: { nodesep: 18, ranksep: 88 },
} as const;
```

节点高度不是定值，是算出来的——这直接决定了 dagre 的布局结果，必须一致：

```ts
export function nodeHeight({ kind, role, note, todos, expanded, childCount }) {
  return (kind === "step" || kind === "decision" ? 56 : 72)
    + 16 * Number(Boolean(role)) + 16 * Number(Boolean(note))
    + 22 * Number(childCount > 0)
    + (expanded && todos.length > 0 ? 12 + 20 * todos.length : 0);
}
```

stage 分组框由 `buildStageBoxes` 按**连续 rank** 切段生成——同一 stage 的节点如果被别的 stage 隔开，会拆成两个框，而不是合并。

---

## 9. 子任务图：三路合并 + 扇出配对

`5564`（模块 `35052`）里还有第二张图，和 §4 的 plan 图不是一回事。它把**三个来源**合成一张图：

| 来源 | 节点 | 说明 |
|---|---|---|
| 真实 session（`child-task-tree` 查询） | `s1`…`s8` | 可点击，带 `href` 跳到 `/projects/:pid/tasks/:sid` |
| 计划里还没跑到的槽位 | `plan:<task name>` | 虚线卡片，`planned: true`，`count` 是**缺口**不是计划总数 |
| 计划里的 step / decision | `plan:<task name>` | 永远没有 session，状态靠上下游推断 |

三个常量定住了整套语义：

```ts
const ROOT_ID = "__root__";              // 合成根节点 id
const PLANNED_ID_PREFIX = "plan:";       // 合成节点 id 前缀
const LIVE = new Set(["running", "pausing", "queued"]);        // 这个 session 忙不忙
const PLANNING_ACTIVE = new Set(["running", "pending", "queued", "pausing"]); // 整个 run 在不在飞
```

注意这两个集合**不一样**：`pending` 只在后者里，`pausing` 只在……两边都有。它们回答的是两个不同问题，抄的时候别合并。

### 扇出配对（这张图最关键的一段）

一个 `count: 6` 的任务会落地成 6 个 session；下游如果也扇出，**不能全连**——6×6 会立刻把图糊死。线上做法是按后缀配对：

1. 从 `task_name` 里切出区分后缀：`"Load and QC counts sample_a"` → `"sample_a"`；纯数字会过一遍 `Number` 归一，`"01"` 和 `"1"` 视为同一个。
2. 按后缀一一配对（`sample_a`→`sample_a`）。
3. 配不上的走**轮转补位**：剩余 target 与未被消费的 source 按序 zip。

```ts
if (sources.length <= 1 || targets.length <= 1) return cross(sources, targets);
// 1) suffix match  2) leftover round-robin
```

第三步是这张图不断裂的原因——后端命名不一致时（比如多出一个 `sample_z`），没有兜底就会产生孤立簇。

### 三个容易看错的地方

**① `builds_on` 在 session 上指的不是计划任务名，而是兄弟 session 的 `task_name`。** 解析器是 `new Map(兄弟.map(s => [s.task_name, s.session_id]))`，然后拿 `builds_on` 里的字符串去 `get`。写成计划任务名会静默解析不到，边直接消失。

**② 已完成的父节点会被"降级"回 running。** 判定函数是 `hasActiveChildren(status, count) ? "running" : status`，所以 `completed` 但有在跑子任务的节点，徽标显示 `running`。这是有意的——父节点还挂着活干，说它完成是误导。

**③ 折叠状态里根节点是特例。** 其他节点是 `collapsedByDefault !== toggled.has(id)`（默认值可被反转），根节点只看 `toggled.has("__root__")`。所以「Collapse all」把根节点自己也收掉，图上只剩一个根卡片。

另外还有两个小机制：兄弟节点名若有公共前缀（必须以 `": "` / `" - "` / `" – "` / `" — "` 结尾），卡片只显示区别部分；边在落地前会**丢掉端点不在图上的**，并按 id 去重（保留第一条，但补上后到的 label）。

`src/child-task-graph.ts` 是逐函数还原，`demo/src/sample-tree.ts` 是一份专门构造来踩这些分支的样本：扇出配对、轮转兜底、占位、状态提升、嵌套折叠各一条。17 条断言见 §10。

---

---

## 10. 传输层：`swarm_plan` 从哪来

上一版把「后端生成逻辑」列在未覆盖里。这次把前端能看到的边界全画清了。

### 接口清单

`child-tree` 是唯一携带 `swarm_plan` 的响应：

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/v2/agent/:sid/child-tree` | **整棵子树 + `swarm_plan` + `session_status` + `truncated`** |
| GET | `/v2/agent/:sid/children?limit&skip` | 直接子任务分页（`{children, total}`） |
| GET | `/v2/agent/:sid/task-channel?before` | 事件流 |
| GET | `/v2/agent/:sid/forks` | 分叉列表 |
| PATCH | `/v2/agent/:sid/title` | 改名（`{session_name}`） |
| DELETE | `/v2/agent/:sid` | 删除 |
| POST | `/v2/agent/sessions/create` | 建会话 |

`child-tree` 的响应在客户端**没有 zod 校验**——直接 `res.json()`，然后 `d.nodes` / `d.swarm_plan` / `d.session_status` / `d.truncated` 逐个防御式读取。所以 `swarm_plan` 是**字符串套字符串**：外层是响应 JSON，内层是计划 JSON，而内层那个才过 `.strict()`。

### 结论：前端不写计划

整个 bundle 里出现 **81 条不同的 `/v2/...` 路径**，没有一条带 `plan` 或 `swarm`。唯一沾边的写接口是建会话，而它的 body 是：

```ts
{ project_id, session_mode, llm?, model_profile?, session_name?, app_id?, app_context?, auto_mode? }
```

没有 `plan`，也没有 `swarm_plan`。所以计划只可能是**服务端 agent 循环写进去的**，前端纯读。这是静态分析能给出的最强结论——再往下就是猜了，所以停在这里。

### 传输包装（三个容易抄错的点）

```ts
const DEFAULT_HEADERS = { "X-Platform": "web" };
const RETRY_DELAYS = [250, 1000, 3000];
```

**① 纯 cookie 鉴权。** 每个请求都带 `credentials: "include"`，bundle 里没有任何 bearer token 或 `Authorization` 头。401 的处理是**硬跳转**到 `/v2/auth/workos/authorize`，带 `browser_timezone` 和 `return_to`。

**② 重试是窄口的，而且要显式开启。** 只有 408 / 429 / 5xx 会重试，间隔 250 / 1000 / 3000 ms，最多 3 次；网络异常走同一套梯子。多数调用**不带** `retryTransientFailures`，所以默认是「一次就完」。重试耗尽后不抛错，而是把最后一次响应返回给调用方。

**③ 401 跳转有一次性闩锁。** 一个模块级布尔量保证整页只跳一次，否则并发请求会同时触发多次跳转。`/auth/error`、`/login`、`/maintenance` 三个页面豁免；`/replay` 在非企业部署下也豁免（企业部署不开放公开 replay）。

另外，`apiUrl` 不是构建期常量，而是运行时从 `__app_config__` 注入的（`getConfig().apiUrl`），所以同一个 bundle 可以指向不同后端。

`src/agent-api.ts` 把这些都还原了，`fetch` / `sleep` / `onUnauthorized` / `currentPath` 全部可注入，因此 14 条断言能离线跑完重试梯子、闩锁和 401 豁免规则，不用真的发请求。

---

## 11. 可跑的复刻 demo

`demo/` 是一个最小可跑工程：`import { SwarmPlanGraph } from "../../src/swarm-plan-graph"`，渲染的就是还原产物本身，没有二次实现。左上角两个 tab 分别对应 §8 的 plan 图和 §9 的子任务图。

```bash
cd demo
npm install
npm run verify     # 57 条断言，无浏览器
npm run typecheck  # 对 ../src 一起做 strict 检查，零错误
npm run dev
```

`npm run verify` 用 esbuild 把 `../src/*.ts` 打成 ESM 再在 Node 里跑断言，所以它同时是编译健全性检查。57 条覆盖：

- **模型**：strict schema 拒绝未知键、字符串简写归一化、四条连边规则、嵌套计数相乘
- **布局**：隐藏边数量与目标、回环降级为 `animated`、branch 压制 uses、stage 分块、标签去重
- **子任务图**：公共前缀剥离、1×N 全连、扇出按后缀配对且**不**全连、后缀配不上时轮转兜底、占位 `count` 是缺口、step/decision 不吃 session、状态提升、上下游推断 step 状态、无悬空边、根折叠只剩根、折叠隐藏子树
- **i18n**：组件调用的每个字面键都在目录里、三个键文件互不重叠、两个模板族取值齐全、死键仍然无人调用
- **消息内联**：围栏语言用正则取、只剥一个尾部换行、单行无语言仍是行内 code、`swarm` 标签 + 可解析才换图、非法计划退回代码块、`pre` 用字符串全等判断透传（`language-swarm extra` 不匹配）
- **传输层**：路径拼接与 id 编码、cookie + `X-Platform`、5xx/429/408 走 250/1000/3000 梯子、未开启标志时一次就完、网络异常同梯子且只上报路径、401 闩锁只跳一次、auth 页与后台轮询豁免、replay 仅非企业豁免、建会话 body 无 plan、`readSwarmPlan` 对缺失/坏 JSON/非法计划一律返回 null

截图：`evidence/images/` 下四张——`demo-inline-card.png` / `demo-expanded-dialog.png`（plan 图内联与弹窗）、`demo-child-tasks-collapsed.png` / `demo-child-tasks-expanded.png`（子任务图默认一层与全展开）。

有一处**有意偏离**：线上挂载时算一次 `fitView`，此时节点高度尚未测量完，首屏会偏；demo 里等 `useNodesInitialized()` 之后补一次重排。代码中有注释标明。

---

## 12. 未覆盖 / 不确定

- `swarm_plan` 的**生成逻辑**仍然未知，但边界已经画清：前端 81 条 `/v2` 路径里没有任何 plan 写接口，`sessions/create` 的 body 也没有 plan 字段，所以它只可能由服务端 agent 循环写入 `child-tree` 的响应。具体谁写、何时写，静态分析到此为止。
- 08:02 基线是 DOM 快照，只含首屏 43 个 chunk；按路由懒加载的 chunk（如 `3211`、`7676`）无法直接做前后对比，故"是否全新"依据的是 i18n 键与模块 `11409` 的从无到有。
- 子任务图里 `session.builds_on` 的**真实写法**是从解析器反推的（必须是兄弟 session 的 `task_name`）。线上后端到底写的是什么，只验证了「按计划任务名写会解析不到」，没有真实数据佐证。
- `active_child_count` 由后端给，但前端在 `countActiveChildren()` 里又算了一遍（自底向上）。两处数字不一致时以哪边为准，从代码看不出来。
- `ui-kit.tsx` 是**替身**，不是还原：线上用的是项目内 shadcn 组件（Dialog / Toast / StatusBadge / 图标集），这里只写了行为等价的最小实现，样式类名不是线上的。

---

## 13. 文件索引

```
swarm-plan-graph-20261103/
├── README.md                                   ← 本文件
├── src/
│   ├── swarm-plan-model.ts                     ← 模块 11409 还原（零 UI 依赖，可直接用）
│   ├── task-graph-types.ts                     ← 共享类型（拆出来避免循环导入）
│   ├── task-graph-layout.ts                    ← 模块 45422 还原（dagre 布局四规则）
│   ├── task-graph-node.tsx                     ← 模块 66661 还原（nodeHeight + 卡片）
│   ├── task-graph-legend.tsx                   ← 模块 19625 还原（条件图例）
│   ├── task-graph-canvas.tsx                   ← 模块 38552 还原（画布交互）
│   ├── swarm-node-details.tsx                  ← 模块 38552 `w` 还原（侧栏）
│   ├── swarm-plan-graph.tsx                    ← chunk 3211 还原（卡片 + 弹窗）
│   ├── child-task-graph.ts                     ← 模块 35052 还原（子任务图 + 扇出配对）
│   ├── agent-api.ts                            ← 模块 63031 / 8933 还原（接口 + 重试 + 401 闩锁）
│   ├── markdown-swarm-block.ts                 ← 模块 39262 还原（swarm 围栏检测与降级）
│   └── ui-kit.tsx                              ← 替身：Dialog / Toast / Badge / 图标
├── demo/
│   ├── README.md                               ← 怎么跑、复刻了什么、偏离在哪
│   ├── scripts/verify.mjs                      ← 57 条无头断言
│   └── src/                                    ← App / 三份示例 / 子图面板 / 聊天内联 / i18n shim
├── i18n/
│   ├── taskView.swarm.new-keys.json            ← 本次新增 31 键
│   ├── taskView.taskGraph.preexisting.json     ← 旧图已在用 4 键
│   └── taskView.borrowed-by-swarm.json         ← 新 UI 借用的 6 个既有键
└── evidence/
    ├── build-fingerprints.json                 ← 构建指纹前后对照
    ├── module-chunk-map.md                     ← 模块↔chunk 映射、testid 清单
    └── images/
        ├── demo-inline-card.png                ← plan 图 · 内联态
        ├── demo-expanded-dialog.png            ← plan 图 · 弹窗态
        ├── demo-child-tasks-collapsed.png      ← 子任务图 · 默认一层
        ├── demo-child-tasks-expanded.png       ← 子任务图 · 全展开
        ├── demo-chat-inline.png                ← 消息内联 · 围栏换成图
        └── demo-chat-fallback.png              ← 消息内联 · 非法计划退回代码块
```

还原说明：`src/` 为**逐函数对照反编译**结果——控制流、常量、边界条件（1..1000、minZoom 0.05、2400×1600、padding 0.08、opacity 0.12、232px 卡片、56/72 基础高）均取自线上代码；变量名、类型、注释为重写。跨模块依赖中，`reactflow` / `dagre` / `zod` / `html-to-image` 为真实依赖，仅项目内部的 shadcn 组件用 `ui-kit.tsx` 替身。
