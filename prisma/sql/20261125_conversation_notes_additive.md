# Conversation.notes / Conversation.notesUpdatedAt（会话笔记）

对应 `prisma/sql/20261125_conversation_notes_additive.sql`，由
`deploy/tencent-cloud/ensure-sqlite-additive.sh` 自动发现并执行（幂等）。

## 加了什么

| 列 | 默认值 | 含义 |
| --- | --- | --- |
| `Conversation.notes` | `''` | 用户在这个任务的「笔记」面板写的 Markdown，原样保存 |
| `Conversation.notesUpdatedAt` | `NULL` | 最近一次成功写入的时间；从没写过就是 `NULL` |

上游的对应物是 `GET|PUT /v2/sessions/{id}/notes`，内容落在会话工作区的
`execution_trace/NOTES.md`（见 `docs/biomni-parity/DEEP-DIVE-20261124-auth-session.md`
§2.4）。空态文案「暂无笔记 / 为此会话添加笔记（支持 Markdown）」两边一致。

## 为什么两列分工这样写

- `notes` 用 `TEXT NOT NULL DEFAULT ''`：老会话读到空串，前端按「还没写」处理，
  **不回填**、不编造。空串也是「用户把笔记清空了」的落库值——与上游清空后回读为
  空的行为一致。
- `notesUpdatedAt` 用裸 `DATETIME`（可空）：SQLite 的 `ADD COLUMN` 不允许
  `NOT NULL` 没有常量默认值，可空列只能这么加。老会话保持 `NULL`，语义正确。

## 幂等性

文件里只有两条 `ALTER TABLE ... ADD COLUMN`。执行器先用 `pragma_table_info`
判断列是否已存在，存在就打印 `ok` 跳过；`ADD COLUMN` 不重写既有行，跑前跑后
还会比对行数（变了就 die）。连跑两遍不报错、不覆盖已写的笔记。

## 应用方式（生产）

`deploy/tencent-cloud/deploy.sh` 的 `prepare_release` 阶段在**启动新版本之前**
调用执行器，正常发版不需要额外操作。手工补跑：

```bash
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

单文件形式（只跑这一条）：

```bash
SQL_FILE=prisma/sql/20261125_conversation_notes_additive.sql \
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

**顺序要求**：先迁移、后启用新代码。读路径会 `select notes, notesUpdatedAt`，
列不存在时 Prisma 直接报错，笔记面板与 `GET /api/conversations/[id]/notes` 会挂。
可加列对旧代码不可见，所以这个顺序是安全的。

禁止用 `prisma db push` 代替：A1/Runtime 表由评审 SQL 建，`db push` 会想删掉它们。

## 回滚

回滚代码即可：旧代码不读这两列，留着无副作用。真要清列（SQLite 3.35+ 支持
`DROP COLUMN`），先备份再在停服窗口做：

```sql
ALTER TABLE "Conversation" DROP COLUMN "notes";
ALTER TABLE "Conversation" DROP COLUMN "notesUpdatedAt";
```

## 已知偏差（有意为之）

上游把笔记写成 `execution_trace/NOTES.md`，我方**只存 DB**，没有落 workdir 文件。
原因是 A1 侧工作目录的生命周期、产物回收和跨轮次保留都还没定：写进去以后没有
清理/归档的归属方，会留孤儿文件。补这一半的前提是先定 workdir 契约，见
`docs/biomni-parity/W4-REPORT-20261125.md`「偏差」一节。**不要**在文档或 UI 里
声称已经镜像到 `.md`。

## 验证

```bash
npx tsx --import ./scripts/test-env.ts --test tests/conversation-notes.test.ts
```

测试在内存 SQLite 上真跑本文件的 SQL 两遍（幂等），并断言老行读空串、写过的值
在重跑后保留；同时用假 store 跑路由语义（初始空、写后一致、他人 404、超长 413）。
