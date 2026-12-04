/**
 * 会话聚合的 Prisma 查询层。
 *
 * 一次列表要把三张表的信息拼成一条 `SessionSummary`：
 *  * `Conversation` —— 标题、项目、技能；
 *  * `AgentRun` —— 运行态（派生 `status`）；
 *  * `AgentSessionState` —— 归档 / 可见性 / fork 血缘（additive 表，见
 *    `session-state.ts`）。
 *
 * 归档过滤是**内存后置**的：`archivedAt` 在附加表里，SQL 侧无法参与分页条件。
 * 代价是「取一页再过滤」，所以把 `take` 放大一档再截断；单用户会话量级下这点
 * 冗余可以接受，真要精确分页得先把列并进 `Conversation`（已写在迁移草案里）。
 */
import { prisma } from "@/lib/db";
import { resolveModelIdentity } from "@/lib/agent/model-identity";
import { writeModelIdentity } from "@/lib/agent/model-identity-store";
import { resolveProfileRoute } from "@/lib/models/router";
import {
  deriveSessionStatus,
  isSessionStatus,
  type SessionStatus,
  type SessionSummary,
} from "./sessions";
import {
  prismaSessionStateStore,
  type SessionState,
  type SessionStateStore,
} from "./session-state";

const CONVERSATION_SELECT = {
  id: true,
  projectId: true,
  title: true,
  skill: true,
  createdAt: true,
} as const;

type ConversationRow = {
  id: string;
  projectId: string | null;
  title: string | null;
  skill: string | null;
  createdAt: Date;
};

const EMPTY_STATE: SessionState = {
  archivedAt: null,
  visibility: "",
  forkedFromId: null,
  pingedAt: null,
  options: {},
};

function summary(row: ConversationRow, state: SessionState | undefined, runStatuses: readonly string[]): SessionSummary {
  const effective = state ?? EMPTY_STATE;
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title?.trim() || "未命名任务",
    skill: row.skill,
    status: deriveSessionStatus({ archived: Boolean(effective.archivedAt), runStatuses }),
    archived: Boolean(effective.archivedAt),
    visibility: effective.visibility,
    forkedFromId: effective.forkedFromId,
    createdAt: row.createdAt.toISOString(),
    lastRunId: null,
    options: effective.options,
  };
}

async function runStatusesFor(conversationIds: string[]): Promise<Map<string, string[]>> {
  const grouped = new Map<string, string[]>();
  if (conversationIds.length === 0) return grouped;
  const runs = await prisma.agentRun.findMany({
    where: { conversationId: { in: conversationIds } },
    orderBy: { createdAt: "desc" },
    select: { id: true, conversationId: true, status: true },
  });
  for (const run of runs) {
    if (!run.conversationId) continue;
    const list = grouped.get(run.conversationId);
    if (list) list.push(run.status);
    else grouped.set(run.conversationId, [run.status]);
  }
  return grouped;
}

export async function listSessionSummaries(input: {
  userId: string;
  projectId?: string | null;
  take: number;
  skip: number;
  includeArchived?: boolean;
  statuses?: readonly string[];
  stateStore?: SessionStateStore;
}): Promise<{ sessions: SessionSummary[]; total: number; hasMore: boolean }> {
  const where = {
    userId: input.userId,
    ...(input.projectId ? { projectId: input.projectId } : {}),
  };
  const store = input.stateStore ?? prismaSessionStateStore();

  const [rows, total] = await Promise.all([
    prisma.conversation.findMany({
      where,
      orderBy: { createdAt: "desc" },
      // 归档过滤后置，多取一页避免「过滤完空一页」。
      take: input.take + input.skip + input.take,
      select: CONVERSATION_SELECT,
    }),
    prisma.conversation.count({ where }),
  ]);

  const states = await store.list(rows.map((row) => row.id));
  const runs = await runStatusesFor(rows.map((row) => row.id));

  let summaries = rows.map((row) => summary(row, states.get(row.id), runs.get(row.id) ?? []));
  if (!input.includeArchived) summaries = summaries.filter((row) => !row.archived);
  if (input.statuses?.length) {
    const wanted = new Set(input.statuses.filter(isSessionStatus));
    summaries = summaries.filter((row) => wanted.has(row.status));
  }

  const page = summaries.slice(input.skip, input.skip + input.take);
  return { sessions: page, total, hasMore: summaries.length > input.skip + input.take };
}

