# 解冻遗留积分

`syncJob` → `finalizeTerminalJob` → `closeJobBill` → `settleBill` 已经会结算被轮询到的编排作业。冻结留住，是因为没有人再调用 `syncJob`，或者对话计划经 `confirmA1ChatPlan` 预冻结之后运行时关闭没有发生。`lockChatPlan` 本身不冻结。

这个脚本补上那一次结算：

- `completed`：`settleBill`。实扣 `min(computeFen + tokenFen, frozenFen)`，其余退回可用。不补写流水线标价（编排路径没有记过）。
- `failed` / `cancelled` / `paused_forfeit` / `abandoned`：`forfeitBill`，`actualFen=0`，整笔冻结退回。
- `--include-orphaned`：SKU 轨已经下线、并且 worker 已停之后再用。它会把尚未启动、没有外部任务 ID 或租约的 `queued` SKU 作业整笔解冻，也会把从未启动的对话计划冻结走「未开始即取消」那条关闭（和 `POST /api/agent-runs/:id/cancel` 相同）。已经拿到 worker 租约、或状态是 `running` 的运行不动。
- 已经终态的 agent-runtime 运行沿用运行时关闭证据和钱包关闭协议。dry-run 标出这类账单，实际扣退金额由关闭证据确定。缺少关闭证据时，账单保留冻结并报告失败。

跳过 Go 账本账单（含账单字段或历史作业元数据标记）、Biomni 用量账单（`billingAuthority=usage`）和仍由 worker 执行的运行。

默认以 SQLite 只读模式打开现有文件，不触发 schema 更新。apply 在同一事务里复核账单归属、运行状态、租约和金额。幂等：已结算或已罚没的账单不会再被选中，重跑 apply 是空操作。

不要对生产库直接跑 apply。先备份。

生产库是 SQLite：`/opt/biogenius/app/prisma/dev.db`（`DATABASE_URL=file:./dev.db`，相对 `prisma/schema.prisma`）。

```bash
cd /opt/biogenius/app
ts=$(date +%Y%m%d-%H%M%S)
mkdir -p /opt/biogenius/backups
gzip -c prisma/dev.db > /opt/biogenius/backups/pre-release-freezes-${ts}.db.gz

# 只读清单：用户、作业、冻结分、将扣、将退
sudo -u biogenius env \
  BIOGENIUS_CONTROL_PROXY=0 \
  BIOGENIUS_LOCAL_WALLET=1 \
  DATABASE_URL="file:/opt/biogenius/app/prisma/dev.db" \
  npx tsx scripts/release-stuck-freezes.ts

# 确认清单后再写。SKU 轨已删除、队列里不会再有活作业时才加 --include-orphaned。
sudo -u biogenius env \
  BIOGENIUS_CONTROL_PROXY=0 \
  BIOGENIUS_LOCAL_WALLET=1 \
  DATABASE_URL="file:/opt/biogenius/app/prisma/dev.db" \
  npx tsx scripts/release-stuck-freezes.ts --apply
```

`BIOGENIUS_CONTROL_PROXY=0` 且 `BIOGENIUS_LOCAL_WALLET=1` 是必须的：生产进程默认把 Prisma 钱包当成只读镜像。这个脚本只动 SQLite 里的 `availableFen` / `frozenFen`。它不调用 Go。控制面账单会被列出来并跳过。

Biomni 用量路径不预冻结（`TaskBill.frozenFen=0`，`billingAuthority=usage`），所以不在这份清单里。用量记在订阅计量（`recordSubscriptionUsage`）上。
