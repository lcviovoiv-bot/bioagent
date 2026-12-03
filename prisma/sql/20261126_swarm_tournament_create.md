# 20261126 Swarm 锦标赛两张表（新建）

对应 `prisma/sql/20261126_swarm_tournament_create.sql`，执行方式同上，
幂等；新表一律新增文件，不改已上产机的迁移。

## 表

```sql
SwarmIdea(id, swarmRunId, round, proposerMemberId?, parentIdeaId?, revision,
          text, status, createdAt)
  INDEX(swarmRunId, round)、INDEX(swarmRunId, status)
  FOREIGN KEY swarmRunId -> SwarmRun(id) ON DELETE CASCADE

SwarmComparison(id, swarmRunId, aId, bId, winner, rationale, judgeMemberId?, createdAt)
  INDEX(swarmRunId)、INDEX(swarmRunId, aId)、INDEX(swarmRunId, bId)
  FOREIGN KEY swarmRunId -> SwarmRun(id) ON DELETE CASCADE
```

## 为什么修订是「新行」不是「改 text」

上游案例 C 的 33 条路径里有 8 条是修订后的。如果原地覆盖文本，最后只剩下「第 3 版」，
而第 3 版赢的是**相对第 2 版的批评**——批评的对象没了，比较账本就无法复核。
所以 `revision` 递增、`parentIdeaId` 串成链，旧版本一行不动。

## `aId` / `bId` 为什么不挂外键

比较双方来自 `SwarmIdea`，但同一行可能被后来的修订取代、甚至被 rule 判 `dropped` 后清理。
把外键挂上去会让「删一条被淘汰的假设」需要先删光所有提到它的比较——账本反而先坏了。
账本的完整性靠写入侧保证（比较时双方必须属于同一个 `swarmRunId`），查询侧按
`(swarmRunId, aId)` / `(swarmRunId, bId)` 两个索引取，不依赖级联。

## 与 R3 的关系

这三条索引是「没有账本不许叫 Elo」的落地支撑：`count(*) where swarmRunId=?` 就是 UI 上
「已比较 N 次」的来源，`rationale` 与 `judgeMemberId` 保证每次比较可追溯。
