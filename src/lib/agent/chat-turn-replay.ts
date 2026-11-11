import { prisma } from "@/lib/db";
import { normalizeTraceEvents, type TraceEvent } from "@/lib/agent/chat-trace";

export type ReplayableTurn = {
  reply: string;
  cards: unknown[];
  thinking?: unknown[];
  a1Events?: unknown[];
  /** Normalized trace of the stored turn so a retry shows the same steps. */
  traceEvents?: TraceEvent[];
};

/** How long a retried turn may reuse the previous answer instead of re-running. */
export const TURN_REPLAY_WINDOW_MS = 120_000;

/**
 * Server-side idempotency for chat turns.
 *
 * A client that loses the SSE stream after the server finished will send the
 * same turn again. Without this guard the retry opens a *new* conversation plan,
 * a second AgentRun and a second pre-freeze, so one network hiccup can charge
 * the wallet twice. Replaying the stored answer keeps the turn idempotent
 * without inventing a second submission path.
 *
 * The window is deliberately short: a researcher asking the same question twice
 * minutes apart gets a fresh answer, an immediate retry does not pay twice.
 */
export async function findReplayableTurn(input: {
  userId: string;
  conversationId: string;
  query: string;
  now?: number;
  windowMs?: number;
}): Promise<ReplayableTurn | null> {
  const query = input.query.trim();
  if (!query) return null;
  const windowMs = input.windowMs ?? TURN_REPLAY_WINDOW_MS;
  const since = new Date((input.now ?? Date.now()) - windowMs);

  // Ownership first: a replay must never leak another user's thread.
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, userId: input.userId },
    select: { id: true },
  });
  if (!conversation) return null;

  const asked = await prisma.message.findFirst({
    where: { conversationId: conversation.id, role: "user", content: query, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (!asked) return null;

  const answer = await prisma.message.findFirst({
    where: { conversationId: conversation.id, role: "assistant", createdAt: { gt: asked.createdAt } },
    orderBy: { createdAt: "asc" },
    select: { content: true, payload: true },
  });
  if (!answer) return null;

  let cards: unknown[] = [];
  let thinking: unknown[] | undefined;
  let a1Events: unknown[] | undefined;
  let traceEvents: TraceEvent[] | undefined;
  try {
    const parsed = JSON.parse(answer.payload || "{}") as {
      cards?: unknown;
      thinking?: unknown;
      a1Events?: unknown;
      traceEvents?: unknown;
    };
    if (Array.isArray(parsed.cards)) cards = parsed.cards;
    if (Array.isArray(parsed.thinking) && parsed.thinking.length) thinking = parsed.thinking;
    if (Array.isArray(parsed.a1Events) && parsed.a1Events.length) a1Events = parsed.a1Events;
    const trace = normalizeTraceEvents(parsed.traceEvents);
    if (trace.length) traceEvents = trace;
  } catch {
    cards = [];
  }
  return {
    reply: answer.content,
    cards,
    ...(thinking ? { thinking } : {}),
    ...(a1Events ? { a1Events } : {}),
    ...(traceEvents ? { traceEvents } : {}),
  };
}
