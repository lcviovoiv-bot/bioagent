-- 20261202 项目任务分组（可加建表）。
-- 只做 `CREATE … IF NOT EXISTS`，由 `ensure-sqlite-additive.sh` 的
-- apply_create_sql 执行：重跑不重建、不丢数据。列定义与 prisma/schema.prisma
-- 的 `model ProjectTaskGroup` 一一对应，时间列用 Prisma 的 DATETIME 文本编码
-- （这张表只由 Prisma 读写，不像 AgentSessionState 那样混用 raw SQL 毫秒）。
--
-- 对齐上游：`GET|POST /v2/projects/{p}/groups`、`PATCH|DELETE /groups/{g}`、
-- `POST /groups/reorder`。`position` 0-based，同项目内允许并列，排序时用
-- (position, createdAt) 稳定。

CREATE TABLE IF NOT EXISTS "ProjectTaskGroup" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectTaskGroup_projectId_name_key" ON "ProjectTaskGroup" ("projectId", "name");

CREATE INDEX IF NOT EXISTS "ProjectTaskGroup_projectId_idx" ON "ProjectTaskGroup" ("projectId");
