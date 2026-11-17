# 20261117 删除 AnalysisPlan 存储（S4）

对应迁移：`prisma/sql/20261117_drop_analysis_plan.sql`

这一步是四步中的最后一步，前面三步已经在 `main` 上：

| 步骤 | 内容 | 状态 |
| --- | --- | --- |
| S1 | `POST /api/runs` 直提入口 | 已合并（#665） |
| S2 | 生产观察期 | 已完成（`AnalysisPlan` 零新增） |
| S3 | 删除 `/api/plans` 路由 / `PlanPane` / `plan-intent.ts`，聊天轮次直接起草到 run | 已合并（#666），已上生产 `2d6ae02eb` |
| S4 | 删除表本身与本层剩余读取方 | 本文 |

## 迁移会做什么

1. 把仍然停在 `waiting_for_approval` 的**旧 plan 绑定** run 置为 `cancelled`（`errorCode=plan_layer_removed`）。判定依据是 revision 1 的 `planJson` 里没有 `specId`——这类 run 在表删除后再也无法批准，留成悬挂行只会让审阅者踩空。spec 形态的待批 run 不受影响。
2. 重建 `Job` 表，去掉 `planId` 及其指向 `AnalysisPlan` 的外键。SQLite 不允许 `DROP COLUMN`（列参与外键），只能整表重建；`priority` 是生产上先于 schema 存在的列，原样带过来。
3. 重建前后必定取下再原样装回 `RuntimeFundingOrigin_binding` 触发器（它的 `WHEN` 子句读 `Job`）。`tests/drop-analysis-plan-migration.test.ts` 断言迁移里的触发器文本与 `20261102_runtime_funding_origin.sql` 一致，防止两处漂移。
4. `ALTER TABLE "AgentRun" DROP COLUMN "planId"`（无外键、无索引、无触发器引用）。
5. `DROP TABLE "AnalysisPlan"`。

## 应用方式

生产是 `BIOGENIUS_SKIP_DB_PUSH=1` 的自定义迁移模式，`prisma db push` 不会执行，必须手工应用：

```bash
# 1. 备份（发布流程已经做过 pre-deploy 备份，这里再确认一份）
sudo cp /opt/biogenius/app/prisma/dev.db /opt/biogenius/backups/pre-drop-analysis-plan-$(date +%Y%m%d-%H%M%S).db
sudo sqlite3 /opt/biogenius/app/prisma/dev.db "PRAGMA integrity_check;"

# 2. 应用（单次，重复执行会明确报错而不是半成功）
sudo sqlite3 /opt/biogenius/app/prisma/dev.db < prisma/sql/20261117_drop_analysis_plan.sql

# 3. 校验
sudo sqlite3 /opt/biogenius/app/prisma/dev.db \
  "SELECT name FROM sqlite_master WHERE name='AnalysisPlan';" \
  "SELECT COUNT(*) FROM pragma_table_info('Job') WHERE name='planId';" \
  "SELECT COUNT(*) FROM pragma_table_info('AgentRun') WHERE name='planId';" \
  "PRAGMA foreign_key_check;" \
  "PRAGMA integrity_check;" \
  "SELECT name FROM sqlite_master WHERE type='trigger' AND name='RuntimeFundingOrigin_binding';"
```

期望：第一条与第二条查询为空/`0`；`foreign_key_check` 无输出；`integrity_check` 返回 `ok`；触发器存在。

顺序建议：**先发新版（不再读写这些列）→ 再跑迁移**。反过来会让旧进程在新表上写入 `planId` 失败。

## 已在生产库副本上演练

用 2026-11-17 的生产库副本（`Job 27 / AgentRun 28 / TaskBill 27 / AnalysisPlan 30`）跑过完整脚本：

- `Job` 27 行逐行一致（含 `priority`），`AgentRun` 28、`TaskBill` 27 不变；
- `PRAGMA foreign_key_check` 0 行、`integrity_check = ok`；
- 外键恢复开启后插入新 `Job` 成功，Prisma 读写正常；
- `RuntimeFundingOrigin` 的伪造插入仍被 `funding_origin_binding` 拒绝；
- 唯一一条旧形态待批 run 被置为 `cancelled`，已完成的 run 未受影响。
