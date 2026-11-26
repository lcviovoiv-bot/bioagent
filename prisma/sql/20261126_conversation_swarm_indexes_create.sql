-- 20261126 会话 swarm 索引（只建索引，不建表、不改列）。
-- 与 prisma/schema.prisma 中 Conversation 的 `@@index([parentSessionId])` /
-- `@@index([rootSessionId])` 同名同列，跑完 `prisma db push` 必须是 no-op。
--
-- 为什么单独一个文件：四列本身是 `20261125_conversation_swarm_additive.sql`
-- （`*_additive.sql` 只允许 `ALTER TABLE ... ADD COLUMN`），而 additive 执行器
-- 拒绝 CREATE INDEX 语句。生产库 `BIOMNI_SKIP_DB_PUSH=1`，索引只能由 create 模式
-- （自动发现 `*_create.sql`，接受 CREATE TABLE / INDEX / UNIQUE INDEX IF NOT EXISTS）
-- 建；不建的话产机库与本地 db push 出来的库会在索引上分叉，child-tree 列表退化成全表扫。
CREATE INDEX IF NOT EXISTS "Conversation_parentSessionId_idx" ON "Conversation"("parentSessionId");

CREATE INDEX IF NOT EXISTS "Conversation_rootSessionId_idx" ON "Conversation"("rootSessionId");
