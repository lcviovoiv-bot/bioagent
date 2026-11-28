-- 20261128 交接读权索引（与 `20261128_agentrun_handoff_owner_additive.sql` 配套）。
-- 执行器先跑全部 *_additive.sql（加列）、再跑全部 *_create.sql（建索引），
-- 所以这里的列一定已经存在。只有 `CREATE INDEX IF NOT EXISTS`，重跑不重建。
--
-- 读路径的 where 是 `OR(userId, handoffToUserId)` + `ORDER BY createdAt DESC`，
-- 两个分支各自要索引才不会退化成全表扫描。
CREATE INDEX IF NOT EXISTS "AgentRun_handoffToUserId_createdAt_idx" ON "AgentRun"("handoffToUserId", "createdAt");
