-- 20261202 会话的「模型身份」落库（additive、幂等）。
-- 由 `deploy/tencent-cloud/ensure-sqlite-additive.sh` 逐行解析执行：每个 ALTER
-- 前一行必须是 `-- column Table.column`，只接受白名单形态（TEXT NOT NULL
-- DEFAULT ... / TEXT / DATETIME / BOOLEAN NOT NULL DEFAULT 0|1 / INTEGER NOT NULL
-- DEFAULT 0），可空 INTEGER 会被 die。
--
-- 为什么要有这些列：`sessions/create` 的模型身份压在 `llm`（tier 或完整 model
-- id，受 SHOW_MODEL_SELECTOR 闸）与 `model_profile`（tier，缺省 standard）两个
-- 键上，`auto_mode` 只在为真时出现（缺席即 false）。此前这些键只进
-- `AgentSessionState.optionsJson`，等于「透传但不查询」：查不出「这条会话按什么
-- 模型参数跑的」。列化之后 `GET` 详情与取消接口都能给出可查询的事实。
--
-- 证据：REA-3（Q3-AUTO-MODEL-20261202.md §四 契约表、§七点五 实机 105 键）
--       与 REA-2/Q2B（cancel 的两分支与 `cancel_cutoff_at`）。
--
-- 空串 = 请求没带该键（不是"等于 standard"）；`autoMode` 缺席落 0，即上游
-- 「`auto_mode` 不传等于 false」这条语义在库里成立。

-- column Conversation.autoMode
ALTER TABLE "Conversation" ADD COLUMN "autoMode" BOOLEAN NOT NULL DEFAULT 0;

-- column Conversation.agentRuntime
ALTER TABLE "Conversation" ADD COLUMN "agentRuntime" TEXT NOT NULL DEFAULT '';

-- column Conversation.requestedLlm
ALTER TABLE "Conversation" ADD COLUMN "requestedLlm" TEXT NOT NULL DEFAULT '';

-- column Conversation.requestedLlmIsTier
ALTER TABLE "Conversation" ADD COLUMN "requestedLlmIsTier" BOOLEAN NOT NULL DEFAULT 0;

-- column Conversation.modelProfile
ALTER TABLE "Conversation" ADD COLUMN "modelProfile" TEXT NOT NULL DEFAULT '';

-- column Conversation.registryModelId
ALTER TABLE "Conversation" ADD COLUMN "registryModelId" TEXT NOT NULL DEFAULT '';

-- column Conversation.modelFamily
ALTER TABLE "Conversation" ADD COLUMN "modelFamily" TEXT NOT NULL DEFAULT '';

-- column Conversation.standardProfileModelId
ALTER TABLE "Conversation" ADD COLUMN "standardProfileModelId" TEXT NOT NULL DEFAULT '';

-- column Conversation.maxProfileModelId
ALTER TABLE "Conversation" ADD COLUMN "maxProfileModelId" TEXT NOT NULL DEFAULT '';

-- `cancelCutoffAt` 用可空 DATETIME 而不是 `cancelCutoffAtMs INTEGER`：白名单里的
-- INTEGER 只允许 `NOT NULL DEFAULT 0`，0 会把「1970-01-01 被取消过」和「从没被
-- 取消过」写成同一件事。可空 DATETIME 是白名单里唯一能表达 NULL 的时间形态，
-- 语义与既有 `ScheduledTask.leaseUntil` 一致：NULL = 该分支没发生过。
-- 口径（REA-2/Q2B）：只有**无活心跳**的 cancel 分支才落这一列，有心跳分支不写。
-- column AgentSessionState.cancelCutoffAt
ALTER TABLE "AgentSessionState" ADD COLUMN "cancelCutoffAt" DATETIME;
