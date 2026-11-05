import { ChatTurnError } from "@/lib/agent/chat-turn";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { ClarificationHttpError, runClarificationTurn, runZhisheng } from "@/lib/agent/engine";
import { listClarificationRecords, toClarificationState } from "@/lib/agent/clarification-state";
import type { ClarificationError, ClarificationState } from "@/lib/agent/clarification-contract";
import { parseWorkbenchMode } from "@/lib/workbench/mode";

/** Shared error envelope for JSON errors: `code/message/retryable`. */
function clarificationErrorBody(e: ClarificationHttpError): ClarificationError {
  return { code: e.code, message: e.message, retryable: e.retryable };
}

/**
 * Read the `cards` of a persisted message payload without ever throwing on the
 * historical JSON shapes a damaged row can carry (null/primitive/array, corrupt
 * text, or a record without a `cards` array). A malformed payload simply has no
 * cards — it is never surfaced as a broken object to the client.
 */
function messageCards(payload: string | null): unknown[] {
  try {
    const parsed: unknown = JSON.parse(payload || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const cards = (parsed as { cards?: unknown }).cards;
      if (Array.isArray(cards)) return cards;
    }
  } catch {
    /* fall through */
  }
  return [];
}

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const conversationId = new URL(req.url).searchParams.get("conversationId");
  if (!conversationId) return NextResponse.json({ messages: [] });
  // Existence is reported separately from messages: a freshly attached thread
  // (continue-this-analysis) legitimately has zero turns, and the client must
  // be able to tell that apart from "thread deleted / not yours".
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { id: true },
  });
  const messages = await prisma.message.findMany({
    where: { conversationId, conversation: { userId } },
    orderBy: { createdAt: "asc" },
  });
  // Card life cycle is derived from persisted rows, never from the client. A
  // reload therefore sees submitted/superseded cards as read-only, and a stale
  // pending card cannot be reused after the conversation moved on.
  const records = conversation ? await listClarificationRecords({ conversationId, userId }) : [];
  const states = new Map<string, ClarificationState>();
  records.forEach((record, index) => {
    states.set(record.messageId, toClarificationState(record, records.slice(index + 1)));
  });
  return NextResponse.json({
    conversationExists: Boolean(conversation),
    messages: messages.map((m) => {
      const state = states.get(m.id);
      return {
        id: m.id,
        role: m.role,
        content: m.content,
        cards: messageCards(m.payload),
        ...(state ? { clarificationState: state } : {}),
      };
    }),
  });
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const body = (await req.json()) as {
    query?: string;
    conversationId?: string;
    mode?: string;
    planId?: string;
    clarification?: unknown;
    planMode?: boolean;
    clientTurnId?: string;
  };
  const mode = parseWorkbenchMode(body.mode) ?? undefined;

  // Clarification submissions are their own path: they never classify the
  // displayed query as a new intent and never reach the lock-plan route.
  if (body.clarification !== undefined) {
    if (!body.conversationId) {
      return NextResponse.json({ error: "conversationId required for clarification" }, { status: 400 });
    }
    try {
      const result = await runClarificationTurn({
        userId,
        conversationId: body.conversationId,
        submission: body.clarification,
        billingRequest: req,
        planMode: body.planMode === true,
        mode,
        signal: req.signal,
      });
      return NextResponse.json(result);
    } catch (e) {
      if (e instanceof ClarificationHttpError) {
        return NextResponse.json(clarificationErrorBody(e), { status: e.status });
      }
      throw e;
    }
  }

  if (!body.query?.trim()) return NextResponse.json({ error: "query required" }, { status: 400 });
  try {
  const result = await runZhisheng({
    query: body.query,
    userId,
    conversationId: body.conversationId,
    mode,
    planId: body.planId,
    clientTurnId: body.clientTurnId,
    billingRequest: req,
    planMode: body.planMode === true,
    signal: req.signal,
  });
  return NextResponse.json(result);
  } catch (e) {
    if (e instanceof ChatTurnError) return NextResponse.json({ code: e.code, message: e.message, retryable: e.code === "chat_turn_processing" }, { status: e.status });
    throw e;
  }
}
