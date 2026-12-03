-- 20261202 会话 → 任务分组归属（additive）。
-- 由 `deploy/tencent-cloud/ensure-sqlite-additive.sh` 逐行解析执行（幂等）。
--
-- 对齐上游 `POST /v2/projects/{p}/groups` / `groups/reorder`：项目内的任务可以
-- 放进自定义分组，侧栏按分组分区显示。归属落在会话这一侧（一个任务只属于一个
-- 分组），空串＝未分组，历史行因此不需要回填。

-- column Conversation.groupId
ALTER TABLE "Conversation" ADD COLUMN "groupId" TEXT NOT NULL DEFAULT '';
