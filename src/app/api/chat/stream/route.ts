import { NextResponse } from "next/server";
import { findReplayableTurn } from "@/lib/agent/chat-turn-replay";
import { followRunEvents, runEventLabel } from "@/lib/agent/run-follow";
import { prisma } from "@/lib/db";
import { clarificationCodeMessage, ClarificationHttpError, runClarificationTurn, runZhisheng } from "@/lib/agent/engine";
import { preflightClarificationSubmission } from "@/lib/agent/clarification-state";
import { recoverProcessingTurn } from "@/lib/agent/clarification-recovery";
import { requireLinkedUser } from "@/lib/control/session-user";
import { redactChatError } from "@/lib/agent/public-chat-error";
import { parseWorkbenchMode } from "@/lib/workbench/mode";
import { replayTurnFrames, sendTurnFrames } from "@/lib/agent/chat-turn-frames";
import { sseResponse } from "@/lib/agent/sse-response";
import { CLARIFICATION_DISABLED_CODE, CLARIFICATION_DISABLED_MESSAGE, clarificationDisabled } from "@/lib/agent/a1/clarification-mode";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";
import { validateModelTier } from "@/lib/agent/biomni/model-tier";
import { parseAttachmentIds } from "@/lib/agent/chat-attachments";
import { canWriteConversation, resolveConversationAccess } from "@/lib/workbench/conversation-access";
import { ensureProject, ProjectScopeError } from "@/lib/hpc/jobs";
import { readRequestProjectId } from "@/lib/projects/request-scope";
import { parseAgentSwarm } from "@/lib/conversations/swarm";