export async function getSessionSummary(
  userId: string,
  conversationId: string,
  stateStore: SessionStateStore = prismaSessionStateStore(),
): Promise<SessionSummary | null> {
  const row = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    select: CONVERSATION_SELECT,
  });
  if (!row) return null;
  const [state, runs] = await Promise.all([
    stateStore.get(conversationId),
    runStatusesFor([conversationId]),
  ]);
  return summary(row, state ?? undefined, runs.get(conversationId) ?? []);
}

/**
 * 建一个**空**会话（对齐上游 `POST /v2/agent/sessions/create`）。
 *
 * 上游这条是 write-only，且允许不带首条消息——「先建壳、再慢慢想」是真实用法
 * （`creation_context: "onboarding"` 就是这一类）。透传参数落在
 * `AgentSessionState.optionsJson`，因此 `model_profile` / `auto_mode` /
 * `agent_swarm` 这类还没有列的字段不会丢。
 *
 * 模型身份同时**列化**（`autoMode` / `requestedLlm` / `modelProfile` /
 * `registryModelId` …）：透传只能保住"发过什么"，查不出"按什么参数跑的"。
 * 判别与归一在 `src/lib/agent/model-identity.ts` 一处；档位 → 模型的解析用
 * `resolveProfileRoute`（部署期 env 决定，与引擎实际调用同一套变量）。
 *
 * 列还没迁移时 `writeModelIdentity` 返回 `false`——这里**不再忽略**：抛
 * `session_model_identity_columns_missing`，由 route 归到 503
 * `session_schema_not_migrated`。否则用户选了 Max、库里没有痕迹，属于最难查的一类 bug。
 */

/**
 * 用户默认项目（最早的 `Project`，没有就建一个「默认项目」）。
 *
 * 与 `src/lib/hpc/jobs.ts#ensureProject(userId)` 同一口径——聊天面建会话
 * （`engine.ts`）就是这么绑的。**为什么建会话必须绑**：侧栏任务列表按
 * `Conversation.projectId` 过滤，`projectId: NULL` 的会话既不在任何项目下、
 * 也不进"最近任务"，用户建完就"消失"了。
 */
async function resolveDefaultProjectId(userId: string): Promise<string> {
  const existing = await prisma.project.findFirst({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await prisma.project.create({
    data: { userId, name: "默认项目" },
    select: { id: true },
  });
  return created.id;
}

export async function createEmptySession(input: {
  userId: string;
  projectId: string | null;
  title: string;
  skill?: string | null;
  visibility?: string;
  options?: Record<string, unknown>;
  stateStore?: SessionStateStore;
}): Promise<SessionSummary> {
  // 显式给的项目照用；没给就落到默认项目，绝不留 `projectId: NULL`。
  const projectId = input.projectId ?? (await resolveDefaultProjectId(input.userId));
  const row = await prisma.conversation.create({
    data: {
      userId: input.userId,
      projectId,
      title: input.title,
      skill: input.skill ?? null,
    },
    select: CONVERSATION_SELECT,
  });
  const store = input.stateStore ?? prismaSessionStateStore();
  try {
    const state = await store.patch(row.id, {
      visibility: (input.visibility ?? "") as SessionState["visibility"],
      options: input.options ?? {},
    });
    const identity = resolveModelIdentity(input.options ?? {}, {
      profileModelId: (profile) => resolveProfileRoute(profile).model,
    });
    const identityWritten = await writeModelIdentity(row.id, identity);
    if (!identityWritten) throw new Error("session_model_identity_columns_missing");
    return summary(row, state, []);
  } catch (error) {
    // 会话行已经存在但附加状态/身份没写进去：回滚这半条记录，否则每次重试都会在
    // 侧栏留下一个"状态或模型档位是空的"僵尸会话（`AgentSessionState` 随会话级联删除）。
    await prisma.conversation.delete({ where: { id: row.id } }).catch((cleanupError: unknown) => {
      console.error("[session-store] rollback of half-created session failed:", cleanupError);
    });
    throw error;
  }
}

/** 最近会话（侧栏「最近任务」）。 */
export async function recentSessions(
  userId: string,
  take: number,
  stateStore: SessionStateStore = prismaSessionStateStore(),
): Promise<SessionSummary[]> {
  const rows = await prisma.conversation.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: take * 2,
    select: CONVERSATION_SELECT,
  });
  const states = await stateStore.list(rows.map((row) => row.id));
  const runs = await runStatusesFor(rows.map((row) => row.id));
  return rows
    .map((row) => summary(row, states.get(row.id), runs.get(row.id) ?? []))
    .filter((row) => !row.archived)
    .slice(0, take);
}

