# 任务交接（chat-access）语义 2026-11-27

对应上游 `PATCH /v2/agent/{sessionId}/chat-access {target_user_id}`
（请求形状仅此一项有证据：`DEEP-DIVE-20261124-result-collab.md:144`）。
我方落地：`PATCH /api/conversations/{id}/chat-access`。

## 决定

**交接 = 任务归属转移（`Conversation.userId` 改到目标用户），不是影子 ACL。**

理由：本仓的写路径（发消息、AgentRun、作业冻结、结算）全部按
`Conversation.userId` 过滤并计费。若只给目标发一条额外授权而不改归属，
目标的消息会写进原 owner 的会话、账单也落回原 owner——`conversation-access.ts`
已把这件事写成禁止项。所以「能继续发消息」只能与「成为归属人」同时成立。

- **目标拿到**：owner 角色 = 读 + 写（可继续追问、改名、移动、删除），
  以及此后所有新 run 的计费归属（花自己的钱包）。
- **原 owner 失去**：写权限（改名为共享任务只读，`shared_task_read_only`）。
  读权限保留，前提是任务已对项目可见——交接会在同一事务里把
  `sharedWithProjectId` 置为 `projectId`，于是原 owner 以项目成员身份
  （role=viewer）继续读历史消息。**副作用：项目内其他成员也变为可读。**
  这是「任务归项目所有」的明确代价，写在这里而不是藏起来。
- **谁能发起**：当前 owner，或该任务所在项目的 owner/admin（`canManageProject`）。
  项目 editor/viewer 只读 → 403 `handoff_not_permitted`；无关用户 → 404，不泄露存在性。
- **目标必须是项目成员**（owner/admin/editor/viewer 任一），否则
  **403 `target_not_project_member`**：请求本身格式正确，是授权边界问题，
  不是 400。这样也不会把交接当成「绕过项目邀请直接拉人进项目」的入口。
- **不需要接受方确认**：交接即时生效。审计痕迹 = 一条 `role="system"` 的
  `Message`，`payload.handoff={fromUserId,toUserId,actorUserId,at,projectId}`。
  复用现有 `Message.payload` 审计模式（同 `task-review.ts` 写
  `payload.scienceReview`），不新造表；`loadConversationHistory` 只回放
  `user/assistant`，这条系统消息不会污染模型上下文。
- **幂等**：目标已是归属人 → `200 {changed:false}`，不写第二条审计消息。
  并发交接用 `updateMany({where:{id,userId:旧owner}})` 比较并交换，
  输的一方若发现归属人已是目标则按幂等成功处理，否则 409 `handoff_conflict`。
- **活跃 run 时拒绝**（409 `handoff_while_run_active`）：否则迁移后的 run
  归属与账单归属会不一致。
- **无项目的任务拒绝交接**（400 `handoff_requires_project`）：没有项目就没有
  成员边界，无法回答「目标是否有权进入」。

## 已知限制

历史 `AgentRun` 仍属原 owner；新 owner 的对话读模型按 `Conversation.userId`
过滤 run 事件，因此**交接前的运行轨迹不再投影**（消息本身仍在）。要修需要
给 run 增加归属快照列或按 conversation 读取，属于下一波，不在本次偷改。
