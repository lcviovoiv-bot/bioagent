import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { ClarificationHttpError, runClarificationTurn, runZhisheng } from "@/lib/agent/engine";
import { findReplayableTurn } from "@/lib/agent/chat-turn-replay";
import { listClarificationRecords, toClarificationState } from "@/lib/agent/clarification-state";
import type { ClarificationError, ClarificationState } from "@/lib/agent/clarification-contract";
import { parseWorkbenchMode } from "@/lib/workbench/mode";
import { projectConversationRunEvents } from "@/lib/agent/run-event-projection";
import { mergeRunEvents } from "@/lib/agent/run-event-format";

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

/** Strict A1 timeline; absent on native tool-calling turns. */
function messageA1Events(payload: string | null): unknown[] {
  try {
    const parsed: unknown = JSON.parse(payload || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const events = (parsed as { a1Events?: unknown }).a1Events;
      if (Array.isArray(events)) return events;
    }
  } catch {
    /* fall through */
  }
  return [];
}

/** Display-only reasoning log; absent on turns that used no tools. */
function messageThinking(payload: string | null): unknown[] {
  try {
    const parsed: unknown = JSON.parse(payload || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const thinking = (parsed as { thinking?: unknown }).thinking;
      if (Array.isArray(thinking)) return thinking;
    }
  } catch {
    /* fall through */
  }
  return [];
}

/** Result files collected for this turn (kernel outputs), never absolute paths. */
function messageArtifacts(payload: string | null): unknown[] {
  try {
    const parsed: unknown = JSON.parse(payload || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const artifacts = (parsed as { artifacts?: unknown }).artifacts;
      if (Array.isArray(artifacts)) {
        return artifacts.filter((entry) => {
          if (!entry || typeof entry !== "object") return false;
          const href = (entry as { href?: unknown }).href;
          const name = (entry as { name?: unknown }).name;
          return typeof href === "string" && href.startsWith("/api/files/") && typeof name === "string";
        });
      }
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
  // The field is part of the GET contract in every branch so a client can tell
  // "no thread requested" from "thread deleted / not yours" without guessing.
  if (!conversationId) return NextResponse.json({ conversationExists: false, messages: [] });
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
  const shaped = messages.map((m) => {
    const state = states.get(m.id);
    return {
      id: m.id,
      role: m.role,
      content: m.content,
      cards: messageCards(m.payload),
      thinking: messageThinking(m.payload),
      a1Events: messageA1Events(m.payload),
      artifacts: messageArtifacts(m.payload),
      createdAt: m.createdAt.toISOString(),
      ...(state ? { clarificationState: state } : {}),
    };
  });
  // Run logs are projected into the transcript on read: the same lines the live
  // SSE showed, placed after the turn that started the run. Nothing is written
  // to Message, so model history and card lifecycles stay untouched.
  const runEvents = conversation
    ? await projectConversationRunEvents({
        conversationId,
        userId,
        messages: shaped.map((message) => ({ cards: message.cards })),
      })
    : new Map();
  return NextResponse.json({
    conversationExists: Boolean(conversation),
    messages: mergeRunEvents(shaped, runEvents),
  });
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  let body: {
    query?: string;
    conversationId?: string;
    mode?: string;
    planId?: string;
    skills?: unknown;
    clarification?: unknown;
  };
  // Malformed JSON is a client error, not a server crash: answer with the same
  // envelope the SSE route uses instead of letting SyntaxError become a 500.
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  // Validate before touching string methods / Prisma: wrong types are 400s,
  // never TypeError or Prisma validation 500s.
  if (body.query !== undefined && typeof body.query !== "string") {
    return NextResponse.json({ error: "query required" }, { status: 400 });
  }
  if (body.conversationId !== undefined && typeof body.conversationId !== "string") {
    return NextResponse.json({ error: "invalid conversationId" }, { status: 400 });
  }
  if (body.clarification !== undefined && (!body.clarification || typeof body.clarification !== "object" || Array.isArray(body.clarification))) {
    return NextResponse.json({ error: "invalid clarification" }, { status: 400 });
  }
  if (body.planId !== undefined && typeof body.planId !== "string") {
    return NextResponse.json({ error: "invalid planId" }, { status: 400 });
  }
  if (body.mode !== undefined && typeof body.mode !== "string") {
    return NextResponse.json({ error: "invalid mode" }, { status: 400 });
  }
  const skills = Array.isArray(body.skills)
    ? body.skills.filter((skill): skill is string => typeof skill === "string" && skill.trim().length > 0).slice(0, 3)
    : undefined;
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
        mode,
        billingRequest: req,
        autoStart: process.env.BIOGENIUS_CHAT_AUTO_START !== "0",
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

  // Same retry guard as the SSE route: a turn that already answered must not be
  // executed (and charged) a second time.
  if (body.conversationId) {
    const replay = await findReplayableTurn({ userId, conversationId: body.conversationId, query: body.query });
    if (replay) {
      return NextResponse.json({
        reply: replay.reply,
        cards: replay.cards,
        ...(replay.thinking?.length ? { thinking: replay.thinking } : {}),
      ...(replay.a1Events?.length ? { a1Events: replay.a1Events } : {}),
        conversationId: body.conversationId,
        mode,
        replayed: true,
      });
    }
  }

  const result = await runZhisheng({
    query: body.query,
    userId,
    conversationId: body.conversationId,
    mode,
    planId: body.planId,
    skills,
    billingRequest: req,
    autoStart: process.env.BIOGENIUS_CHAT_AUTO_START !== "0",
    signal: req.signal,
  });
  return NextResponse.json(result);
}
