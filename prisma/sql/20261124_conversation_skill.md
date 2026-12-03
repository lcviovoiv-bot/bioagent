# Conversation.skill（任务顶栏技能持久化）

## 作用

给 `Conversation` 加一列可空 `skill TEXT`，记住这个会话**发起时**选的技能 slug。

在此之前，任务页顶栏那只技能标签只有两个来源：URL query `?skill=`（服务端
`/workbench/t/[id]` 读出来传给 `ChatView`）和草稿页的内存 state（`draftSkill`）。
从会话记录里读不到，所以下面三条常见操作都会把标签弄丢：

- 刷新任务页（`/workbench/t/new` 跳转后不带 query 的情况）；
- 换标签页 / 复制链接重新打开；
- 从侧栏任务列表重新进入一个会话（`router.push("/workbench/t/<id>")` 不带 query）。

写库之后，`GET /api/chat?conversationId=` 和 `GET /api/conversations/[id]` 的
`conversation.skill` 会把值带回来，前端把它放在兜底链的第三位：

```
本轮消息流的 captured.skill → URL 的 topbarSkill → 会话持久值 → draftSkill
```

## 幂等性

- 只有一条 `ALTER TABLE "Conversation" ADD COLUMN "skill" TEXT;`，是纯 add 操作。
- SQLite 的 `ADD COLUMN` 不重写既有行；重复执行时执行器先用
  `pragma_table_info` 判断列是否已存在，存在就跳过（`ensure-sqlite-additive.sh`
  的 `-- column Table.column` 标记 + 幂等检查）。
- 不回填、不修改既有数据。没有技能的老会话 `skill` 保持 `NULL`，前端当作
  "没有标签"处理。

## 应用方式（生产）

`deploy/tencent-cloud/deploy.sh` 的 `prepare_release` 阶段会在**启动新版本之前**
调用执行器，且执行器自动收集 `prisma/sql/*_additive.sql`，所以正常走发布脚本
时不需要额外操作。手工/补跑时：

```bash
# 文件路径参数形式
bash deploy/tencent-cloud/ensure-sqlite-additive.sh /opt/biomni/app/prisma/dev.db

# 或者用 DATABASE_URL 解析（与线上 env 一致）
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh

# 只看会落到哪个文件
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh --resolve
```

单文件形式（只跑这一条）：

```bash
SQL_FILE=prisma/sql/20261124_conversation_skill_additive.sql \
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

**顺序要求**：这一列必须先于新代码生效。新代码的读路径（会话详情）会
`select skill`，列不存在时 Prisma 会直接报错，任务页读不出对话记录。可加列对
旧代码是不可见的，所以"先迁移、后启用新版本"是安全的；`deploy.sh` 的
prepare/activate 两段顺序已经满足这一点。

禁止用 `prisma db push` 代替：本仓库的 A1/Runtime 表由评审 SQL 建，`db push`
会想删掉它们。

## 回滚

回滚代码即可：旧代码不读这一列，留着无副作用。确实要清理列时（SQLite 不支持
`DROP COLUMN` 之前的版本需要重建表，风险高），建议保持原样，或按下面步骤在停服
窗口做表重建并核对行数——**不要**在生产直接 `DROP TABLE`：

```sql
-- 仅示意，需在备份后执行；SQLite 3.35+ 支持 DROP COLUMN。
ALTER TABLE "Conversation" DROP COLUMN "skill";
```

## 验证

```bash
npx tsx --import ./scripts/test-env.ts --test tests/conversation-skill-persist.test.ts
```

测试用内存 SQLite 真跑本文件的 SQL 两遍（幂等），并断言老行保持 NULL、新值可写。
