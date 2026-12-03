/**
 * 任务交接（上游 `PATCH /v2/agent/{sessionId}/chat-access {target_user_id}`）。
 *
 * 语义决策见 `docs/biomni-parity/HANDOFF-SEMANTICS-20261127.md`，一句话：
 * **交接 = 任务归属转移**（`Conversation.userId` 改到目标用户），不是加一条
 * 影子 ACL。原因是写路径与计费全部按 `Conversation.userId` 过滤：只发授权
 * 而不改归属，会让目标的消息写进原 owner 的会话、账单落回原 owner
 * （见 `workbench/conversation-access.ts` 里对 editor 写权限的说明）。
 *
 * 代价是显式的：同事务把 `sharedWithProjectId` 置为 `projectId`，原 owner
 * 以项目成员身份保留只读，项目内其他成员也因此可读。
 *
 * 读权：`AgentRun.userId` 是执行人与计费对象，交接**不改**它。历史 run 的读权
 * 靠 `handoffToUserId`（同事务写在会话内全部 run 上，只授予读、不授予写），
 * 判读的唯一实现在 `src/lib/agent/runtime/run-access.ts`。否则交接完成后新
 * 归属人打开任务会看到「从没跑过」，而执行记录与产物都还在。
 *
 * 审计：一条 `role="system"` 的 Message，payload.handoff 记录 from/to/actor。
 * 复用 `Message.payload`（同 `science-review/task-review.ts` 写
 * `payload.scienceReview`），不新造表。`loadConversationHistory` 只回放
 * user/assistant，所以这条系统消息不会进入模型上下文。
 */
import { prisma } from "@/lib/db";
import { RUN_TERMINAL } from "@/lib/agent/runtime/store";
import { canManageProject, resolveProjectAccess } from "@/lib/projects/access";
import { deriveMessageColumns, nextMessageIndexBase } from "@/lib/agent/message-columns";

export class ConversationHandoffError extends Error {
  constructor(
    public code: string,
    public status: 400 | 403 | 404 | 409,
  ) {
    super(code);
    this.name = "ConversationHandoffError";
  }
}

export type HandoffResult = {
  ok: true;
  conversationId: string;
  changed: boolean;
  previousOwnerUserId: string;
  ownerUserId: string;
  /** 交接后任务对哪个项目可见。 */
  sharedWithProjectId: string;
  /** 本次写入的审计消息；幂等命中时为 null。 */
  /** 本次把读权一并交接掉的历史 run 条数；幂等命中时为 0。 */
  runsTransferred: number;
  auditMessageId: string | null;
};

const MAX_ID = 128;

function validId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 &&
    value.length <= MAX_ID && !/[\u0000-\u001f\u007f]/.test(value);
}

/**
 * 交接一个任务。调用方只负责把错误码翻成 HTTP；所有判定都在这一个入口，
 * 避免路由与库各写一套「谁算管理员」。
 */
