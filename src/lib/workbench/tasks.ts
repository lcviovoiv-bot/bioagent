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

/**
 * 共享可见性：这个会话对当前用户是什么角色、归属人是谁。
 *
 * 语义口径（与 `/api/conversations` 的契约一致）：**成员能读对话内容，不能写，
 * 不能看账本**。`role !== "owner"` 的行因此不带 run / pipeline / 计费明细 ——
 * 这些属于归属人的执行与账单，只在 owner 自己的列表里出现。
 */
export type WorkbenchTaskVisibility = {
  role: "owner" | "editor" | "viewer";
  /** 会话归属人，也就是 run、作业与账单的归属人。 */
  ownerUserId: string;
  /** 来自项目共享（成员或工作区可见），不是本人创建。 */
  shared: boolean;
};

export type ViewerWorkbenchTask = WorkbenchTask & WorkbenchTaskVisibility;

type ConversationRow = {
  id: string;
  userId: string;
  title: string | null;
  projectId: string | null;
  createdAt: Date;
};

/** 首轮用户消息（标题兜底）+ 最后活动时间 + 最后一轮角色。 */
async function loadActivity(convIds: string[]) {
  const firstByConv = new Map<string, string>();
  const lastByConv = new Map<string, Date>();
  const lastRoleByConv = new Map<string, string>();
  if (!convIds.length) return { firstByConv, lastByConv, lastRoleByConv };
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
  return { firstByConv, lastByConv, lastRoleByConv };
}

/** 每个会话最新的一次 run（线程每轮都可能新起草一个 run）与其封印管线。 */
async function loadRuns(convIds: string[], runUserId: string) {
  const runByConv = new Map<string, { id: string; status: string }>();
  const pipelineByRun = new Map<string, string>();
  if (!convIds.length) return { runByConv, pipelineByRun };
  const runs = await prisma.agentRun.findMany({
    where: { userId: runUserId, conversationId: { in: convIds } },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true, conversationId: true },
    take: 200,
  });
  for (const run of runs) {
    if (!run.conversationId || runByConv.has(run.conversationId)) continue;
    runByConv.set(run.conversationId, { id: run.id, status: run.status });
  }
  // One query for the sealed snapshots of exactly those runs.
  if (runByConv.size) {
    const revisions = await prisma.agentPlanRevision.findMany({
      where: { runId: { in: [...runByConv.values()].map((r) => r.id) }, revision: 1 },
      select: { runId: true, planJson: true },
    });
    for (const revision of revisions) pipelineByRun.set(revision.runId, pipelineOf(revision.planJson));
  }
  return { runByConv, pipelineByRun };
}

function toWorkbenchTask(
  conversation: ConversationRow,
  activity: Awaited<ReturnType<typeof loadActivity>>,
  runs: Awaited<ReturnType<typeof loadRuns>>,
): WorkbenchTask {
  const run = runs.runByConv.get(conversation.id);
  const at = activity.lastByConv.get(conversation.id) || conversation.createdAt;
  const answered = activity.lastRoleByConv.get(conversation.id) === "assistant";
  const stillRunning = Boolean(run && ACTIVE_RUN_STATUSES.has(run.status));
  return {
    id: conversation.id,
    conversationId: conversation.id,
    runId: run?.id || "",
    title: conversation.title || taskTitleFromQuery(activity.firstByConv.get(conversation.id) || ""),
    status: run?.status || "chat",
    // An unsealed run has no pipeline yet; fall back to a neutral label.
    pipelineId: run ? runs.pipelineByRun.get(run.id) || "" : "",
    projectId: conversation.projectId ?? "",
    createdAt: at.toISOString(),
    done: answered && !stillRunning,
  };
}

export async function listWorkbenchTasks(userId: string, take = 50): Promise<WorkbenchTask[]> {
  const conversations = await prisma.conversation.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    // Only the scalars the sidebar renders. Conversation also carries the
    // task's Markdown note (up to 100k chars); a full-row read would drag every
    // note body through the sidebar query for nothing.
    select: { id: true, userId: true, title: true, projectId: true, createdAt: true },
    take,
  });
  const activity = await loadActivity(conversations.map((c) => c.id));
  const runs = await loadRuns(conversations.map((c) => c.id), userId);
  return conversations
    .map((c) => toWorkbenchTask(c, activity, runs))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, take);
}

/**
 * 项目里 `workspaceAccess != ""` 且归属人与当前用户共享 active 组织的项目。
 *
 * 判据与 `resolveProjectAccess` 的 workspace 分支逐条一致（同组织 + 项目级
 * 可见性），只是这里一次性算出一批项目，避免每条会话一次 `sharesActiveOrganization`。
 */
