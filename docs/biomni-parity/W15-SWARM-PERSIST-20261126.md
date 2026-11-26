# W15：Swarm 持久化归属裁决（2026-11-26）

> 问题：`sw/s3-swarm`（会话四字段）与 `#713`（`SwarmRun`/`SwarmMember`/`SwarmRound` 三表）
> 是两套持久化，S2 执行器动工前必须定留哪套。
> 结论：**身份留会话树，三表降级为调度账本**。依据全部来自可复算的上游报文，
> 不是设计偏好。落地分两步：本轮只钉住「谁来当身份」，S2.1 才把执行器改成真的建子会话。

## 一、上游到底把 Swarm 存在哪（证据）

| # | 事实 | 来源 | 判据 |
|---|---|---|---|
| E1 | 执行树节点是**会话**，不是成员实体 | `/v2/agent/{sid}/child-tree` 报文 | 节点字段 `{session_id, session_name, task_name, session_status, parent_session_id, root_session_id, descendant_count, swarm_plan}` —— 主键是 `session_id` |
| E2 | 计划是**文件**，不是表 | 回放产物 `execution_trace/SWARM.json` = `{tasks:[…]}`，与 API `swarm_plan` 同构 | 同一份计划既出现在 trace 文件里，又挂在 `/swarm/tree` 的 `swarm_plan` 字段上；没有写计划的端点 |
| E3 | 轮次是**同父兄弟批 + `builds_on` 边**，不是 round 表 | 回放 r2：50 个节点 `parent_session_id` 只有一个值（全 depth0），`builds_on` 全指向前一轮节点 | 轮次的拓扑是依赖边，不是父子层级 |
| E4 | `isSwarm` 只看会话自身三个信号 | 前端 `isSwarm = agent_swarm===true \|\| parent_session_id \|\| descendant_count>0` | 没有「去查 swarm 表」这一步 |
| E5 | 计划批准是会话状态机事件 | 哨兵原话 "Start no child tasks until I approve the plan" | 批准前不建子会话 |

E1+E4 直接给出结论：**「子任务也是普通 session」，上游不存在 SwarmMember 这张身份表。**

## 二、裁决

| 层 | 上游 | 我方保留 | 理由 |
|---|---|---|---|
| 身份 / 树 | 会话 + `parent_session_id` / `root_session_id` / `descendant_count` / `agent_swarm` | `Conversation` 四字段（`sw/s3-swarm`） | 与 child-tree、`/swarm/tree`、分享回放的报文形状一一对应；成员要能开、能读、能共享，只能是真的会话 |
| 计划 | 文件 `execution_trace/SWARM.json` + `swarm_plan` 字段 | `SwarmRun.planJson`（缓存）+ 会话产物文件 | 批准要 409 对版本号，JSON 落库才可原子比对；文件仍是回放真相 |
| 成员调度 | 子会话状态 | `SwarmMember.conversationId`（唯一，**暂可空**） | 租约、CAS 领取、预算消耗是调度私有状态，不该塞进用户可见的会话行；但每一行最终必须钉在一个真实子会话上 |
| 轮次 | `builds_on` 边 | `SwarmRound`（只记选优账：指标、胜者、理由） | S3 选优要有可复算的账本；但树形不来自 `round` 列 |

**为什么不是「删掉三表」**：删掉后 S2 的 CAS 领取、租约回收、预算扣减无处可落，只能塞进
`Conversation` 或内存，前者污染用户视角、后者多 worker 必丢。账本可以留，
但必须满足一条硬约束：**成员行能通过 `conversationId` 反查到会话，反过来也唯一**。

**为什么不是「只留三表」**：`child-tree` / `/swarm/tree` 的 `session_id` 就无处可指；
成员无法打开、无法写入消息、无法分享，等于把上游的「成员即会话」改成「成员是影子」。

## 三、第一轮改了什么（裁决当天，只改到不破坏已合并执行器为止）

已经合并的 S2 执行器（#716/#717，`prisma-store.ts`）是**只写账本**的形态：
`swarmMember.create()` 不建会话，`finish()` 直接把产出写进 `resultText` / `traceJson`。
如果本轮就把 `conversationId` 设成必填并删掉这两列，S2 会在运行时直接炸。

所以本轮只做**不破坏已合并执行器的部分**，把「成员即会话」钉成下一步的硬约束：

