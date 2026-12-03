-- 20261202 项目结果发布（可加建表）。
-- 只做 `CREATE … IF NOT EXISTS`，由 `ensure-sqlite-additive.sh` 的
-- apply_create_sql 执行：重跑不重建、不丢数据。列定义与 prisma/schema.prisma
-- 的 `model ProjectPublication` 一一对应。
--
-- 对齐上游结果发布链路：
--   POST /v2/projects/{p}/project-files/proposals/{pid}/publish
--   POST /v2/projects/{p}/project-files/proposals/{pid}/dismiss
--   GET  /v2/projects/{p}/project-files/publications
--   DELETE /v2/projects/{p}/project-files/publications/{id}   （unpublish）
--   GET  /v2/projects/{p}/project-files/{f}/revisions
--
-- 「提案」不建表：`out/<conversationId>/` 下任一产物、且本表里没有同 relPath 的
-- 行，就是一个待处理的提案。发布 = 插入/更新本表（version 递增），忽略 =
-- 写 dismissedAt，取消发布 = 写 unpublishedAt（版本历史保留，便于 revisions）。
--
-- `(projectId, relPath)` 唯一：同一个路径只有在项目里有一份"当前发布版本"，
-- 再次发布是升版本而不是堆行。

CREATE TABLE IF NOT EXISTS "ProjectPublication" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "fileId" TEXT NOT NULL DEFAULT '',
  "relPath" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "mime" TEXT NOT NULL DEFAULT 'application/octet-stream',
  "size" BIGINT NOT NULL DEFAULT 0,
  "sha256" TEXT NOT NULL DEFAULT '',
  "version" INTEGER NOT NULL DEFAULT 1,
  "revisionsJson" TEXT NOT NULL DEFAULT '[]',
  "sourceConversationId" TEXT NOT NULL DEFAULT '',
  "publishedByUserId" TEXT NOT NULL DEFAULT '',
  "publishedAt" DATETIME,
  "unpublishedAt" DATETIME,
  "dismissedAt" DATETIME,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectPublication_projectId_relPath_key" ON "ProjectPublication" ("projectId", "relPath");

CREATE INDEX IF NOT EXISTS "ProjectPublication_projectId_idx" ON "ProjectPublication" ("projectId");
