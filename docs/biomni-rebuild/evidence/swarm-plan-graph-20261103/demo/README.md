# 可跑的复刻 demo

把 `../src/` 下还原出来的模块直接当成库用起来，验证它们不只是"看起来像"，而是**真的能编译、能渲染、能通过断言**。

```bash
npm install
npm run verify     # 无浏览器，57 条断言（模型 + 布局 + 子图 + 消息内联 + 传输层 + i18n）
npm run typecheck  # 对 ../src 一起做类型检查，零错误
npm run dev        # http://localhost:5178
npm run build      # 产物在 dist/
```

`npm run verify` 会用 esbuild 把 `../src/*.ts` 打成 ESM 再在 Node 里跑，因此它同时充当**编译健全性检查**——还原代码里如果有悬空引用或写错的导出，这一步就会失败。

`src/i18n-shim.tsx` 不是自己编文案——它把 `../i18n/` 下三个文件合并：新增 31 键、旧图 4 键、以及**被新 UI 借用的 6 个既有键**。第三类最容易漏：只搬新键的话节点卡片会显示原始键名。有一条断言专门守这个。

`npm run typecheck` 是另一道闸：`tsconfig.json` 里用 `paths` 把 `react` / `reactflow` / `zod` / `dagre` / `next-intl` 钉到 `demo/node_modules`（`next-intl` 钉到 `src/i18n-shim.tsx`），所以**直接对 `../src` 做 `strict` 类型检查**也是零错误的。

## 它复刻了什么

| 环节 | 来源 | 状态 |
|---|---|---|
| `swarm_plan` schema + 连边 + 计数 | `../src/swarm-plan-model.ts`（模块 `11409`） | 逐函数还原 |
| dagre 布局、隐藏边、回环降级、stage 分块 | `../src/task-graph-layout.ts`（模块 `45422`） | 逐常量还原 |
| 节点/阶段卡片渲染 | `../src/task-graph-node.tsx`（模块 `66661`） | 逐分支还原 |
| 画布交互（搜索 / 筛选 / 聚焦 / 导出 / 详情栏） | `../src/task-graph-canvas.tsx`（模块 `38552`） | 逐分支还原 |
| 图例 | `../src/task-graph-legend.tsx`（模块 `19625`） | 逐条件还原 |
| 卡片 + 弹窗外壳 | `../src/swarm-plan-graph.tsx`（chunk `3211`） | 逐结构还原 |
| 子任务图：三路合并 + 扇出配对 | `../src/child-task-graph.ts`（模块 `35052`） | 逐分支还原 |
| 消息内联：swarm 围栏检测与降级 | `../src/markdown-swarm-block.ts`（模块 `39262`） | 逐分支还原 |
| 接口 + 重试 + 401 闩锁 | `../src/agent-api.ts`（模块 `63031` / `8933`） | 逐分支还原，依赖全部可注入 |

`src/App.tsx` 没有重新实现任何东西——它 `import { SwarmPlanGraph } from "../../src/swarm-plan-graph"`，渲染的就是还原产物本身。

## 界面

左上角两个 tab。

**Swarm plan** —— 左侧内联卡片（380px 画布）＋ 展开弹窗，右侧是解析结果与可编辑的 `swarm_plan` JSON。改 JSON 点「重新渲染」即可看到 schema 拒绝/接受的分界，把 `.strict()` 的威力直接演示出来。

**In chat** —— 模拟助手消息：一段 `swarm` 围栏代码块被换成图。点两个按钮切换「合法计划 / 非法计划」，能看到解析失败时退回代码块、原文仍可见——这是和任务视图不同的降级策略。

**Child tasks** —— 渲染 `buildChildTaskGraph()` 的输出。样本（`src/sample-tree.ts`）是专门构造来踩分支的：两个任务各 2 个 session 走后缀配对、第 3 个后缀配不上走轮转兜底、一个计划任务没有 session 出占位、一个 `completed` 的父节点带着在跑的子任务被提升回 `running`、还有一个嵌套子任务用来试折叠。

右上角 `Expand all` / `Collapse all` 对应线上的同一组按钮；默认状态是 `collapsedByDefault: true`，所以一开始只看得到一层。

截图见 `../evidence/images/`：

- `demo-inline-card.png` —— plan 图内联态，`fit` 生效、无 minimap、`panOnScroll` 关闭
- `demo-expanded-dialog.png` —— plan 图 85vh / 90vw 弹窗态，开启 minimap，stage 分组框可见
- `demo-child-tasks-collapsed.png` —— 子任务图默认一层，嵌套子任务被收掉
- `demo-child-tasks-expanded.png` —— 子任务图全展开，虚线卡片是 `plan:` 占位
- `demo-chat-inline.png` —— 消息内联，围栏换成图
- `demo-chat-fallback.png` —— 同一条消息，计划非法时退回代码块

## 与线上的一处有意偏离

`../src/task-graph-canvas.tsx` 里加了一段线上没有的逻辑：

```tsx
const nodesInitialized = useNodesInitialized();
useEffect(() => {
  if (!fit || !nodesInitialized) return;
  const frame = requestAnimationFrame(() => fitView({ padding: 0.1 }));
  return () => cancelAnimationFrame(frame);
}, [fit, nodesInitialized, fitView]);
```

线上是挂载时算一次 `fitView`，此时节点高度还没测量完（`nodeHeight()` 要等字体加载），首屏会偏。这里等 `useNodesInitialized()` 之后再补一次重排。代码里有注释标明。

## 已知的观感问题（不是 bug）

示例计划是 7 个 rank 的 LR 长链，`232px` 卡片 + `88px` rank 间距 ⇒ 内容宽约 `2350px`。在 1260px 的弹窗里 `fitView` 只能给到 `scale ≈ 0.54`，文字偏小，上下留白多。

这是**忠实行为**：线上同一份计划会得到同样的缩放。真实 swarm plan 通常扇出更宽（一个 task 下挂多个 step），宽高比更接近画布，观感会好很多。想看效果可以往 `src/sample-plan.ts` 的 `Cluster and annotate` 下多挂几个 `kind: "step"` 的兄弟节点。
