# Biomni Swarm 契约落地 · 第一刀（2026-11-25）

基线 `e2f55951`，分支 `sw/swarm`。**只做契约与只读面**：字段、迁移、入参透传、
child-tree 形状。执行器、plan 面、审批流、预算一律不做（见「本轮明确没做」）。

证据来源：
- 深挖：`docs/biomni-parity/DEEP-DIVE-20261125-swarm.md`
- 抓取语料：`E:/work/ref-deep-20261125/{chunks,chunks_lazy}`（169 个 js）
- 本轮复现脚本与结论：`E:/work/ref-swarm-20261125/scripts/find-swarm-fence.js`、
  `E:/work/ref-swarm-20261125/out/{find-swarm-fence.json,FENCE-EXTRACTION-EVIDENCE.md}`

---

## 一、```swarm 提取点：已命中（不是 `case "swarm"`）

**判定点**：`chunks/__next_static_chunks_3191-80639f8f2ff7567b.js`，webpack 模块
`30139`（markdown 渲染器），绝对偏移 `15382`：

```js
code: e => {
  let { className: t, children: n } = e,
      o = /language-(\w+)/.exec(t || ""),
      l = o ? o[1] : "",
      c = String(n).includes("\n");
  if (!l && !c) return <code className="...inline...">{n}</code>;
  let u = String(n).replace(/\n$/, "");
  return l === f.Iu && (0, f.p3)(u)        // f.Iu === "swarm"; p3 === parsePlan
    ? <Suspense fallback={<z>{u}</z>}><S source={u} /></Suspense>
    : l ? <Prism language={l} …/> : <code>{u}</code>;
}
```

- `f` = 模块 `46293`（plan schema）。导出：`Iu="swarm"`、`p3=parsePlan`（`JSON.parse`
  → `safeParse`）、`Fs=parsePlanValue`、`Ku="__plan_root__"`、`IA=planToEdges`、
  `V3=countByTask`、`i6=totalTaskCount`。
- `S` = `lazy(() => Promise.all([…n.e(8395)]).then(n.bind(n,12592)))`，即
  `chunks_lazy/static_chunks_8395.816eb972e2f84eae.js` 的 plan 图卡
  （`data-testid="swarm-plan-graph"`）。
- **为什么上一轮零命中**：判定用的是模块常量比较 `l === f.Iu`，字面量 `"swarm"`
  只在模块 46293 的定义处出现一次；`case "swarm"` / `lang === "swarm"` 在全语料
  确实不存在（已列入排除清单）。
- 第二条 plan 来源：`chunks/3852` 的任务树视图 `plan:(0,nX.Fs)(u.swarm_plan)`，
  即 child-tree 节点上服务端已解析好的 `swarm_plan`。**不是**"整块不渲染"：
  围栏语言是 swarm 但 parsePlan 失败时，回落到普通 Prism 代码块（原始 JSON 可见）；
  只有外层 `<pre>` 包装在 `className==="language-swarm" && parsePlan(ok)` 时被抑制
  （`chunks/3191` 偏移 `16765`）。
- 哨兵：模块 `84755`（`chunks/7008` 偏移 `61792`）三条文案；`IN` 注入、`sg`
  剥离并返回 `{text,swarm}`、`Am` = `isSwarm`（`agent_swarm===true ||
  parent_session_id || (descendant_count ?? child_count ?? 0) > 0`）。

复现：`node E:/work/ref-swarm-20261125/scripts/find-swarm-fence.js`（169 文件，
输出 216 处 `swarm` 字面量命中 + 1 处围栏分发点 + 1 处 plan schema 模块）。

---

## 二、本轮做了什么

### 1. 数据模型（`prisma/schema.prisma` · `Conversation`）

| 字段 | 类型 | 默认 | 语义 |
|---|---|---|---|
| `agentSwarm` | `Boolean` | `false` | 会话级的 swarm 开关；普通会话恒 false |
| `parentSessionId` | `String?` | `NULL` | 父会话；NULL = 根 |
| `rootSessionId` | `String?` | `NULL` | 整棵树的根；NULL = 自己就是根 / 不属于 swarm |
| `descendantCount` | `Int` | `0` | 后代计数；本轮无写入方 |

索引：`@@index([parentSessionId])`、`@@index([rootSessionId])`。
没有 swarm 实体表、没有 child-task 表、没有 join 表 —— 与上游一致：子任务就是会话。

### 2. 迁移（additive，不重建表）

- `prisma/sql/20261125_conversation_swarm_additive.sql`：四条 `ADD COLUMN`，
  带 `-- column Conversation.<x>` 标记，由 `ensure-sqlite-additive.sh` 自动收集。
- `prisma/sql/20261125_conversation_swarm_additive.md`：形态解释、幂等、回滚。
- **门禁适配（必须记账）**：执行器原先只接受 `TEXT` / `DATETIME` / `BOOLEAN`，
  计数列需要 `INTEGER NOT NULL DEFAULT 0`。本轮同时扩了两处，且**只加了常量 0**：
  - `deploy/tencent-cloud/ensure-sqlite-additive.sh`：新增一条精确匹配分支；
  - `src/lib/sqlite-additive.ts`：`ALTER_LINE` 允许 `INTEGER|BOOLEAN` 与
    `DEFAULT 0|1`。测试沿用既有做法（内置迁移 + 本文件拼接，在内存 SQLite 上跑两遍）。