/**
 * SSE progress stream (BioMaster "thinking process" parity).
 *
 * BioMaster shows worker calls + status cards as the four-agent pipeline runs.
 * BioAgent previously returned a single synchronous `cards` payload, so the
 * user saw nothing until the whole turn finished. This endpoint emits the same
 * work as an ordered event stream so the chat can render the thinking process:
 *
 *   stage    → coarse phase transition (e.g. 解析意图 → 交给 A1 执行 → 完成)
 *   thinking → one visible reasoning step from a tool-calling round
 *   a1       → strict A1 event (thinking / execute / observation / solution)
 *   reply    → the final assistant text (may arrive before cards)
 *   cards  → the structured cards payload
 *   done   → terminal event with conversationId
 *   error  → failure of the turn
 *
 * The heavy lifting still happens in runZhisheng; this route only narrates it.
 *
 * Clarification submissions are preflighted BEFORE the stream opens so bad,
 * foreign, expired or already-consumed cards come back as real HTTP errors
 * instead of a 200 with an error event. Errors that only appear once a turn is
 * already running keep using the existing `error` event.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const blocked = maintenanceBlocked("chat.stream");
  if (blocked) return blocked;
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  let body: {
    query?: string;
    conversationId?: string;
    mode?: string;
    runId?: string;
    skills?: unknown;
    clarification?: unknown;
    /** WP7-a: optional standard/fast/max tier; absent means `standard`. */
    modelTier?: unknown;
    /** Q1: project-file IDs of the uploads attached to this message. */
    attachmentIds?: unknown;
    /** 新会话的显式项目；已有会话仍以自身 projectId 为准。 */
    projectId?: unknown;
    project_id?: unknown;
    /** Biomni Swarm: upstream wire name. Only `true` turns swarm on. */
    agent_swarm?: unknown;
    /** Same switch, repo-style camelCase spelling. */
    agentSwarm?: unknown;
    /** Optional Auto mode flag from composer run options (backward-compatible). */
    autoMode?: unknown;
    auto_mode?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonError("invalid json", 400);
  }
  // Validate shape before property reads: JSON `null`/`[]`/primitives must be
  // 400s, never TypeError from a later field access.
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonError("invalid body", 400);
  }
  // Validate before `.trim()` / Prisma: wrong types answer 400 JSON, never an
  // unhandled TypeError. The SSE stream is still opened only for a valid body.
  if (body.projectId !== undefined) {
    if (typeof body.projectId !== "string" || !body.projectId || body.conversationId) {
      return NextResponse.json({ error: "invalid projectId" }, { status: 400 });
    }
    const owned = await prisma.project.findFirst({ where: { id: body.projectId, userId }, select: { id: true } });
    if (!owned) return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }
  if (body.query !== undefined && typeof body.query !== "string") {
    return jsonError("query required", 400);
  }
  if (body.conversationId !== undefined && typeof body.conversationId !== "string") {
    return jsonError("invalid conversationId", 400);
  }
  if (body.clarification !== undefined && (!body.clarification || typeof body.clarification !== "object" || Array.isArray(body.clarification))) {
    return jsonError("invalid clarification", 400);
  }
  if (body.runId !== undefined && typeof body.runId !== "string") {
    return jsonError("invalid runId", 400);
  }
  if (body.mode !== undefined && typeof body.mode !== "string") {
    return jsonError("invalid mode", 400);
  }
  // WP7-a: same strict tier contract as the JSON route — absent = standard,
  // any other value is a 400 before the SSE stream opens.
  const modelTier = validateModelTier(body.modelTier);
  if (!modelTier.ok) {
    return jsonError("invalid modelTier", 400);
  }
  // Q1: validate the attachment-ID list before any turn work; a bad body is a
  // 400 here, never a silent fallback to the newest project files.
  const attachmentIds = parseAttachmentIds(body.attachmentIds);
  if (attachmentIds === null) {
    return jsonError("invalid attachmentIds", 400);
  }
  const projectId = readRequestProjectId(body.projectId, body.project_id);
  if (projectId === "invalid") {
    return jsonError("invalid projectId", 400);
  }
  // 上游只在为 true 时带 `agent_swarm`；非布尔一律 400，且在打开 SSE 之前就拒绝，
  // 免得客户端先收到 200 再收到 error 事件。
  const agentSwarm = parseAgentSwarm(body.agent_swarm, body.agentSwarm);
  if (!agentSwarm.ok) return jsonError(agentSwarm.error, 400);

  const skills = Array.isArray(body.skills)
    ? body.skills.filter((skill): skill is string => typeof skill === "string" && skill.trim().length > 0).slice(0, 3)
    : undefined;
  const mode = parseWorkbenchMode(body.mode) ?? undefined;
  const isClarification = body.clarification !== undefined;

  // 写入面：共享任务只读。与 JSON 路由同一口径，且在打开 SSE 之前就拒绝，
  // 免得客户端收到 200 + error 事件后误以为这一轮已经跑过。
  if (body.conversationId) {
    const resolved = await resolveConversationAccess(userId, body.conversationId);
    if (resolved.kind === "forbidden") return jsonError("conversation_not_found", 404);
    if (resolved.kind === "ok" && !canWriteConversation(resolved.access.role)) {
      return NextResponse.json(
        { code: "shared_task_read_only", error: "共享任务只读，不能发消息" },
        { status: 403 },
      );
    }
  }

  if (isClarification) {
    if (!body.conversationId) return jsonError("conversationId required for clarification", 400);
    // Clarification stays available under every gate (Biomni Lab parity).
    if (clarificationDisabled()) {
      return NextResponse.json(
        { code: CLARIFICATION_DISABLED_CODE, message: CLARIFICATION_DISABLED_MESSAGE, retryable: false },
        { status: 409 },
      );
    }
    const preflight = await preflightClarificationSubmission({
      userId,
      conversationId: body.conversationId,
      submission: body.clarification,
    });
    if (preflight.kind === "error") {
      // A stuck `processing` card whose result is already persisted can be
      // replayed right now (no model, no plan, no charge) instead of returning
      // a forever-stuck 409. Otherwise keep the preflight HTTP error.
      if (preflight.code === "clarification_processing") {
        const recovery = await recoverProcessingTurn({
          userId,
          conversationId: body.conversationId,
          submission: body.clarification,
        });
        if (recovery.kind === "recovered") {
          const conversationId = body.conversationId;
          return sseResponse(
            async (send) => {
              sendTurnFrames(send, replayTurnFrames(
                { reply: recovery.reply, cards: recovery.cards, traceEvents: recovery.traceEvents },
                { conversationId, clarificationState: recovery.state, replayed: true },
              ));
            },
            { signal: req.signal },
          );
        }
      }
      // Shared `ClarificationError` envelope: code/message/retryable. The code
      // string carries the `clarification_` prefix from the shared contract.
      return NextResponse.json(
        { code: preflight.code, message: clarificationCodeMessage(preflight.code), retryable: preflight.retryable ?? false },
        { status: preflight.status },
      );
    }
    if (preflight.kind === "replay") {
      // An idempotent retry replays the stored result: no model call, no plan.
      const conversationId = body.conversationId;
      return sseResponse(
        async (send) => {
          sendTurnFrames(send, replayTurnFrames(
            { reply: preflight.reply, cards: preflight.cards, traceEvents: preflight.traceEvents },
            { conversationId, clarificationState: preflight.state, replayed: true },
          ));
        },
        { signal: req.signal },
      );
    }
  } else if (!(body.query ?? "").trim() && !attachmentIds.length) {
    return jsonError("query required", 400);
  }

  const conversationId = body.conversationId;
  // A new thread's explicit project is validated before the stream opens: the
  // caller gets a real 404/403 instead of a 200 with a redacted error frame.
  if (!conversationId && projectId) {
    try {
      await ensureProject(userId, { projectId });
    } catch (e) {
      if (e instanceof ProjectScopeError) return jsonError(e.code, e.status);
      throw e;
    }
  }
  const query =
    (body.query ?? "").trim() ||
    (attachmentIds.length ? await attachmentOnlyQuery(userId, attachmentIds) : "");

  // A retried turn (the client lost the stream after the server finished) must
  // replay the stored answer instead of drafting a second plan, run and freeze.
  if (!isClarification && conversationId && query.trim()) {
    const replay = await findReplayableTurn({ userId, conversationId, query, attachmentIds });
    if (replay) {
      return sseResponse(
        async (send) => {
          sendTurnFrames(send, replayTurnFrames(replay, { conversationId, replayed: true }));
        },
        { signal: req.signal },
      );
    }
  }

  return sseResponse(async (send, signal) => {
    send("stage", { phase: "accepted", label: "已接收请求" });
    try {
      const result = isClarification
        ? await runClarificationTurn({
            userId,
            conversationId: conversationId as string,
            submission: body.clarification,
            mode,
            billingRequest: req,
            modelTier: modelTier.tier,
            signal,
            onProgress: (event) => send("stage", event),
            onThinking: (step) => send("thinking", step),
            onA1Event: (event) => send("a1", event),
            onTrace: (event) => send("trace", event),
          })
        : await runZhisheng({
            query,
            userId,
            conversationId,
            projectId: projectId ?? undefined,
            mode,
            runId: body.runId,
            skills,
            attachmentIds,
            billingRequest: req,
            modelTier: modelTier.tier,
            signal,
            ...(agentSwarm.value ? { agentSwarm: true } : {}),
            onProgress: (event) => send("stage", event),
            onThinking: (step) => send("thinking", step),
            onA1Event: (event) => send("a1", event),
            onTrace: (event) => send("trace", event),
          });

      send("reply", { reply: result.reply });
      send("cards", { cards: result.cards });

      // Biomni streams the agent's steps into the same conversation. Once this
      // turn started a run, follow its persisted events so the chat shows what
      // the agent is doing instead of only a run id.
      const runCard = result.cards.find((card) => typeof card === "object" && card !== null && (card as { kind?: string }).kind === "run");
      const runIdRaw = (runCard as { runId?: unknown } | undefined)?.runId;
      const runId: string | null = typeof runIdRaw === "string" ? runIdRaw : null;
      if (runId) {
        const followMs = Number(process.env.BIOMNI_CHAT_FOLLOW_RUN_MS || 120_000);
        await followRunEvents({
          runId,
          signal,
          timeoutMs: Number.isFinite(followMs) && followMs > 0 ? followMs : 120_000,
          fetchEvents: async (sinceSeq) => {
            const rows = await prisma.agentRunEvent.findMany({
              where: { runId, seq: { gt: sinceSeq } },
              orderBy: { seq: "asc" },
              take: 50,
              select: { seq: true, type: true, payloadJson: true },
            });
            return rows.map((row) => {
              let payload: unknown = {};
              try { payload = JSON.parse(row.payloadJson || "{}"); } catch { payload = {}; }
              return { seq: row.seq, type: row.type, payload };
            });
          },
          onEvent: (event) => send("stage", { phase: "run", label: runEventLabel(event), eventType: event.type, seq: event.seq }),
        }).catch(() => undefined);
      }

      send("stage", { phase: "done", label: "本轮回复已完成" });
      send("done", {
        conversationId: result.conversationId,
        mode: result.mode,
        ...("clarificationState" in result ? { clarificationState: result.clarificationState } : {}),
        ...("replayed" in result ? { replayed: result.replayed } : {}),
      });
    } catch (e) {
      // The client left mid-turn: nobody can receive an error frame, and the
      // SSE writer would drop it anyway. Stop instead of reporting a failure.
      if (signal.aborted) return;
      // Only the clarification contract carries a user-safe message. Every other
      // failure is redacted before it reaches the browser (provider/database
      // detail stays in the server log) while keeping the same event shape.
      if (e instanceof ClarificationHttpError) {
        send("error", { code: e.code, message: e.message, retryable: e.retryable });
      } else {
        // The name alone left the operator unable to tell "wallet refused a
        // write" from "the model provider timed out": both arrive as one word.
        // A machine-shaped code (letters, digits, `_ . : -`, no spaces) is kept,
        // anything else is dropped so prose and provider detail never land in
        // the log. Operation names are camelCase (`settleBill`), so letters are
        // allowed both cases; the browser still only sees the redacted contract.
        const named = e instanceof Error ? e.name : typeof e;
        const raw = e instanceof Error ? e.message : "";
        const code = /^[A-Za-z0-9_.:-]{1,80}$/.test(raw) ? raw : "detail_redacted";
        console.error("chat_stream_turn_failed", named, code);
        send("error", redactChatError(e));
      }
    }
  }, { signal: req.signal });
}