1. `prisma/schema.prisma`
   - `SwarmRun.conversationId` → `String? @unique`（一次 swarm 钉在一个根会话上）
   - `SwarmMember.conversationId` → 新增 `String? @unique`（一个子会话只能对应一行成员）
   - `resultText` / `traceJson` **保留**，但注释改为「调度缓存，不是事实源」，S2.1 删
2. `prisma/sql/20261125_swarm_runtime_create.sql` 同步（**未上产线，直接改**）：
   加 `conversationId` 列 + 两条唯一索引，其余不变
3. 新增 `prisma/sql/20261126_conversation_swarm_indexes_create.sql`
   - `Conversation.parentSessionId` / `rootSessionId` 两条索引
   - 原因：四列是 `*_additive.sql`（只收 `ALTER TABLE ADD COLUMN`），索引只能走 create 模式；
     生产库 `BIOMNI_SKIP_DB_PUSH=1`，不建这个文件产机永远没有索引，child-tree 会全表扫
4. `tests/swarm-schema.test.ts`
   - 断言 `SwarmMember.conversationId` 唯一（第一轮可空；第二轮已改必填，见 §五）
   - 断言一个子会话只能对应一行成员（唯一键真拦）
   - 断言索引文件只含两条 `CREATE INDEX IF NOT EXISTS`、名字照 Prisma 生成物、连跑两遍幂等
5. `docs/biomni-parity/ALIGN-SWARM-20261125.md` §三 顶部写 R4 裁决，模型块同步

## 四、验证

**DDL 与 schema 等价（最强判据）**：在新库上 `prisma db push` 建全量 → 删掉三表与两条索引 →
用 `prisma/sql` 的 create 文件重建（连跑两遍）→ 再 `db push`：

```text
applied 10 statements from prisma/sql/20261125_swarm_runtime_create.sql
applied 2 statements from prisma/sql/20261126_conversation_swarm_indexes_create.sql
second pass ok
tables: SwarmMember,SwarmRound,SwarmRun
indexes: SwarmMember_conversationId_key,SwarmRun_conversationId_key
=== 第二次 push 判等价 ===
The database is already in sync with the Prisma schema.
```

**测试**：`tests/swarm-schema.test.ts` 5/5、`tests/conversation-swarm.test.ts` 7/7。

## 五、S2.1 已落地（2026-11-26 第二轮）：成员就是会话

第一轮列的必做项，逐条落到这里。核心判据只有一句：**`child-tree` 不再对真实数据恒为空树**。

| 必做项 | 落点 | 结果 |
|---|---|---|
| 派发时建子会话 | `prisma-store.ts::insertMembers` | 每个成员实例一个 `Conversation`，与成员行**同一事务** |
| `conversationId` 改必填 | `schema.prisma` + create SQL | `String @unique`（去掉 `?`） |
| 结果写子会话 | `finish()` + `member-session.ts` | 答案 = 子会话一条 `role="assistant"` 消息，`payload.source="swarm_member"` |
| 删 `resultText` / `traceJson` | `schema.prisma` + create SQL | 两列已删；账本只留 `errorCode` |
| `descendantCount` 由执行器维护 | `insertMembers` | 每建一个成员对根 `+1`（树是平的，等于子会话数） |
| `task_name` 取 `nodeName` | `child-tree` 路由 | 查 `SwarmMember.nodeName`，普通子会话回退标题 |

**三个具体决定（都不是随手写的）**

1. **子会话 `agentSwarm = false`，不是 true。** `agent_swarm` 在上游语义里是「这是一次 swarm 的起点」
   （前端 `isSwarm = agent_swarm || parent_session_id || descendant_count>0`）。成员靠 `parentSessionId`
   读成 swarm 成员，若再标 true，视图层会把它当成另一个根。测试固定了这条。
2. **`jobId` 从父会话继承。** `defaultResolveBillingTarget` 顺着 `conversation.jobId` 找 `TaskBill`；
   漏了它，成员会在**领取之后**逐个以 `billing_unavailable` 失败——最贵的失败方式。`jobId` 在事务内读父会话，
   不用调用方传。测试断言子会话 `jobId` 等于父的。
3. **答案带判别标记，不是「最后一条消息」。** 读结果只认 `payload.source === "swarm_member"`；
   以后往子会话里写合成笔记或用户追问，不会被当成成员的答案去参与选优（`score` 从 trace 里取）。