- Conversation 没有 bootstrap DDL（Prisma 管理），因此不存在"bootstrap 声明已删列"的冲突。

### 3. 入参透传（仅 true 才带/落库）

- `src/lib/conversations/swarm.ts` → `parseAgentSwarm(snake, camel)`：只接受 boolean
  或缺失；缺失 = false；`"true"`/`1`/`null` → `400 invalid_agent_swarm`（与上游
  `===!0` 的严格比较同口径）。同时接受 `agent_swarm`（上游 wire 名）与
  `agentSwarm`（仓库 camelCase），两者都在时以 `agent_swarm` 为准。
- `POST /api/chat` 与 `POST /api/chat/stream`：解析后仅在 `value === true` 时向引擎
  传 `agentSwarm: true`。
- `runZhisheng`（`src/lib/agent/engine.ts`）：**只在新建会话**时写
  `...(input.agentSwarm === true ? { agentSwarm: true } : {})`；false/缺失不写这个键。
  已存在的会话不改开关（中途切换需要执行器与预算，见「没做」）。
- 公开 API 的建会话路径（`/api/v1/experimental/tasks`）**未接**（见「未做」）。

### 4. 只读 child-tree

`GET /api/conversations/[id]/child-tree`（`src/app/api/conversations/[id]/child-tree/route.ts`）

- 鉴权：`requireLinkedUser` → 无会话 cookie 一律 401；`resolveConversationAccess`
  覆盖 owner + 共享项目成员（editor/viewer 可读，与"成员能读对话内容"同一口径）；
  missing / forbidden 同答 `404 conversation_not_found`（不泄露存在性）。
- 数据：根状态取该会话最近一次 `AgentRun.status`；子节点取
  `Conversation.parentSessionId = id`（同归属人，最多 200 个），每个子会话的
  状态取它最近一次 run（两次查询，不做 N+1）。
- 响应样例（本轮真实数据面：执行器未接，`nodes` 为空）：

```json
{ "session_status": "pending", "nodes": [] }
```

有子会话时的单节点形状（字段名沿用上游 snake_case）：

```json
{
  "session_id": "c2",
  "session_name": "子任务标题",
  "task_name": "子任务标题",
  "session_status": "completed",
  "parent_session_id": "c1",
  "root_session_id": "c1",
  "descendant_count": 0,
  "swarm_plan": null
}
```

状态映射（`sessionStatusOf`）：`queued→queued`、`running/approving/execution_unknown→running`、
`waiting_for_approval→awaiting_input`、`completed→completed`、`failed→error`、
`cancelling/cancelled→cancelled`、**未知 → `pending`（不猜）**。没有 run 的纯对话
线程是 `pending`，不是 `completed`。

`swarm_plan` 恒为 `null`：上游前端 `parsePlan(null)` 返回 `null`，图卡不渲染、不报错。

---

## 三、本轮明确没做

| 项 | 原因 / 边界 |
|---|---|
| plan-mode UI（Run options 的 Swarm 开关、plan 图卡、批准按钮） | 纯前端面，先把契约落稳；没有执行器时打开开关只会得到空壳 |
| swarm 执行器（lead 拆活、并发派发、`manage_biomnis`、child 会话创建） | 真正的成本在调度与共享状态；且它才负责写 `parentSessionId`/`descendantCount` |
| 审批流（plan 批准、agent 数/轮数确定、`EnterPlanMode` 哨兵接线） | 依赖 plan 生成与预算；本轮只保留字段 |
| 蜂群预算（token/credits 分摊、并发上限 10、1000 agents 上限） | 涉及账本与计费链，需单独评审 |
| `task-channel`（10s 轮询）与 `swarm-workspace` | 同属只读面但各是独立契约，留到第二刀 |
| 公开 API 创建会话带 `agent_swarm` | 本轮只覆盖 UI 的 `/api/chat` 与 `/api/chat/stream` |
| 已存在会话中途开启 swarm | 上游开关在已有 swarm 任务时禁用；中途切换需要执行器语义，先不做 |
| 分享/回放路径（`/v2/public/replays/{token}/swarm/...`） | 只读端点只挂会话侧，回放同形留第二刀 |
| `child_count` 回退字段 | 只在新代码里作为**读兼容**保留（`isSwarmSession`），不落列 |

## 四、下一刀的边界（建议）

1. **执行器最小闭环**：lead 生成 plan（复用 `parsePlan` 契约）→ 用户批准 →
   创建 child `Conversation`（写 `parentSessionId` / `rootSessionId`，增量维护
   `descendantCount`）→ 并发上限 10。只有这一步才会让 `nodes` 非空。
