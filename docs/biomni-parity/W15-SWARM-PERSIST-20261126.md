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

## 三、本轮实际改了什么（以及为什么只改这么点）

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
   - 断言 `SwarmMember.conversationId` 唯一（当前可空，注释写明 S2.1 改必填）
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

## 五、S2.1 必做（本轮**没做**，写进合同不是写完就忘）

1. **派发时建子会话**：`insert()` 在同一事务里先建 `Conversation`
   （`parentSessionId` = 根会话、`rootSessionId` = 根的根、`agentSwarm=true`，`descendantCount` +1），
   再写成员行并填 `conversationId`；随后把该列改 `String @unique`（去掉 `?`）。
2. **结果写子会话**：`finish()` 把 `resultText` 写成子会话的助手消息 + 产物文件，
   `traceJson` 写进该会话的 trace；然后删这两列。
3. **`descendantCount` 由执行器维护**：建子会话 +1，删除/归档 -1（`isSwarm` 判据依赖它）。
4. **轮次拓扑用 `builds_on`**：`SwarmRound.index` 只用于选优与展示，不用它表达父子。
5. **回放要能复算**：`child-tree` 的 `task_name` 取 `SwarmMember.nodeName`；若「与上游同源」
   的判断被推翻，改取 `Conversation` 名称。

在此之前，`child-tree` 对真实数据**恒为空树**（没有代码写 `parentSessionId`），
这是当前唯一的对外可见差距，已在 `SPEC-20261125-swarm-slice1.md` 记录。

## 六、诚实边界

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
