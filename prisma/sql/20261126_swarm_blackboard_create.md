# 20261126 Swarm 黑板与 steering 两张表（新建）

对应 `prisma/sql/20261126_swarm_blackboard_create.sql`，由
`deploy/tencent-cloud/ensure-sqlite-additive.sh` 的 create 模式
（`*_create.sql`，只接受 `CREATE ... IF NOT EXISTS`）执行，幂等。

## 表

```sql
SwarmNote(id, swarmRunId, round, memberId?, kind, key, text, createdAt)
  INDEX(swarmRunId, key)、INDEX(swarmRunId, round)
  FOREIGN KEY swarmRunId -> SwarmRun(id) ON DELETE CASCADE

SwarmSteer(id, swarmRunId, userId, text, appliedRound, createdAt)
  INDEX(swarmRunId, appliedRound)
  FOREIGN KEY swarmRunId -> SwarmRun(id) ON DELETE CASCADE
```

## 为什么要分开两份文件

`20261125_swarm_runtime_create.sql` 已经上过产机。改一个跑过的迁移文件，等于让
「同一份脚本在两种库上得到两种结果」——产机是建过表的（CREATE IF NOT EXISTS 静默跳过），
新库才吃到改动。所以新表一律新增文件，顺序仍是**先发版、再跑迁移**。

## 为什么 `key` 允许为空串

黑板不只放具名实体：`kind=finding` 的条目是「某支的判断」，没有 key 可挂。
把 `key` 设成可空会让每个查询都多一层 `IS NOT NULL` 判断，而空串天然不参与
`@@index([swarmRunId, key])` 的等值匹配，用它表达「非实体条目」更省事。

## 为什么 `appliedRound` 是写入时锁定

steering 的语义是「不打断当前轮，下一轮开工时读取」（合同 §四）。如果在读取时才算
「下一轮」，两条前后脚写下的 steer 可能被算进不同的轮，用户看到的顺序就不是他写的顺序。
写入时把目标轮次定下来，读取方只按 `appliedRound = round` 取，顺序稳定。