export async function handoffConversation(input: {
  actorUserId: string;
  conversationId: string;
  targetUserId: unknown;
}): Promise<HandoffResult> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: input.conversationId },
    select: { id: true, userId: true, projectId: true, sharedWithProjectId: true, title: true },
  });
  if (!conversation) throw new ConversationHandoffError("conversation_not_found", 404);

  // 1) 发起人：owner，或任务所在项目的 owner/admin。其余人按「无关」或「只读」区分。
  if (conversation.userId !== input.actorUserId) {
    if (!conversation.projectId) throw new ConversationHandoffError("conversation_not_found", 404);
    const access = await resolveProjectAccess(input.actorUserId, conversation.projectId);
    if (!access || access.role === "none") {
      // 与 resolveConversationAccess 同口径：无关用户不泄露任务存在性。
      throw new ConversationHandoffError("conversation_not_found", 404);
    }
    if (!canManageProject(access.role)) throw new ConversationHandoffError("handoff_not_permitted", 403);
  }

  // 2) 目标与项目边界。没有项目就没有成员边界，无法证明目标有权进入。
  if (!validId(input.targetUserId)) throw new ConversationHandoffError("target_user_required", 400);
  const targetUserId = input.targetUserId;
  if (!conversation.projectId) throw new ConversationHandoffError("handoff_requires_project", 400);
  // 收窄后的值要在事务闭包里继续可用（闭包里 TS 会丢掉对属性的收窄）。
  const projectId = conversation.projectId;

  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, nickname: true },
  });
  if (!target) throw new ConversationHandoffError("target_user_not_found", 404);

  const targetAccess = await resolveProjectAccess(targetUserId, conversation.projectId);
  if (!targetAccess || targetAccess.role === "none") {
    // 格式正确、但越过了项目协作边界：403，不是 400。
    // 也不借交接把人塞进项目（那要走向项目邀请）。
    throw new ConversationHandoffError("target_not_project_member", 403);
  }

  // 3) 幂等：目标已是归属人，什么都不改、不再写审计。
  if (conversation.userId === targetUserId) {
    return {
      ok: true,
      conversationId: conversation.id,
      changed: false,
      previousOwnerUserId: conversation.userId,
      ownerUserId: conversation.userId,
      sharedWithProjectId: conversation.sharedWithProjectId ?? conversation.projectId,
      auditMessageId: null,
      runsTransferred: 0,
    };
  }

  // 4) 活跃 run 时拒绝：迁移后 run 归属与账单归属会不一致。
  const liveRuns = await prisma.agentRun.count({
    where: { conversationId: conversation.id, status: { notIn: [...RUN_TERMINAL] } },
  });
  if (liveRuns > 0) throw new ConversationHandoffError("handoff_while_run_active", 409);

  const previousOwnerUserId = conversation.userId;
  const nicknames = await prisma.user.findMany({
    where: { id: { in: [previousOwnerUserId, targetUserId] } },
    select: { id: true, nickname: true },
  });
  const nickname = new Map(nicknames.map((row) => [row.id, row.nickname]));
  const at = new Date();

  const outcome = await prisma.$transaction(async (tx) => {
    // 比较并交换：两个人同时交接时只有一个能把 userId 从旧 owner 改走。
    const updated = await tx.conversation.updateMany({
      where: { id: conversation.id, userId: previousOwnerUserId },
      data: { userId: targetUserId, sharedWithProjectId: projectId },
    });
    if (updated.count !== 1) {
      const current = await tx.conversation.findUnique({
        where: { id: conversation.id },
        select: { userId: true, sharedWithProjectId: true },
      });
      // 并发落到同一目标的，按幂等成功处理；不同目标才算冲突。
      if (current?.userId === targetUserId) {
        // `projectId` (narrowed above) rather than `conversation.projectId`: the
        // guard's narrowing does not survive into this transaction callback.
        return { changed: false, ownerUserId: targetUserId, sharedWithProjectId: current.sharedWithProjectId ?? projectId, auditMessageId: null, runsTransferred: 0 };
      }
      throw new ConversationHandoffError("handoff_conflict", 409);
    }

    // 读权随交接走：会话内每一段历史 run 都记下新归属人。`userId` 不动，
    // 所以「谁跑的、谁付的钱」仍是真的；只放开读。
    // 再次交接会覆盖同一个字段：新归属人读全量历史，上一个归属人（已不是
    // 任务归属人）失去读权。审计消息里记下这一次转了多少条。
    const transferred = await tx.agentRun.updateMany({
      where: { conversationId: conversation.id },
      data: { handoffToUserId: targetUserId },
    });

    const label = nickname.get(targetUserId) || "另一位成员";
    const payload = JSON.stringify({
      handoff: {
        fromUserId: previousOwnerUserId,
        toUserId: targetUserId,
        actorUserId: input.actorUserId,
        projectId: conversation.projectId,
        at: at.toISOString(),
        runsTransferred: transferred.count,
      },
    });
    const indexBase = await nextMessageIndexBase(conversation.id, tx);
    const message = await tx.message.create({
      data: {
        conversationId: conversation.id,
        role: "system",
        content: `任务已交接给 ${label}`,
        payload,
        ...deriveMessageColumns(payload, { index: indexBase + 1 }),
      },
      select: { id: true },
    });
    return { changed: true, ownerUserId: targetUserId, sharedWithProjectId: projectId, auditMessageId: message.id, runsTransferred: transferred.count };
  });

  return {
    ok: true,
    conversationId: conversation.id,
    changed: outcome.changed,
    previousOwnerUserId,
    ownerUserId: outcome.ownerUserId,
    sharedWithProjectId: outcome.sharedWithProjectId,
    auditMessageId: outcome.auditMessageId,
    runsTransferred: outcome.runsTransferred,
  };
}
