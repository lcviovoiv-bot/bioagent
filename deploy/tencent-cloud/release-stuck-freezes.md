# 解冻遗留积分

SKU 编排（`src/lib/hpc/orchestration.ts`，`biogenius-v1` / chainSteps）会把 Job 标成 `completed` 或 `failed`，但不调用 `settleBill` / `forfeitBill`。积分留在 `UserWallet.frozenFen`。只有取消会解开。这个脚本补上那一次结算，用的就是现有原语：

- `completed`：`settleBill`。实扣 `min(computeFen + tokenFen, frozenFen)`，其余退回可用。不补写流水线标价（编排路径没有记过）。
- `failed` / `cancelled` / `paused_forfeit` / `abandoned`：`forfeitBill`，`actualFen=0`，整笔冻结退回。
- `--include-orphaned`：SKU 轨已经下线之后，把仍停在 `queued`/`running` 等、适配器是 `biogenius` 或 `biogenius-v1` 或 `workflowMeta.orchestration` 的作业当成遗留，整笔解冻，并把作业标成 `failed`（`stuck_freeze_released`）。普通仍在跑的天河作业不动。

跳过：`billingAuthority=control`（钱在 Go 账本）、`usage`（Biomni 用量账单，`frozenFen` 为 0，不进钱包冻结）、`agent-runtime`（走运行时关闭协议，不在这里动）。

默认是 dry-run，不写库。幂等：已结算或已罚没的账单不会再被选中，重跑 apply 是空操作。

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