/**
 * 会话检索（对齐上游 `GET /v2/agent/sessions/search`）。
 *
 * 拿标题命中 + 首条用户消息的摘要命中。摘要只对候选行取（每次最多 limit 条），
 * 不做全表扫描。
 */
export async function searchSessions(input: {
  userId: string;
  query: string;
  take: number;
  stateStore?: SessionStateStore;
}): Promise<{ sessions: SessionSummary[]; matchedBy: "title" | "preview" | "none" }> {
  const q = input.query.trim();
  if (!q) return { sessions: [], matchedBy: "none" };
  const store = input.stateStore ?? prismaSessionStateStore();

  const rows = await prisma.conversation.findMany({
    where: {
      userId: input.userId,
      OR: [{ title: { contains: q } }, { skill: { contains: q } }],
    },
    orderBy: { createdAt: "desc" },
    take: input.take,
    select: CONVERSATION_SELECT,
  });

  let matchedBy: "title" | "preview" = "title";
  let hits = rows;
  if (hits.length === 0) {
    // 标题没命中再看正文：只取最近窗口，避免把整库消息拉进内存。
    const candidates = await prisma.conversation.findMany({
      where: { userId: input.userId },
      orderBy: { createdAt: "desc" },
      take: input.take * 5,
      select: CONVERSATION_SELECT,
    });
    const messages = await prisma.message.findMany({
      where: {
        conversationId: { in: candidates.map((row) => row.id) },
        role: "user",
        content: { contains: q },
      },
      select: { conversationId: true },
    });
    const hitIds = new Set(messages.map((message) => message.conversationId));
    hits = candidates.filter((row) => hitIds.has(row.id));
    matchedBy = "preview";
  }

  const states = await store.list(hits.map((row) => row.id));
  const runs = await runStatusesFor(hits.map((row) => row.id));
  return {
    sessions: hits.map((row) => summary(row, states.get(row.id), runs.get(row.id) ?? [])),
    matchedBy: hits.length ? matchedBy : "none",
  };
}

/** 多会话运行态：状态集合 + 汇总（对齐 `/v2/agent/user/sessions/status`）。 */
export async function sessionStatuses(
  userId: string,
  stateStore: SessionStateStore = prismaSessionStateStore(),
): Promise<{ sessionId: string; status: SessionStatus }[]> {
  const rows = await prisma.conversation.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 1_000,
    select: { id: true },
  });
  const ids = rows.map((row) => row.id);
  const [states, runs] = await Promise.all([stateStore.list(ids), runStatusesFor(ids)]);
  return rows.map((row) => ({
    sessionId: row.id,
    status: deriveSessionStatus({
      archived: Boolean(states.get(row.id)?.archivedAt),
      runStatuses: runs.get(row.id) ?? [],
    }),
  }));
}
