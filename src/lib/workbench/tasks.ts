import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { listAccessibleProjects } from "@/lib/projects/access";
import { sharedConversationRole } from "@/lib/workbench/conversation-access";
import { getPipeline } from "@/lib/pipelines/catalog";
import { prismaSessionStateStore } from "@/app/api/agent/sessions/_lib/session-state";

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
  /** 侧栏任务分组 id；空串＝未分组（仍在「等待输入」区）。 */
  groupId: string;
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
  groupId: string;
  createdAt: Date;
};

/** 首轮用户消息（标题兜底）+ 最后活动时间 + 最后一轮角色。 */
async function loadActivity(conversations: readonly ConversationRow[]) {
  const firstByConv = new Map<string, string>();
  const lastByConv = new Map<string, Date>();
  const lastRoleByConv = new Map<string, string>();
  const convIds = conversations.map((c) => c.id);
  if (!convIds.length) return { firstByConv, lastByConv, lastRoleByConv };

  // Fetch the latest message per conversation without a global ascending `take`
  // cap: an ascending cap (e.g. `take: 500`) silently drops the newest messages
  // once total messages across candidate threads exceed 500, misclassifying
  // answered conversations as "awaiting input" (`done: false`).
  const latestMessages = await prisma.message.findMany({
    where: { conversationId: { in: convIds } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    distinct: ["conversationId"],
    select: { conversationId: true, role: true, createdAt: true },
  });
  for (const m of latestMessages) {
    lastByConv.set(m.conversationId, m.createdAt);
    lastRoleByConv.set(m.conversationId, m.role);
  }

  // Only untitled conversations need the first user turn as a fallback title.
  const untitledIds = conversations.filter((c) => !c.title).map((c) => c.id);
  if (untitledIds.length) {
    const firstUserMessages = await prisma.message.findMany({
      where: { conversationId: { in: untitledIds }, role: "user" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      distinct: ["conversationId"],
      select: { conversationId: true, content: true },
    });
    for (const m of firstUserMessages) {
      firstByConv.set(m.conversationId, m.content);
    }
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

/**
 * 归档会话 id 集合：侧栏的归档过滤口径。
 *
 * 失败语义（跨代理约定）：`AgentSessionState` 的读写在表未迁移 / raw SQL 失败时
 * 会抛 `SessionStatePersistenceError`。**读路径只降级归档这一个维度** —— 返回空
 * 集、等价「全部未归档」，列表照常返回。原因：`GET /api/conversations` 不该因为
 * 归档状态读不到就整体 500，那会让用户看到空侧栏（正是本次缺陷的现象）；写入
 * 路径（新建会话）已由 `POST /api/conversations` 的 503 + 迁移提示拦住，读路径
 * 不重复拦。
 */
async function loadArchivedConversationIds(conversationIds: string[]): Promise<Set<string>> {
  const archived = new Set<string>();
  if (conversationIds.length === 0) return archived;
  try {
    const states = await prismaSessionStateStore().list(conversationIds);
    for (const [id, state] of states) {
      if (state.archivedAt) archived.add(id);
    }
  } catch (error) {
    console.error("[workbench-tasks] agent session state unavailable; treating all as not archived", error);
  }
  return archived;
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
    groupId: conversation.groupId ?? "",
    createdAt: at.toISOString(),
    done: answered && !stillRunning,
  };
}

export async function listWorkbenchTasks(userId: string, take = 50): Promise<WorkbenchTask[]> {
  const conversations = await prisma.conversation.findMany({
    // `parentSessionId: null` — a swarm member is a real session (S2.1), and a
    // 60-member run must not push 60 rows into the sidebar. Children are reachable
    // through their root's tree; the rail lists threads.
    where: { userId, parentSessionId: null },
    orderBy: { createdAt: "desc" },
    // Only the scalars the sidebar renders. Conversation also carries the
    // task's Markdown note (up to 100k chars); a full-row read would drag every
    // note body through the sidebar query for nothing.
    select: { id: true, userId: true, title: true, projectId: true, groupId: true, createdAt: true },
    take,
  });
  const activity = await loadActivity(conversations);
  const runs = await loadRuns(conversations.map((c) => c.id), userId);
  return conversations
    .map((c) => toWorkbenchTask(c, activity, runs))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, take);
}

/**
 * 成员可见的任务列表：自己的会话 + 受邀项目里的会话 + 工作区可见项目里的会话。
 *
 * 只读语义：非 owner 的行**不带 run / pipeline / 计费明细**，并统一标成
 * `done: true`（共享来的是归属人的历史，不是「等待你输入」的待办）。
 *
 * 归档：默认排除已归档会话（归档的语义就是「从最近列表里拿掉」），与
 * `/api/agent/user/sessions/recent` 同一口径。需要连归档一起看的老调用方可以
 * 传 `includeArchived = true`。
 */
export async function listWorkbenchTasksForViewer(
  userId: string,
  take = 50,
  projectId?: string,
  includeArchived = false,
): Promise<ViewerWorkbenchTask[]> {
  const projectRoles = new Map<string, "editor" | "viewer">();
  for (const project of await listAccessibleProjects(userId)) {
    const role = sharedConversationRole(project.role);
    if (role) projectRoles.set(project.id, role);
  }

  // 可见性两条分支原样保留：本人的全部会话，或共享进已加入项目的会话。
  const visibility: Prisma.ConversationWhereInput = {
    OR: [
      { userId },
      {
        projectId: { in: [...projectRoles.keys()] },
        sharedWithProjectId: { equals: prisma.conversation.fields.projectId },
      },
    ],
  };

  // 带项目过滤时，除了该项目内的会话，还要留下「本人且未归属项目」的会话：
  // `POST /api/agent/sessions/create` 与 `POST /api/conversations` 都允许建不带
  // 项目的快速任务（`projectId = null`）。硬过滤会让这些会话从侧栏永久消失，
  // 用户看到的现象就是「最近会话没保存下来」。
  const where: Prisma.ConversationWhereInput = projectId
    ? {
        AND: [
          // 子会话不进侧栏：成员是会话，rail 是线程（与下面无项目分支同一条规则）。
          { parentSessionId: null },
          { OR: [{ projectId }, { userId, projectId: null }] },
          visibility,
        ],
      }
    : { parentSessionId: null, ...visibility };

  // 共享会放大候选集：窗口留 4 倍再按「最后活动」精确排序取前 take 条。
  const conversations = await prisma.conversation.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: Math.max(take * 4, take),
    select: { id: true, userId: true, title: true, projectId: true, groupId: true, createdAt: true },
  });

  // 归档状态在附加表里（`AgentSessionState`），参与不了上面的 SQL 条件，
  // 因此在候选集上后置过滤。默认口径：归档行不进侧栏。
  // state store 不可用时只损失归档维度（`loadArchivedConversationIds` 返回空集），
  // 列表本身仍然可读 —— 读路径不该因为一张附加表就整体 500。
  const archivedIds = includeArchived ? new Set<string>() : await loadArchivedConversationIds(conversations.map((row) => row.id));

  const visible: Array<{ conversation: ConversationRow; role: WorkbenchTaskVisibility["role"] }> = [];
  for (const conversation of conversations) {
    if (archivedIds.has(conversation.id)) continue;
    if (conversation.userId === userId) {
      visible.push({ conversation, role: "owner" });
      continue;
    }
    if (!conversation.projectId) continue;
    const role = projectRoles.get(conversation.projectId);
    if (role) visible.push({ conversation, role });
  }

  const activity = await loadActivity(visible.map((row) => row.conversation));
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