async function workspaceSharedProjects(userId: string): Promise<Map<string, "editor" | "viewer">> {
  const out = new Map<string, "editor" | "viewer">();
  const memberships = await prisma.organizationMember.findMany({
    where: { userId, status: "active" },
    select: { organizationId: true },
  });
  if (!memberships.length) return out;
  const organizations = await prisma.organization.findMany({
    where: { id: { in: memberships.map((row) => row.organizationId) }, status: "active" },
    select: { id: true },
  });
  if (!organizations.length) return out;
  const peers = await prisma.organizationMember.findMany({
    where: {
      organizationId: { in: organizations.map((org) => org.id) },
      status: "active",
      userId: { not: userId },
    },
    select: { userId: true },
  });
  const peerIds = [...new Set(peers.map((row) => row.userId))];
  if (!peerIds.length) return out;
  const projects = await prisma.project.findMany({
    where: { userId: { in: peerIds }, workspaceAccess: { in: ["editor", "viewer"] } },
    select: { id: true, workspaceAccess: true },
  });
  for (const project of projects) {
    if (project.workspaceAccess === "editor" || project.workspaceAccess === "viewer") {
      out.set(project.id, project.workspaceAccess);
    }
  }
  return out;
}

/**
 * 成员可见的任务列表：自己的会话 + 受邀项目里的会话 + 工作区可见项目里的会话。
 *
 * 只读语义：非 owner 的行**不带 run / pipeline / 计费明细**，并统一标成
 * `done: true`（共享来的是归属人的历史，不是「等待你输入」的待办）。
 */
export async function listWorkbenchTasksForViewer(userId: string, take = 50): Promise<ViewerWorkbenchTask[]> {
  const memberships = await prisma.projectMember.findMany({
    where: { userId },
    select: { projectId: true, role: true },
  });
  const memberRoleByProject = new Map<string, "editor" | "viewer">();
  for (const row of memberships) {
    if (row.role === "editor" || row.role === "viewer") memberRoleByProject.set(row.projectId, row.role);
  }
  const workspaceRoleByProject = await workspaceSharedProjects(userId);

  const or: {
    userId?: string;
    projectId?: { in: string[] };
  }[] = [{ userId }];
  if (memberRoleByProject.size) or.push({ projectId: { in: [...memberRoleByProject.keys()] } });
  if (workspaceRoleByProject.size) or.push({ projectId: { in: [...workspaceRoleByProject.keys()] } });

  // 共享会放大候选集：窗口留 4 倍再按「最后活动」精确排序取前 take 条。
  const conversations = await prisma.conversation.findMany({
    where: { OR: or },
    orderBy: { createdAt: "desc" },
    take: Math.max(take * 4, take),
    select: { id: true, userId: true, title: true, projectId: true, createdAt: true },
  });

  const visible: Array<{ conversation: ConversationRow; role: WorkbenchTaskVisibility["role"] }> = [];
  for (const conversation of conversations) {
    if (conversation.userId === userId) {
      visible.push({ conversation, role: "owner" });
      continue;
    }
    if (!conversation.projectId) continue;
    const memberRole = memberRoleByProject.get(conversation.projectId);
    if (memberRole) {
      visible.push({ conversation, role: memberRole });
      continue;
    }
    const workspaceRole = workspaceRoleByProject.get(conversation.projectId);
    if (workspaceRole) visible.push({ conversation, role: workspaceRole });
  }

  const activity = await loadActivity(visible.map((row) => row.conversation.id));
  const ownedIds = visible.filter((row) => row.role === "owner").map((row) => row.conversation.id);
  // 只在 owner 自己的会话上读 run：共享行不能带出归属人的执行/账单细节。
  const runs = await loadRuns(ownedIds, userId);
  const noRuns = { runByConv: new Map<string, { id: string; status: string }>(), pipelineByRun: new Map<string, string>() };

  return visible
    .map(({ conversation, role }) => {
      const task = toWorkbenchTask(conversation, activity, role === "owner" ? runs : noRuns);
      return {
        ...task,
        runId: role === "owner" ? task.runId : "",
        status: role === "owner" ? task.status : "chat",
        pipelineId: role === "owner" ? task.pipelineId : "",
        done: role === "owner" ? task.done : true,
        role,
        ownerUserId: conversation.userId,
        shared: role !== "owner",
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, take);
}

/** Kept for callers that only need a human label for a pipeline id. */
export { pipelineLabel };
