# 20261125 Swarm 编排三张表（新建）

对应 `prisma/sql/20261125_swarm_runtime_create.sql`，由
`deploy/tencent-cloud/ensure-sqlite-additive.sh` 的 create 模式
（`*_create.sql`，只接受 `CREATE ... IF NOT EXISTS`）执行，幂等。

## 表

```sql
SwarmRun(id, userId, projectId, conversationId?, parentRunId, status, goal,
         scopeJson, planJson, planRevision, approvedAt?, maxAgents, concurrency,
         maxRounds, round, repeatIf, budgetJson, consumedJson, summaryFileId?,
         errorCode, createdAt, startedAt?, endedAt?)
  UNIQUE(conversationId)
  INDEX(userId, status)、INDEX(parentRunId)

SwarmMember(id, swarmRunId, conversationId, userId, nodeName, ordinal, suffix,
            role, round, status, inputJson, errorCode, budgetFen, consumedFen,
            leaseToken?, leaseUntil?, startedAt?, finishedAt?)
  UNIQUE(conversationId)
  UNIQUE(swarmRunId, nodeName, ordinal, round)
  INDEX(swarmRunId, status)
  FOREIGN KEY swarmRunId -> SwarmRun(id) ON DELETE CASCADE

SwarmRound(id, swarmRunId, index, status, metricJson, bestMemberId?, note,
           startedAt, endedAt?)
  UNIQUE(swarmRunId, index)
  FOREIGN KEY swarmRunId -> SwarmRun(id) ON DELETE CASCADE
```

## 与上游身份模型的边界（2026-11-26 裁决）

上游没有 swarm 实体：`/swarm/tree` 的节点形状是
`{session_id, session_name, task_name, session_status, parent_session_id, root_session_id, descendant_count, swarm_plan}`，
成员就是普通 session；计划是文件 `execution_trace/SWARM.json`，不是表；轮次是同一父会话下的兄弟批
加 `builds_on` 边（回放 r2：50 个节点全 depth0，`builds_on` 指向前一轮节点），没有 round 表。

所以这三张表**只做调度账本，不做身份**：

- `SwarmRun.conversationId` 指向根会话、`SwarmMember.conversationId` 指向子会话，两者唯一。
  成员列**必填**（S2.1）：派发时在同一事务里建子会话，不存在「没有会话的成员」，
  所以 `child-tree` 走的是真实的 `parent_session_id` 链，不再是空树。
- 成员的产出**不在本表**：它是子会话的一条助手消息（`role = "assistant"`，
  `payload.source = "swarm_member"`，`payload.trace` 载着成员自报的 `score`）。S2 曾把产出写在
  `resultText` / `traceJson` 两列，那只是因为当时还没有会话可写；S2.1 迁走后两列已删。
  账本只留 `errorCode`：失败原因需要能单独查询，答案不需要第二份。
- `SwarmRound` 记的是 S3 选优的账（指标、胜者、决策理由），**不表达树形**；轮次的拓扑来自
  `builds_on` 边，不是 `round` 列。

## 为什么只有三张

施工合同 `docs/biomni-parity/ALIGN-SWARM-20261125.md` §三 一共定了七张，
这里只落 S1 要用的三张：`SwarmRun`（计划 + 成本承诺）、`SwarmMember`（成员与轮次实例）、
`SwarmRound`（每轮的指标与 best）。S1 的验收判据全部压在这三张上——
未批准不建成员、`planRevision` 不符 409、agent 数超配置上限 409、GET 只回自己的。

`SwarmNote`（共享黑板）、`SwarmSteer`（steering）在 S4，`SwarmIdea` / `SwarmComparison`
（锦标赛账本）在 S5。**它们此刻没有任何代码写，所以不建**：生产迁移是手工执行、
不可回滚的动作（`BIOMNI_SKIP_DB_PUSH=1`），为一张空表多跑一次迁移不划算。
各自那批落地时随代码一起上，届时仍是本文件同一种形态的 `*_create.sql`。

## 两处设计取舍

**`userId` 是普通列，不挂 `User` 外键。** 与 `AgentRun` / `SubagentTask.parentRunId` 同法
（`AgentRun.userId` 也没有 `@relation`）。理由：删用户不该级联带走研究记录——
研究记录是可回放资产，归属判定一律走 `SwarmRun.userId` 显式过滤。

**成员不复用 `SubagentTask`。** `MAX_SUBAGENTS_PER_RUN = 8`（`src/lib/agent/subagent.ts:24`）
是对话面的成本闸，swarm 的成本闸是批准时承诺的 `maxAgents`。塞进一张表会让 8 变成隐性上限，
把「申请 60 个 agent、批了 60 个、实际只跑 8 个」这种事故写进数据模型里。
复用只发生在执行接口（`SubagentRunner` 一次模型调用 + 计费、`appendSubagentTrace` 写轨迹），
调度、状态机、预算由 `SwarmRun` 自己拥有。

**`leaseToken` / `leaseUntil` 现在就建。** S2 的 `pump` 靠 CAS 把成员从 `queued` 改成 `running`，
两个 worker 不能抢同一条；但 CAS 只解决并发抢，解决不了进程猝死后成员永久卡在 `running`。
租约（与 `AgentRun.workerLeaseToken` 同义）是回收路径，先建列比事后加列少一次迁移。

## 与 `prisma db push` 的关系

生产库 `BIOMNI_SKIP_DB_PUSH=1`，这三张表只能由本文件建。为了不让两条路径分叉，
DDL 的列顺序、类型、`NOT NULL`、默认值、约束名、索引名全部照 `prisma db push` 的生成物写死，
并已实测：把这三张表从一份 `prisma db push` 建好的库里 DROP 掉、用本文件重建，
再跑 `prisma db push` **报 `The database is already in sync`**（no-op）。
`tests/swarm-schema.test.ts` 把这条对账固化下来——加字段忘了改 SQL，测试先红。

## 执行

```bash
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

顺序仍按既有约定：**先发版（代码里还没有任何路径写这三张表）→ 再跑本迁移**。
三张新表对既有表零改动，旧版本进程读不到它们也不会报错。

## 回滚

三张表此刻没有行，直接 `DROP TABLE "SwarmMember"; DROP TABLE "SwarmRound"; DROP TABLE "SwarmRun";`
（按子表先删）。一旦有真实 run，回滚方式改成停用接口（`/api/agent-runs/[id]/swarm/*` 返回 404），
表留着——成员轨迹是研究记录的一部分，不该因为功能下线被删。
