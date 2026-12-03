import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { runningTaskCapacity, RUNNING_TASK_STATUSES } from "@/lib/api-keys/concurrency";
import { publicApiCreditsState } from "@/lib/api-keys/credits";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { taskView } from "@/lib/api-keys/public-view";
import { schedulePublicTaskTurn } from "@/lib/api-keys/task-turn";
import { createTaskErrorStatus, validateCreateTaskInput } from "@/lib/api-keys/task-input";
import { contextWithApiCreate } from "@/lib/api-keys/task-policy";
import { deriveMessageColumns, nextMessageIndexBase } from "@/lib/agent/message-columns";

export const dynamic = "force-dynamic";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

function parseLimit(raw: string | null): number | null {
  if (raw === null) return 20;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= 100 ? value : null;
}

/**
 * WP7-b: `GET /experimental/tasks` from the captured OpenAPI contract.
 *
 * The public API is read-only today: `tasks:read` scope, project-scoped list,
 * newest first with `limit` / `before_id` / `after_id`. Response envelope
 * matches the reference (`type:"list"`, `data`, `has_more`, `first_id`,
 * `last_id`).
 */
export async function GET(req: Request) {
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "read"));
  if (limited) return limited;

  const url = new URL(req.url);
  const projectId = url.searchParams.get("project_id") ?? "";
  if (!ID.test(projectId)) return apiError("invalid_project_id", 400);
  const limit = parseLimit(url.searchParams.get("limit"));
  if (limit === null) return apiError("invalid_limit", 400);

  const project = await prisma.project.findFirst({ where: { id: projectId, userId: identity.userId }, select: { id: true } });
  if (!project) return apiError("project_not_found", 404);

  const beforeId = url.searchParams.get("before_id");
  const afterId = url.searchParams.get("after_id");
  const cursorId = beforeId ?? afterId;
  if (cursorId !== null && !ID.test(cursorId)) return apiError("invalid_cursor", 400);

  let cursorWhere = {};
  if (cursorId) {
    const cursor = await prisma.conversation.findFirst({
      where: { id: cursorId, projectId, userId: identity.userId },
      select: { createdAt: true, id: true },
    });
    if (!cursor) return apiError("cursor_not_found", 404);
    // Newest first: `before_id` means "older than the cursor", `after_id` newer.
    cursorWhere = beforeId
      ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }] }] }
      : { OR: [{ createdAt: { gt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { gt: cursor.id } }] }] };
  }

  const rows = await prisma.conversation.findMany({
    where: { projectId, userId: identity.userId, ...cursorWhere },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: { id: true, title: true, createdAt: true, projectId: true, context: true },
  });
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const data = page.map((row) => taskView(row));
  return apiJson({
    type: "list",
    data,
    has_more: hasMore,
    first_id: data[0]?.id ?? null,
    last_id: data[data.length - 1]?.id ?? null,
  });
}
/**
 * WP7-b: `POST /experimental/tasks` (CreateTaskRequest).
 *
 * Creates one conversation in the caller's project. With `initial_messages` the
 * task starts immediately: the messages are persisted as the conversation so
 * far and the last one is dispatched through the chat engine after the
 * response, so `GET /tasks/{id}` polls from `running` to a terminal status.
 * The `model` tier is fixed on the conversation; `plan_mode` / `auto_mode` /
 * `disable_fallbacks` are recorded on the task and consumed by the turn runner
 * (`src/lib/api-keys/task-turn.ts`, `task-policy.ts`).
 */
