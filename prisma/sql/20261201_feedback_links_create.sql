-- 20261201 反馈↔会话关联 / NPS 评分（可加建表）。
-- 只做 additive：`CREATE … IF NOT EXISTS`，由
-- `deploy/tencent-cloud/ensure-sqlite-additive.sh` 的 apply_create_sql 执行。
--
-- 两张表分开的理由：
--  * FeedbackConversation —— 普通反馈与「哪条会话」的关联。一条反馈最多关联一个
--    会话，所以 feedbackId 就是主键；会话删除时级联删（关联没有独立价值）。
--  * NpsResponse —— NPS 是**评分样本**，不是反馈行：它要按 (userId, periodKey)
--    去重，还要能算 band（promoter/passive/detractor）。硬塞进 Feedback 会逼着
--    运营队列去正则标题。
--
-- periodKey 是 Asia/Shanghai 的自然季度（2026-Q4）；用唯一键而不是「查最近 90
-- 天」的原因是并发：唯一键让数据库兜底，滚动窗口会让同周期两笔都写进去。
--
-- 时间列一律 `*Ms INTEGER`（epoch 毫秒），理由同
-- 20261201_agent_session_state_create.sql。

CREATE TABLE IF NOT EXISTS "FeedbackConversation" (
  "feedbackId" TEXT NOT NULL PRIMARY KEY,
  "conversationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAtMs" INTEGER NOT NULL,
  FOREIGN KEY ("feedbackId") REFERENCES "Feedback" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "FeedbackConversation_conversationId_idx" ON "FeedbackConversation" ("conversationId");

CREATE TABLE IF NOT EXISTS "NpsResponse" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "conversationId" TEXT,
  "score" INTEGER NOT NULL,
  "periodKey" TEXT NOT NULL,
  "createdAtMs" INTEGER NOT NULL,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "NpsResponse_userId_periodKey_key" ON "NpsResponse" ("userId", "periodKey");
