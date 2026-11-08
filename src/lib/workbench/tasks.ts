import { prisma } from "@/lib/db";
import { getPipeline } from "@/lib/pipelines/catalog";

/**
 * Sidebar task list.
 *
 * The workbench used to list `AnalysisPlan` rows only, which meant a thread
 * that never produced a plan (or produced it in a previous session) had no
 * presence in the left rail at all — starting a new analysis silently dropped
 * the previous one out of reach. A "task" is now the conversation itself, with
 * the plan it produced attached when there is one. Plans created before this
 * pairing existed have `conversationId = null` and are still surfaced on their
 * own so no history disappears after the migration.
 */
export type WorkbenchTask = {
  /** Stable row key: the conversation id, or `plan:<id>` for a plan with no thread. */
  id: string;
  /** Empty when the row is a legacy plan with no conversation attached. */
  conversationId: string;
  /** Empty while the thread has not drafted a plan yet. */
  planId: string;
  title: string;
  /** AnalysisPlan.status when a plan exists, otherwise "chat". */
  status: string;
  pipelineId: string;
  projectId: string;
  createdAt: string;
  /**
   * True once the turn finished and nothing is still executing, i.e. the row is
   * history rather than something waiting for the user. The sidebar used to put
   * every thread under 「等待输入」 forever, so answered tasks piled up there.
   */
  done: boolean;
};

/** Plan states that are still running (or waiting on an approval) for the user. */
const ACTIVE_PLAN_STATUSES = new Set(["draft", "confirmed", "running", "pending", "awaiting_approval", "queued"]);

const TITLE_MAX = 28;

/** Sidebar label for a thread: the first user turn, flattened and clipped. */
export function taskTitleFromQuery(query: string): string {
  const flat = (query || "").replace(/\s+/g, " ").trim();
  if (!flat) return "新分析任务";
  return flat.length > TITLE_MAX ? `${flat.slice(0, TITLE_MAX)}…` : flat;
}

function pipelineLabel(pipelineId: string): string {
  try {
    return getPipeline(pipelineId)?.name || "分析计划";
  } catch {
    return "分析计划";
  }
}

/**
 * Tasks for one account, newest first. Conversations and orphan plans are
 * merged so the rail keeps a single ordering regardless of which side of the
 * pairing a row came from.
 */
export async function listWorkbenchTasks(userId: string, take = 50): Promise<WorkbenchTask[]> {
  const conversations = await prisma.conversation.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take,
  });
  const convIds = conversations.map((c) => c.id);

  // First user turn gives a readable label for threads predating the stored
  // title; last activity time keeps the ordering meaningful across sessions.
  const firstByConv = new Map<string, string>();
  const lastByConv = new Map<string, Date>();
  const lastRoleByConv = new Map<string, string>();
  if (convIds.length) {
    const messages = await prisma.message.findMany({
      where: { conversationId: { in: convIds } },
      orderBy: { createdAt: "asc" },
      select: { conversationId: true, role: true, content: true, createdAt: true },
      take: 500,
    });
    for (const m of messages) {
      if (m.role === "user" && !firstByConv.has(m.conversationId)) firstByConv.set(m.conversationId, m.content);
      lastByConv.set(m.conversationId, m.createdAt);
      lastRoleByConv.set(m.conversationId, m.role);
    }
  }

  // Newest plan per conversation (a thread can draft several over a revision).
  const planByConv = new Map<string, { id: string; status: string; pipelineId: string }>();
  if (convIds.length) {
    const plans = await prisma.analysisPlan.findMany({
      where: { userId, conversationId: { in: convIds } },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, pipelineId: true, conversationId: true },
      take: 200,
    });
    for (const p of plans) {
      if (!p.conversationId || planByConv.has(p.conversationId)) continue;
      planByConv.set(p.conversationId, { id: p.id, status: p.status, pipelineId: p.pipelineId });
    }
  }

  const tasks: WorkbenchTask[] = conversations.map((c) => {
    const plan = planByConv.get(c.id);
    const at = lastByConv.get(c.id) || c.createdAt;
    const answered = lastRoleByConv.get(c.id) === "assistant";
    const stillRunning = Boolean(plan && ACTIVE_PLAN_STATUSES.has(plan.status));
    return {
      id: c.id,
      conversationId: c.id,
      planId: plan?.id || "",
      title: c.title || taskTitleFromQuery(firstByConv.get(c.id) || ""),
      status: plan?.status || "chat",
      pipelineId: plan?.pipelineId || "",
      projectId: c.projectId ?? "",
      createdAt: at.toISOString(),
      done: answered && !stillRunning,
    };
  });

  // Legacy plans (drafted before threads were recorded) still deserve a row.
  const orphanPlans = await prisma.analysisPlan.findMany({
    where: { userId, conversationId: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true, pipelineId: true, projectId: true, createdAt: true },
    take,
  });
  for (const p of orphanPlans) {
    tasks.push({
      id: `plan:${p.id}`,
      conversationId: "",
      planId: p.id,
      title: pipelineLabel(p.pipelineId),
      status: p.status,
      pipelineId: p.pipelineId,
      projectId: p.projectId ?? "",
      createdAt: p.createdAt.toISOString(),
      done: !ACTIVE_PLAN_STATUSES.has(p.status),
    });
  }

  return tasks.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, take);
}