**生命周期闭环（建了会话就必须能删）**

`parentSessionId` / `rootSessionId` 是普通列、**没有外键**，所以删线程不会级联。漏掉的后果不是「脏数据」
而是**不可见**：侧栏与搜索都要求 `parentSessionId: null`，孤儿成员会话再也列不出来，一个 60 成员的运行
连同它的几百条消息会从产品里消失、却永远留在盘上。因此：

- `deleteMemberSessions(tx, rootId, userId)`（`member-session.ts`）随线程删除同事务执行：删子会话
  （消息随 `Conversation` 级联）→ 删 `SwarmRun`（`SwarmMember`/`SwarmRound` 随外键级联）。
- 删除闸加一条：该会话的 swarm 未到终态（`done|error|cancelled`）时 **409 拒删**，
  否则在跑的成员会把答案写进一个已经不存在的会话。
- 侧栏与搜索加 `parentSessionId: null`：成员是会话，但不是**线程**，60 个成员不该挤满侧栏。

**与 S4/S5/S6 并入时的语义冲突（不是文本冲突）**

S4 的报告面在 `prisma-store.ts` 加了 `listAllMembers`，它把 `resultText` / `traceJson` 直接从成员行
`select` 出来；S5 的 `tournament-run.ts` 又给合成成员补了 `conversationId: ""`。删列之后这三处都得改：
`listAllMembers` 与 `listMembers` 走同一条路（先查会话、再一次性取消息），`SwarmMemberRecord` 显式
带上 `conversationId`（合成成员的为空串——批评者/裁决者没有计划节点，也就没有会话）。
**只按文本解冲突会留下「测试全绿、上线即 `no such column`」**，因为 S4 的用例走的是同一份 store。

**没有做的（诚实边界）**

- **成员产物文件没有迁**：`finish()` 只写消息与 trace，没有像上游那样把产物落到 `swarm-workspace`。
  S2 的 runner 本来就没产出文件，这一步要等 S4 报告面把文件通道定下来再做，不在本轮冒充已完成。
- **`descendantCount` 只加不减**：成员会话随线程一起删，根也一起没了，没有「-1」的时机。
  真要支持「删单个成员」再补，那天必须同时改这里的 `deleteMemberSessions`。

## 六、验证（S2.1）

**DDL 与 schema 等价**（新库 `db push` → 删三表 → create SQL 重建 → 再 `db push`）：

```text
applied 10 statements from prisma/sql/20261125_swarm_runtime_create.sql
tables: SwarmRun,SwarmMember,SwarmRound
=== 第二次 push 判等价 ===
The database is already in sync with the Prisma schema.
```

这条判据同时锁住了「`conversationId NOT NULL`」与「`resultText`/`traceJson` 已删」——SQL 少写一个 `NOT NULL`
或忘了删列，第二次 push 就会报 drift。

**测试**：`tests/swarm-pump.test.ts` 新增/改写四个用例——派发建子会话（含 `jobId` 继承、`agentSwarm=false`、
根 `descendantCount=3`）、无根会话 409、`child-tree` 真出树、删线程带走子会话与账本；
`tests/swarm-schema.test.ts` 断言成员列必填且两列已不存在。

## 七、诚实边界

- **看不到上游内部库**。E1–E5 全是 API/前端/回放产物层面的证据。上游服务端是否另有一张
  调度表（worker 领取、租约）**不可观测**，所以我方账本不算「违背上游」，只是「不声称对齐」。
- `leaseToken` / `budgetFen` 这类字段在上游报文里**没有对应物**，是我方为多 worker 安全与成本闸
  自加的；它们不进入任何对外响应。
- 上游 `/swarm/tree` 一次返回整棵树，我方 `child-tree` 一次只回一层（`MAX_CHILDREN=200`）。
- 上游 `task_name` 与我方 `nodeName` 是否同源**未确证**。
- **128 条覆盖账本没有 swarm 面**：`child-tree` / `task-channel` / `swarm-workspace` / `children` /
  `forks` / `/swarm/tree` 是 11-25 才取证的端点，不在那份分母里。所以本轮改动**不影响**
  `40/39/12/37` 计数，也意味着「128 条全覆盖」不能读成「swarm 也已对齐」。要不要把 swarm 面
  并进账本（会改分母与自检不变量），等 S2.1 落地、端点集合稳定后再一次性做。
