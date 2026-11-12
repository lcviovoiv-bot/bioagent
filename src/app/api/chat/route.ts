import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { ClarificationHttpError, runClarificationTurn, runZhisheng } from "@/lib/agent/engine";
import { findReplayableTurn } from "@/lib/agent/chat-turn-replay";
import type { ClarificationError } from "@/lib/agent/clarification-contract";
import { loadConversationView } from "@/lib/agent/chat-message-view";
import { parseWorkbenchMode } from "@/lib/workbench/mode";
import { CLARIFICATION_DISABLED_CODE, CLARIFICATION_DISABLED_MESSAGE, clarificationDisabled } from "@/lib/agent/a1/clarification-mode";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";
import { envAutoStartDefault, resolveAutoStart } from "@/lib/runtime/auto-mode";
import { readCapabilities } from "@/lib/runtime/capabilities";
import { validateModelTier } from "@/lib/agent/biomni/model-tier";
import { parseAttachmentIds } from "@/lib/agent/chat-attachments";

/** Shared error envelope for JSON errors: `code/message/retryable`. */
function clarificationErrorBody(e: ClarificationHttpError): ClarificationError {
  return { code: e.code, message: e.message, retryable: e.retryable };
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
  // be able to tell that apart from "thread deleted / not yours". The shared
  // read model is also used by GET /api/conversations/[id], so both views agree.
  const view = await loadConversationView({ conversationId, userId });
  if (!view) return NextResponse.json({ conversationExists: false, messages: [] });
  return NextResponse.json({ conversationExists: true, messages: view.messages });
}

export async function POST(req: Request) {
  const blocked = maintenanceBlocked("chat");
  if (blocked) return blocked;
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  let body: {
    query?: string;
    conversationId?: string;
    mode?: string;
    planId?: string;
    skills?: unknown;
    clarification?: unknown;
    autoStart?: unknown;
    /** WP7-a: optional standard/fast/max tier; absent means `standard`. */
    modelTier?: unknown;
    /** Q1: project-file IDs of the uploads attached to this message. */
    attachmentIds?: unknown;
  };
  // Malformed JSON is a client error, not a server crash: answer with the same
  // envelope the SSE route uses instead of letting SyntaxError become a 500.
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  // Validate shape before property reads: JSON `null`/`[]`/primitives must be
  // 400s, never TypeError from `body.autoStart` (or later field access).
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  const autoStart = resolveAutoStart(body.autoStart, readCapabilities().autoMode, envAutoStartDefault());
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
  // WP7-a: only the three contract tiers are accepted. Absent means `standard`
  // (the pre-tier behaviour); a present unknown value is a 400, never a
  // silent downgrade or a guessed model.
  const modelTier = validateModelTier(body.modelTier);
  if (!modelTier.ok) {
    return NextResponse.json({ error: "invalid modelTier" }, { status: 400 });
  }
  // Q1: a malformed attachment list is a 400 before any turn work, never a
  // silent fallback to the project's newest files.
  const attachmentIds = parseAttachmentIds(body.attachmentIds);
  if (attachmentIds === null) {
    return NextResponse.json({ error: "invalid attachmentIds" }, { status: 400 });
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
    // WP2-5: the Biomni gate has no clarification step. Refuse the submission
    // with an explicit code before touching the dialogue/ledger path; saved
    // cards in history stay readable.
    if (clarificationDisabled()) {
      return NextResponse.json(
        { code: CLARIFICATION_DISABLED_CODE, message: CLARIFICATION_DISABLED_MESSAGE, retryable: false },
        { status: 409 },
      );
    }
    try {
      const result = await runClarificationTurn({
        userId,
        conversationId: body.conversationId,
        submission: body.clarification,
        mode,
        billingRequest: req,
        autoStart,
        modelTier: modelTier.tier,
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

  const queryText = (body.query ?? "").trim() || (attachmentIds.length ? "请查看附件中的图片。" : "");
  if (!queryText) return NextResponse.json({ error: "query required" }, { status: 400 });

  // Same retry guard as the SSE route: a turn that already answered must not be
  // executed (and charged) a second time.
  if (body.conversationId) {
    const replay = await findReplayableTurn({
      userId,
      conversationId: body.conversationId,
      query: queryText,
      attachmentIds,
    });
    if (replay) {
      return NextResponse.json({
        reply: replay.reply,
        cards: replay.cards,
        ...(replay.thinking?.length ? { thinking: replay.thinking } : {}),
        ...(replay.a1Events?.length ? { a1Events: replay.a1Events } : {}),
        ...(replay.traceEvents?.length ? { traceEvents: replay.traceEvents } : {}),
        conversationId: body.conversationId,
        mode,
        replayed: true,
      });
    }
  }

  const result = await runZhisheng({
    query: queryText,
    userId,
    conversationId: body.conversationId,
    mode,
    planId: body.planId,
    skills,
    attachmentIds,
    billingRequest: req,
    autoStart,
    modelTier: modelTier.tier,
    signal: req.signal,
  });
  return NextResponse.json(result);
}
