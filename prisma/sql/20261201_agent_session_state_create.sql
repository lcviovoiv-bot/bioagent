-- 20261201 会话生命周期附加状态（可加建表）。
-- 只做 additive：`CREATE … IF NOT EXISTS`，由
-- `deploy/tencent-cloud/ensure-sqlite-additive.sh` 的 apply_create_sql 执行
-- （该分支只接受 CREATE TABLE/INDEX IF NOT EXISTS，重跑不重建、不丢数据）。
--
-- 为什么不是 Conversation 的新列：prisma/schema.prisma 由 INT 统一改，并行
-- 工作树各自 `prisma generate` 会互相踩；表先建出来，代码用 raw SQL 读写，
-- 等 INT 合并 prisma/migrations-draft/A12.prisma.snippet 后再平移成列。
--
-- 时间列一律 `*Ms INTEGER`（epoch 毫秒）：同一列上混用 Prisma 的 DateTime
-- 文本编码与 raw SQL 写入，两边的格式一定会打架。
--
-- 背景（对齐上游 /v2/agent/{p}/{archive,visibility,ping,fork}）：
--  * archivedAt —— 归档只是「从默认列表拿掉」，不取消运行中的 run；
--  * visibility —— ""（继承项目）/ private / project，三态；
--  * forkedFromId —— fork 血缘，GET /v2/agent/{p}/forks 靠它反查；
--  * pingedAt —— 在线心跳；
--  * optionsJson —— sessions/create 的透传参数（model_profile / auto_mode /
--    agent_swarm …）暂存处，避免「用户选了 Max，跑起来还是 standard」。

CREATE TABLE IF NOT EXISTS "AgentSessionState" (
  "conversationId" TEXT NOT NULL PRIMARY KEY,
  "archivedAtMs" INTEGER,
  "visibility" TEXT NOT NULL DEFAULT '',
  "forkedFromId" TEXT,
  "pingedAtMs" INTEGER,
  "optionsJson" TEXT NOT NULL DEFAULT '{}',
  "updatedAtMs" INTEGER NOT NULL,
  FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "AgentSessionState_archivedAtMs_idx" ON "AgentSessionState" ("archivedAtMs");

CREATE INDEX IF NOT EXISTS "AgentSessionState_forkedFromId_idx" ON "AgentSessionState" ("forkedFromId");
