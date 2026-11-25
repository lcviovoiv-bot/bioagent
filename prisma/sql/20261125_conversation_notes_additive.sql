-- 20261125 会话笔记（可加列迁移）。
-- 只做 additive：不建表、不删列、不重建表。由
-- `deploy/tencent-cloud/ensure-sqlite-additive.sh` 逐行解析执行（幂等），
-- 该脚本自动收集 prisma/sql/*_additive.sql，deploy.sh 在 prepare_release
-- 阶段、应用启动之前跑完。
--
-- 背景：
--  * 上游右侧「笔记」面板读写 `GET|PUT /v2/sessions/{id}/notes`，服务端把内容
--    落在会话工作区的 `execution_trace/NOTES.md`（docs/biomni-parity/
--    DEEP-DIVE-20261124-auth-session.md §2.4）。这是用户手写的 Markdown，
--    不是自动生成的执行记录。
--  * 我方此前只有浏览器 localStorage（`bioagent.notes.<conversationId>`），
--    换设备 / 换浏览器就看不到。这里把笔记落到会话行上。
--
-- 列的形态与 Prisma 的 `String @default("")` / `DateTime?` 映射一致：
--  * notes 是 TEXT NOT NULL DEFAULT ''：老会话读到空字符串，前端把它当成
--    「还没写笔记」，不会编造内容；
--  * notesUpdatedAt 是 DATETIME（可空，没有常量默认值）：老会话保持 NULL。
--    可空列不能带 `NOT NULL DEFAULT`，所以这里用裸类型。
--
-- 偏差：笔记只存 DB，**没有**同步写成 workdir 的 execution_trace/NOTES.md。
-- A1 侧工作目录的生命周期与产物回收还没定，贸然写文件会留下无人清理的孤儿。

-- column Conversation.notes
ALTER TABLE "Conversation" ADD COLUMN "notes" TEXT NOT NULL DEFAULT '';

-- column Conversation.notesUpdatedAt
ALTER TABLE "Conversation" ADD COLUMN "notesUpdatedAt" DATETIME;
