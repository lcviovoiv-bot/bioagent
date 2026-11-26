-- 20261125 会话的 Biomni Swarm 字段（可加列迁移）。
-- 只做 additive：不建表、不删列、不重建表。由
-- `deploy/tencent-cloud/ensure-sqlite-additive.sh` 逐行解析执行（幂等），
-- 该脚本自动收集 prisma/sql/*_additive.sql，deploy.sh 在 prepare_release
-- 阶段、应用启动之前跑完。
--
-- 背景（证据见 docs/biomni-parity/evidence-20261125/swarm/ 与
-- docs/biomni-parity/SPEC-20261125-swarm-slice1.md）：
--  * 上游 `agent_swarm` 只在为 true 时才出现在 create-session 请求体里
--    （`...m?{agent_swarm:!0}:{}`），服务端把它当会话级开关；
--  * 子任务就是普通 session，靠 `parent_session_id` / `root_session_id`
--    串树（前端 `isSwarm = agent_swarm===true || parent_session_id ||
--    descendant_count>0`），没有 swarm 实体表。
--
-- 本轮只落"形状"：写入面只有 agentSwarm（create session 时），
-- parentSessionId / rootSessionId / descendantCount 由后续 swarm 执行器维护，
-- 现在恒为 NULL / 0，child-tree 因此返回空 nodes（不是空树占位）。
--
-- 列的形态与 Prisma 映射一致：
--  * agentSwarm  BOOLEAN NOT NULL DEFAULT 0：老会话读 false，单会话语义不变；
--  * parentSessionId / rootSessionId  TEXT 可空：老会话与根会话都是 NULL；
--  * descendantCount INTEGER NOT NULL DEFAULT 0：老会话读 0。
--    SQLite 的 ADD COLUMN 不允许 NOT NULL 没有常量默认值，所以计数列必须带
--    DEFAULT 0；执行器为此新增了 INTEGER 形态（见提交说明）。

-- column Conversation.agentSwarm
ALTER TABLE "Conversation" ADD COLUMN "agentSwarm" BOOLEAN NOT NULL DEFAULT 0;

-- column Conversation.parentSessionId
ALTER TABLE "Conversation" ADD COLUMN "parentSessionId" TEXT;

-- column Conversation.rootSessionId
ALTER TABLE "Conversation" ADD COLUMN "rootSessionId" TEXT;

-- column Conversation.descendantCount
ALTER TABLE "Conversation" ADD COLUMN "descendantCount" INTEGER NOT NULL DEFAULT 0;
