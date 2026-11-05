import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";

export class ChatTurnError extends Error {
  constructor(readonly code: string, readonly status = 409) { super(code); }
}

export function chatTurnIdentity(userId: string, clientTurnId: string, query: string, planMode: boolean, mode?: string, planId?: string) {
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(clientTurnId)) throw new ChatTurnError("client_turn_id_invalid", 400);
  const key = createHash("sha256").update(JSON.stringify([userId, clientTurnId])).digest("hex");
  const binding = createHash("sha256").update(JSON.stringify([query, planMode, mode ?? null, planId ?? null])).digest("hex");
  return { userMessageId: `turn_${key}`, assistantMessageId: `reply_${key}`, binding };
}

/** A durable reservation precedes model calls, proposals and funding. A crashed
 * in-flight turn stays reserved rather than being executed a second time. */
export async function reserveChatTurn(input: {
  userId: string; clientTurnId: string; query: string; planMode: boolean;
  conversationId?: string; projectId: string; title: string; mode?: string; planId?: string;
}) {
  const identity = chatTurnIdentity(input.userId, input.clientTurnId, input.query, input.planMode, input.mode, input.planId);
  async function existing() {
    const message = await prisma.message.findUnique({ where: { id: identity.userMessageId }, include: { conversation: true } });
    if (!message) return null;
    let payload: Record<string, unknown> = {};
    try { payload = JSON.parse(message.payload || "{}"); } catch { /* fail closed */ }
    if (message.conversation.userId !== input.userId || (message.conversation.projectId && message.conversation.projectId !== input.projectId) || payload.turnBinding !== identity.binding
      || (input.conversationId && input.conversationId !== message.conversationId)) throw new ChatTurnError("chat_turn_conflict");
    const reply = await prisma.message.findUnique({ where: { id: identity.assistantMessageId } });
    if (!reply) {
      // The process may have stopped after task admission but before writing its
      // assistant response. Reconstruct only from owned, durable records. Never
      // re-run the model or retry uncertain funding as part of this recovery.
      const candidates = await prisma.analysisPlan.findMany({ where: {
        userId: input.userId, conversationId: message.conversationId,
        paramsJson: { contains: identity.userMessageId },
      } });
      const bound = candidates.filter(plan => {
        try { return JSON.parse(plan.paramsJson).taskTurnMessageId === identity.userMessageId; } catch { return false; }
      });
      if (bound.length !== 1) throw new ChatTurnError("chat_turn_processing");
      const plan = bound[0];
      const run = await prisma.agentRun.findUnique({ where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: `biomni-task:${plan.id}` } } });
      if (run && (run.planId !== plan.id || run.projectId !== plan.projectId || run.conversationId !== message.conversationId)) throw new ChatTurnError("chat_turn_conflict");
      const status = !run ? "planning" : ["queued", "running", "completed"].includes(run.status) ? run.status
        : run.status === "waiting_for_approval" ? "needs_review" : "blocked";
      const task = { id: message.conversationId, conversationId: message.conversationId, planId: plan.id,
        status, budgetFen: plan.estimateFen, steps: [], ...(run ? { runId: run.id } : {}),
        ...(status === "blocked" ? { reason: run?.errorCode || run?.status } : {}) };
      return { identity, message, conversation: message.conversation, replay: {
        reply: "已恢复已保存的研究任务，请查看任务的实际运行状态。", cards: [{ kind: "task", task }],
        conversationId: message.conversationId, mode: input.mode,
        decision: { action: "propose", family: "research", missing: [], source: "model" },
      } };
    }
    if (reply.conversationId !== message.conversationId) throw new ChatTurnError("chat_turn_conflict");
    const result = JSON.parse(reply.payload || "{}");
    return { identity, message, conversation: message.conversation, replay: {
      reply: reply.content, cards: result.cards ?? [], conversationId: message.conversationId,
      mode: result.mode, decision: result.turnDecision,
      ...(result.clarification ? { clarificationState: { cardId: result.clarification.cardId, status: result.clarification.status } } : {}),
    } };
  }
  const prior = await existing();
  if (prior) return prior;
  try {
    return await prisma.$transaction(async tx => {
      const conversation = input.conversationId
        ? await tx.conversation.findFirst({ where: { id: input.conversationId, userId: input.userId, OR: [{ projectId: input.projectId }, { projectId: null }] } })
        : await tx.conversation.create({ data: { userId: input.userId, projectId: input.projectId, title: input.title } });
      if (!conversation) throw new ChatTurnError("chat_conversation_not_found", 404);
      const message = await tx.message.create({ data: {
        id: identity.userMessageId, conversationId: conversation.id, role: "user", content: input.query,
        payload: JSON.stringify({ turnBinding: identity.binding }),
      } });
      return { identity, message, conversation, replay: null };
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error;
    const raced = await existing();
    if (raced) return raced;
    throw new ChatTurnError("chat_turn_processing");
  }
}
