-- 20261202 Message 消息维度列（可加列迁移）。
-- 只做 additive：不建表、不删列、不重建表。由
-- `deploy/tencent-cloud/ensure-sqlite-additive.sh` 逐行解析执行（幂等）。
--
-- 背景：上游消息体 56 键恒同构、49/56 可空，本仓只有
-- `role + content + payload` 三件套。把 56 键全铺成列会得到 49 个常年 NULL 的
-- 列，因此只为「需要 SQL 层排序 / 过滤 / 唯一约束 / 聚合」的 9 个键开列，其余
-- 继续留在 payload JSON（取舍理由见 message-columns-draft.sql）。
--
--   messageIndex       分页 ORDER BY 的稳定序号（createdAt 只到秒，会并列）
--   externalId         上游 message_id，跨系统对账 / 幂等重放的锚点
--   kind               与 role 正交的一级过滤条件（message_kind）
--   toolCallId         tool 消息回指 assistant.tool_calls 的调用 id
--   toolName           按工具 GROUP BY 统计
--   parentToolCallId   嵌套工具 / 子智能体调用树的父指针
--   systemEventType    消息级系统事件（session_interrupted / machines_hibernated）
--   tokensUsed         逐消息 token 展示（结算口径仍走 ExecutionLedger/TaskBill）
--   isVisible          读路径默认过滤内部 trace，避免翻页总数算错
--
-- 旧行语义：messageIndex=0 表示迁移前写入，读路径回退到 createdAt 排序；
-- tokensUsed=0 表示未知 / 未计；kind / systemEventType 空串表示未标注；isVisible
-- 默认 1，旧行全部可见。

-- column Message.messageIndex
ALTER TABLE "Message" ADD COLUMN "messageIndex" INTEGER NOT NULL DEFAULT 0;

-- column Message.externalId
ALTER TABLE "Message" ADD COLUMN "externalId" TEXT;

-- column Message.kind
ALTER TABLE "Message" ADD COLUMN "kind" TEXT NOT NULL DEFAULT '';

-- column Message.toolCallId
ALTER TABLE "Message" ADD COLUMN "toolCallId" TEXT;

-- column Message.toolName
ALTER TABLE "Message" ADD COLUMN "toolName" TEXT;

-- column Message.parentToolCallId
ALTER TABLE "Message" ADD COLUMN "parentToolCallId" TEXT;

-- column Message.systemEventType
ALTER TABLE "Message" ADD COLUMN "systemEventType" TEXT NOT NULL DEFAULT '';

-- column Message.tokensUsed
ALTER TABLE "Message" ADD COLUMN "tokensUsed" INTEGER NOT NULL DEFAULT 0;

-- column Message.isVisible
ALTER TABLE "Message" ADD COLUMN "isVisible" BOOLEAN NOT NULL DEFAULT 1;
