import { prisma } from "@/lib/db";
import { getPipeline } from "@/lib/pipelines/catalog";

/**
 * Sidebar task list.
 *
 * A task is a thread plus the newest run it produced. There is no plan row any
 * more: the run *is* the unit of work, so the rail reads `AgentRun` directly and
 * takes the pipeline identity from its sealed revision 1. Threads that never
 * drafted a run still show up — a row per conversation is what makes them
 * reachable again after a session ends.
 */
export type WorkbenchTask = {
  /** Stable row key: the conversation id. */
  id: string;
  conversationId: string;
  /** Empty while the thread has not drafted a run yet. */
  runId: string;
  title: string;
  /** AgentRun.status when a run exists, otherwise "chat". */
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

/** Run states that are still the user's problem (running, or awaiting a click). */
const ACTIVE_RUN_STATUSES = new Set(["queued", "running", "waiting_for_approval", "execution_unknown"]);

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

/** The pipeline a run was sealed with, read from its revision 1 snapshot. */
function pipelineOf(planJson: string): string {
  try {
    const snapshot = JSON.parse(planJson) as { pipelineId?: unknown };
    return typeof snapshot.pipelineId === "string" ? snapshot.pipelineId : "";
  } catch {
    return "";
  }
}

export async function listWorkbenchTasks(userId: string, take = 50): Promise<WorkbenchTask[]> {
  const conversations = await prisma.conversation.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    // Only the scalars the sidebar renders. Conversation also carries the
    // task's Markdown note (up to 100k chars); a full-row read would drag every
    // note body through the sidebar query for nothing.
    select: { id: true, title: true, projectId: true, createdAt: true },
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

  // Newest run per conversation: a thread may draft a run per turn.
  const runByConv = new Map<string, { id: string; status: string }>();
  if (convIds.length) {
    const runs = await prisma.agentRun.findMany({
      where: { userId, conversationId: { in: convIds } },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, conversationId: true },
      take: 200,
    });
    for (const run of runs) {
      if (!run.conversationId || runByConv.has(run.conversationId)) continue;
      runByConv.set(run.conversationId, { id: run.id, status: run.status });
    }
  }

  // One query for the sealed snapshots of exactly those runs.
  const pipelineByRun = new Map<string, string>();
  if (runByConv.size) {
    const revisions = await prisma.agentPlanRevision.findMany({
      where: { runId: { in: [...runByConv.values()].map((r) => r.id) }, revision: 1 },
      select: { runId: true, planJson: true },
    });
    for (const revision of revisions) pipelineByRun.set(revision.runId, pipelineOf(revision.planJson));
  }

  return conversations
    .map((c) => {
      const run = runByConv.get(c.id);
      const at = lastByConv.get(c.id) || c.createdAt;
      const answered = lastRoleByConv.get(c.id) === "assistant";
      const stillRunning = Boolean(run && ACTIVE_RUN_STATUSES.has(run.status));
      return {
        id: c.id,
        conversationId: c.id,
        runId: run?.id || "",
        title: c.title || taskTitleFromQuery(firstByConv.get(c.id) || ""),
        status: run?.status || "chat",
        // An unsealed run has no pipeline yet; fall back to a neutral label.
        pipelineId: run ? pipelineByRun.get(run.id) || "" : "",
        projectId: c.projectId ?? "",
        createdAt: at.toISOString(),
        done: answered && !stillRunning,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, take);
}

/** Kept for callers that only need a human label for a pipeline id. */
export { pipelineLabel };