const ATTACHMENT_IMAGE_NAME = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i;
const ATTACHMENT_TABLE_NAME = /\.(csv|tsv|xlsx?|txt)$/i;

/**
 * The replayed user turn for a send that carried files but no text.
 *
 * It used to be「请查看附件中的图片。」verbatim for every attachment list, so a
 * CSV arrived as an image request. The wording is a request for the work and
 * nothing more: it never claims the files are mounted, staged, uploaded or
 * otherwise readable by the execution environment.
 */
async function attachmentOnlyQuery(userId: string, attachmentIds: string[]): Promise<string> {
  const names = await prisma.projectFile
    .findMany({ where: { id: { in: attachmentIds }, project: { userId } }, select: { name: true } })
    .then((rows) => rows.map((row) => row.name))
    .catch(() => [] as string[]);
  const images = names.filter((name) => ATTACHMENT_IMAGE_NAME.test(name)).length;
  const tables = names.filter((name) => ATTACHMENT_TABLE_NAME.test(name)).length;
  if (images && !tables) return "请查看附件中的图片。";
  if (tables && !images) return "请分析我上传的表格。";
  if (images && tables) return "请分析我上传的图片和表格。";
  if (names.length) return "请分析我上传的文件。";
  return "请分析我上传的附件。";
}

function jsonError(error: string, status: number) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