export async function POST(req: Request) {
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = apiMaintenanceBlocked("POST /api/v1/experimental/tasks");
  if (blocked) return blocked;
  if (!hasScope(identity.scopes, "tasks:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "write"));
  if (limited) return limited;

  const credits = await publicApiCreditsState(identity.userId, prisma);
  if (!credits.ok) {
    return apiError(credits.code, 400, {
      message: "API usage requires prepaid credits. Add credits in Settings → Billing.",
    });
  }
  // The captured docs cap the deployment at 10 concurrently running tasks and
  // document `429 too_many_running_tasks`. Admitting new task work is the right
  // point to enforce it.
  const capacity = await runningTaskCapacity(() =>
    prisma.agentRun.count({ where: { status: { in: [...RUNNING_TASK_STATUSES] } } }),
  );
  if (!capacity.allowed) {
    return apiError(capacity.code, 429, { headers: { "retry-after": "60" } });
  }

  const body: unknown = await req.json().catch(() => null);
  const parsed = validateCreateTaskInput(body);
  if (!parsed.ok) {
    // `llm` 与 `model_profile` 同时出现是**契约冲突**（二选一），不是字段非法：422。
    return apiError(parsed.error, createTaskErrorStatus(parsed.error));
  }
  const input = parsed.value;

  const project = await prisma.project.findFirst({
    where: { id: input.projectId, userId: identity.userId },
    select: { id: true },
  });
  if (!project) return apiError("project_not_found", 404);

  // `attached_files` 指向项目里已经 finalize 的文件；读不到的直接跳过（与消息
  // 路由同一条规则），任务照建——创建请求不该因为一个坏附件整条失败。
  let attachmentIds: string[] | undefined;
  if (input.attachedFiles.length) {
    const files = await prisma.projectFile.findMany({
      where: { id: { in: input.attachedFiles }, projectId: project.id, project: { userId: identity.userId } },
      select: { id: true, size: true },
    });
    const readable = new Set(files.filter((file) => Number(file.size) > 0).map((file) => file.id));
    const ordered = input.attachedFiles.filter((id) => readable.has(id));
    if (ordered.length) attachmentIds = ordered;
  }

  // `plan_mode` without `auto_mode` is an approval gate: the task stays idle
  // after this call (nothing executes) until the caller's next message approves
  // it, so the 201 must not claim a running turn.
  const gateWillPark = input.planMode && !input.autoMode;

  const context = contextWithApiCreate(null, {
    policy: { planMode: input.planMode, autoMode: input.autoMode, disableFallbacks: input.disableFallbacks },
    session: {
      sessionMode: input.sessionMode,
      agentRuntime: input.agentRuntime,
      toolMode: input.toolMode,
      creationContext: input.creationContext,
      submitInitialMessage: input.submitInitialMessage,
      agentSwarm: input.agentSwarm,
      attachedFiles: input.attachedFiles,
      attachedSkills: input.attachedSkills,
      attachedResources: input.attachedResources,
      referencedTasks: input.referencedTasks,
    },
    model: { llm: input.llm, modelProfile: input.modelProfile, tier: input.model },
  });

  const conversation = await prisma.conversation.create({
    data: {
      userId: identity.userId,
      projectId: project.id,
      title: input.title || null,
      // The task-level tier is fixed at creation; the public contract ignores
      // `model` on later messages, so it is recorded here for every turn.
      context: JSON.stringify({
        ...JSON.parse(context),
        ...(input.model ? { model: input.model } : {}),
        // A task created with initial messages starts running immediately, so
        // the 201 already reports the state the poller will see.
        ...(input.initialMessages.length && !gateWillPark
          ? { apiTurn: { status: "running", startedAt: new Date().toISOString() } }
          : {}),
      }),
    },
    select: { id: true, title: true, createdAt: true, projectId: true, context: true },
  });
  // `initial_messages` are the conversation so far and the agent starts on the
  // last one. Persist all of them, then run the last through the same engine
  // entry `/api/chat` uses; the engine reuses that row instead of appending a
  // duplicate and reads the earlier ones as history.
  let lastMessageId: string | null = null;
  // 同一批初始消息共用一个序号基准，逐条 +1；空任务基准为 0。
  const messageIndexBase = await nextMessageIndexBase(conversation.id);
  for (const [offset, content] of input.initialMessages.entries()) {
    const message = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        role: "user",
        content,
        ...deriveMessageColumns(undefined, { index: messageIndexBase + offset + 1 }),
      },
      select: { id: true },
    });
    lastMessageId = message.id;
  }
  if (lastMessageId) {
    const last = input.initialMessages[input.initialMessages.length - 1];
    // `adaptive` 不是引擎档位（引擎只有 standard/fast/max）：它要按每轮复杂度
    // 现算，所以这里不传 tier，让引擎用部署默认模型，档位仍按原值记在
    // `context.apiModel` 里供后续消息与回执使用。
    const engineTier = input.model && input.model !== "adaptive" ? input.model : undefined;
    schedulePublicTaskTurn({
      conversationId: conversation.id,
      userId: identity.userId,
      userMessageId: lastMessageId,
      prompt: last,
      ...(engineTier ? { modelTier: engineTier } : {}),
      ...(attachmentIds ? { attachmentIds } : {}),
      ...(input.attachedSkills.length ? { skills: input.attachedSkills } : {}),
      policy: {
        planMode: input.planMode,
        autoMode: input.autoMode,
        disableFallbacks: input.disableFallbacks,
      },
      agentSwarm: input.agentSwarm,
    });
  }
  return apiJson(taskView(conversation), 201);
}
