import { prisma } from "@/lib/db";
import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { ClarificationHttpError, runClarificationTurn, runZhisheng } from "@/lib/agent/engine";
import { findReplayableTurn } from "@/lib/agent/chat-turn-replay";
import type { ClarificationError } from "@/lib/agent/clarification-contract";
import { loadConversationView, loadSharedConversationView } from "@/lib/agent/chat-message-view";
import { parseWorkbenchMode } from "@/lib/workbench/mode";
import { CLARIFICATION_DISABLED_CODE, CLARIFICATION_DISABLED_MESSAGE, clarificationDisabled } from "@/lib/agent/a1/clarification-mode";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";
import { validateModelTier } from "@/lib/agent/biomni/model-tier";
import { parseAttachmentIds } from "@/lib/agent/chat-attachments";
import { canWriteConversation, resolveConversationAccess } from "@/lib/workbench/conversation-access";
import { ProjectScopeError } from "@/lib/projects/access";
import { readRequestProjectId } from "@/lib/projects/request-scope";
import { parseAgentSwarm } from "@/lib/conversations/swarm";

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
  // 共享任务：成员能读，读模型按归属人的行取数（角色不在这里返回，写判定在 POST）。
  const resolved = await resolveConversationAccess(userId, conversationId);
  if (resolved.kind !== "ok") return NextResponse.json({ conversationExists: false, messages: [] });
  const view = resolved.access.role === "owner"
    ? await loadConversationView({ conversationId, userId })
    : await loadSharedConversationView({ conversationId, ownerUserId: resolved.access.conversation.userId });
  if (!view) return NextResponse.json({ conversationExists: false, messages: [] });
  // `conversation` is the same read model GET /api/conversations/[id] returns
  // (title/projectId/createdAt/skill), so the task page can restore its topbar
  // skill label from the thread itself after a reload or a new tab.
  return NextResponse.json({ conversationExists: true, conversation: view.conversation, messages: view.messages });
}

export async function POST(req: Request) {
  const blocked = maintenanceBlocked("chat");
  if (blocked) return blocked;
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  let body: {
    projectId?: string;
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
  };
  // Malformed JSON is a client error, not a server crash: answer with the same
  // envelope the SSE route uses instead of letting SyntaxError become a 500.
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  // Validate shape before property reads: JSON `null`/`[]`/primitives must be
  // 400s, never TypeError from a later field access.
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  // Validate before touching string methods / Prisma: wrong types are 400s,
  // never TypeError or Prisma validation 500s.
  if (body.projectId !== undefined) {
    if (typeof body.projectId !== "string" || !body.projectId || body.conversationId) {
      return NextResponse.json({ error: "invalid projectId" }, { status: 400 });
    }
    const owned = await prisma.project.findFirst({ where: { id: body.projectId, userId }, select: { id: true } });
    if (!owned) return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }
  if (body.query !== undefined && typeof body.query !== "string") {
    return NextResponse.json({ error: "query required" }, { status: 400 });
  }
  if (body.conversationId !== undefined && typeof body.conversationId !== "string") {
    return NextResponse.json({ error: "invalid conversationId" }, { status: 400 });
  }
  if (body.clarification !== undefined && (!body.clarification || typeof body.clarification !== "object" || Array.isArray(body.clarification))) {
    return NextResponse.json({ error: "invalid clarification" }, { status: 400 });
  }
  if (body.runId !== undefined && typeof body.runId !== "string") {
    return NextResponse.json({ error: "invalid runId" }, { status: 400 });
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
  // Explicit project for a NEW thread; an existing thread keeps its own project.
  const projectId = readRequestProjectId(body.projectId, body.project_id);
  if (projectId === "invalid") {
    return NextResponse.json({ error: "invalid projectId" }, { status: 400 });
  }
  // 上游只在为 true 时带 `agent_swarm`；这里也只用严格布尔（"true"/1 是 400，
  // 不做隐式转换），并且只在新建会话时落库（见 engine.runZhisheng）。
  const agentSwarm = parseAgentSwarm(body.agent_swarm, body.agentSwarm);
  if (!agentSwarm.ok) {
    return NextResponse.json({ error: agentSwarm.error }, { status: 400 });
  }
  const skills = Array.isArray(body.skills)
    ? body.skills.filter((skill): skill is string => typeof skill === "string" && skill.trim().length > 0).slice(0, 3)
    : undefined;
  const mode = parseWorkbenchMode(body.mode) ?? undefined;

  // 写入面：共享任务只读（语义：成员能读对话，不能写，不能看账本）。
  // 判定必须在服务端 —— 引擎按 `Conversation.userId` 过滤，若放行 editor/viewer
  // 过去，要么另起一个幽灵会话，要么把消息写进别人的线程。
  if (body.conversationId) {
    const resolved = await resolveConversationAccess(userId, body.conversationId);
    if (resolved.kind === "forbidden") {
      return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
    }
    if (resolved.kind === "ok" && !canWriteConversation(resolved.access.role)) {
      return NextResponse.json(
        { code: "shared_task_read_only", error: "共享任务只读，不能发消息" },
        { status: 403 },
      );
    }
    // missing: 保持旧行为（引擎会为这一轮新建会话）。
  }

  // Clarification submissions are their own path: they never classify the
  // displayed query as a new intent and never reach the lock-plan route.
  if (body.clarification !== undefined) {
    if (!body.conversationId) {
      return NextResponse.json({ error: "conversationId required for clarification" }, { status: 400 });
    }
    // Clarification stays available under every gate (Biomni Lab parity).
    // Keep the branch so a future hard-disable flag still returns the shared envelope.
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

  let result;
  try {
    result = await runZhisheng({
      query: queryText,
      userId,
      conversationId: body.conversationId,
      projectId: projectId ?? undefined,
      mode,
      runId: body.runId,
      skills,
      attachmentIds,
      billingRequest: req,
      modelTier: modelTier.tier,
      signal: req.signal,
      ...(agentSwarm.value ? { agentSwarm: true } : {}),
    });
  } catch (e) {
    // 显式项目不可写：404/403，如实回给调用方，不静默改投默认项目。
    if (e instanceof ProjectScopeError) {
      return NextResponse.json({ code: e.code, error: e.message }, { status: e.status });
    }
    throw e;
  }
  return NextResponse.json(result);
}
