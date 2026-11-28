/**
 * 「谁能读这条 run」的唯一定义。
 *
 * 交接（`src/lib/conversations/handoff.ts`）把任务归属从 A 移到 B：
 * `Conversation.userId` 改到 B，`Message` 里留一条审计。但历史 `AgentRun`
 * 的 `userId` 仍是 A——**这是故意的**：那一列同时是执行人、计费对象与
 * `SubscriptionUsage` 的归属，改写它等于伪造「谁跑的、谁付的钱」。
 *
 * 代价是读路径：所有 `GET /api/agent-runs/**` 都用 `where: { id, userId }`
 * 过滤，交接完成后 B 打开自己名下的任务，看不到任何一段执行记录——
 * 界面显示「这个任务从没跑过」，而 A 跑过的 run 与产物都还在。
 *
 * 所以这里分开两件事：
 *   - `userId`      —— 执行与计费归属，**写一次，永不改**。
 *   - `handoffToUserId` —— 交接接收人，交接时同事务写在会话内全部 run 上，
 *                      只授予读。再次交接时被覆盖（新接收人读全量历史，
 *                      上一个接收人失去读权——他不再是任务归属人）。
 *
 * 只用这两列的并集判读，**不**按项目成员放开：`conversation-access.ts`
 * 的既有口径是「成员能读对话内容，不能写，不能看账本」，run 就是账本。
 * 交接接收人是任务的新归属人，不是「项目成员」，这是两件事。
 */

/** Prisma `where` 片段：当前用户可读的 run（自己跑的 + 交接给他的）。 */
export function runReadWhere(userId: string): {
  OR: [{ userId: string }, { handoffToUserId: string }];
} {
  return { OR: [{ userId }, { handoffToUserId: userId }] };
}

/** 把已取出的 run 行判一遍，避免调用方各自写 `===`。 */
export function canReadRun(
  userId: string,
  run: { userId: string; handoffToUserId?: string | null },
): boolean {
  return run.userId === userId || run.handoffToUserId === userId;
}

/**
 * 写路径（取消、重新发布、派生子任务、swarm 编排）**不**用这个模块：
 * 那些动作按执行人过滤，交接前会先拒绝（`handoff_while_run_active`），
 * 交接后历史 run 已经终态，不需要新归属人去取消它。放开反而让「能读」
 * 变成「能替你取消 / 能拿你的产物重新发布」。
 */
export const RUN_WRITE_SCOPE_NOTE =
  "write paths stay owner-only; read follows the handoff";