2. **plan 面**：把 ```swarm 围栏的提取语义（`l===language` + `parsePlan`）与哨兵
   注入/剥离移到前端；服务端只存 `swarm_plan`。
3. `task-channel` + `swarm-workspace` 两个只读端点。
4. 预算与并发门：`agent-swarm` flag、`preferences.agent_swarm_enabled`、
   `pricing_tier !== "free"` 三层 gate 的落点（本轮未接任何 gate）。

## 五、验证

```bash
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/conversation-swarm.test.ts
```

覆盖：schema 默认值/索引、迁移幂等与老行默认值、`parseAgentSwarm` 严格性、
child-tree 形状/状态映射/未登录 401/只读、engine 只在 true 时写库、两条聊天路由透传。

> 说明：仓库测试栈是 `node:test` + `tsx`（`package.json` 的 `test` 脚本），
> **没有 vitest 依赖**。本轮按仓库惯例写 `node:test`，用定向命令跑，不跑全量。

## 六、未验证清单（不要当成已验证）

- Prisma Client 未在本 worktree 重新生成（`npm run build` 被禁止）。新字段在
  `prisma generate` 之后才进入类型；本轮 TS 文件没有跑 `tsc`。
- 生产 SQLite 上未执行迁移；只在内置 TS 执行器 + 内存 SQLite 上验证了幂等。
  `ensure-sqlite-additive.sh` 的改动**没有**在真实 shell + sqlite3 上跑过。
- child-tree 未在真实数据（有子会话）上验证：没有写入方，`nodes` 恒为空；
  "每个子会话取最近一次 run"的分支只有单元逻辑，没有端到端样本。
- 前端没有改：浏览器里既没有 Swarm 开关，也没有调用 `/child-tree` 的地方；
  该端点目前只有测试与外部调用者。
- 三层 gate（flag / preference / pricing tier）一个都没接。
- 共享会话（editor/viewer）读 child-tree 的权限语义按 `resolveConversationAccess`
  推断，未有共享任务样本验证。

---

## 七、缺口账本对账（合并用，勿在本文件外改账本）

`docs/biomni-parity/CAPABILITY-GAPS-20261124.md` 是四个分支共用的账本，本分支
**不直接修改**。下表交 team-lead 合并时并入（口径：原判定 §61「新增缺口
（2026-11-25，化学能力 / Swarm 轮）」第 SW-1 行）。

| 缺口 ID | 原判定 | 新判定 | 依据 |
| --- | --- | --- | --- |
| SW-1 | 零实现 | **契约面已落地，执行面仍零**：会话四字段 + additive 迁移 + `agent_swarm` 入参（仅 true 落库）+ 只读 `child-tree`；plan 面、执行器、审批流、预算、`task-channel`、`swarm-workspace`、回放路径、三层 gate 仍未做 | 本文件 §2–§4；提交 `258f2098`；`tests/conversation-swarm.test.ts` 7/7；提取点证据 `E:/work/ref-swarm-20261125/out/FENCE-EXTRACTION-EVIDENCE.md` |

备注（供并账时写进 SW-1 后续行）：SW-1 的「大」没有变。本轮只把「零实现」拆成
「契约已定、执行未做」，**不能**据此把 SW-1 标成已完成或标成中/小；真正的工作量
（并发调度、共享状态、预算）一项未动。

## 八、对 v2（`DEEP-DIVE-20261125-swarm.md`）的更正

该文件是上一轮的定稿证据，本分支**不修改它**；以下三处以本轮语料复核为准：

1. **§2.5 的代码引用不精确**。原文写作
   `p({source}) { const plan = parsePlan(source); return plan ? <PlanGraph/> : null }`，
   并称"从消息 source 解析出 plan"。实际调用点在 markdown 渲染器的 `code` 覆盖里
   （`chunks/3191` 模块 `30139` @15382）：先 `l === f.Iu`（`f.Iu === "swarm"`）判语言，
   再 `parsePlan`，命中才懒加载 `chunks_lazy/8395`（模块 `12592`）。`p({source})` 里
   的 `source` 是**围栏内容**，不是整条消息 source。
2. **"失败整块不渲染"不准确**。围栏语言是 `swarm` 但 `parsePlan` 失败时，会回落到
   普通 Prism 代码块（原始 JSON 对用户可见）；只有外层 `<pre>` 包装被抑制
   （`chunks/3191` @16765：`className==="language-swarm" && parsePlan(child)!==null`）。
3. **`isSwarm` 少了 `child_count` 回退**。全量：`agent_swarm===true ||
   parent_session_id || (descendant_count ?? child_count ?? 0) > 0`
   （`chunks/7008` 模块 `84755` @61792）；同模块还导出 swarm 根会话推导
   `root_session_id ? {root_session_id, root_session_name} : descendant_count>0 ? 自身 : null`。

另补充一条 v2 没记的事实：plan 有**两个来源**——消息里的 ```swarm 围栏（前端
`parsePlan`），以及 child-tree 节点上的 `swarm_plan` 字段（服务端已解析，
`chunks/3852` 的 `(0,nX.Fs)(u.swarm_plan)`）。做执行器时后者才是任务树的主路径。

