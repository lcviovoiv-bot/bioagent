-- 20261124 会话技能持久化（可加列迁移）。
-- 只做 additive：不建表、不删列、不重建表。由
-- `deploy/tencent-cloud/ensure-sqlite-additive.sh` 逐行解析执行（幂等），
-- 该脚本自动收集 prisma/sql/*_additive.sql，deploy.sh 在 prepare_release
-- 阶段、应用启动之前跑完。
--
-- 背景：
--  * 任务页顶栏的技能标签原先只来自 `?skill=`（URL query）或草稿页的内存
--    state；刷新、换标签页、从侧栏重新打开会话都会丢掉它。
--  * Conversation.skill 记住这个会话发起时选的技能 slug，会话详情接口把它
--    返回给前端做兜底。
--
-- 列的形态与 Prisma 的 `String?` 映射一致：TEXT 可空。历史上没有技能的会话
-- 保持 NULL（不回填）——前端把 NULL 当成"没有技能标签"，不会编造一个。

-- column Conversation.skill
ALTER TABLE "Conversation" ADD COLUMN "skill" TEXT;
