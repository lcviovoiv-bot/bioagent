import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { runningTaskCapacity, RUNNING_TASK_STATUSES } from "@/lib/api-keys/concurrency";
import { publicApiCreditsState } from "@/lib/api-keys/credits";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { taskRecordView, taskView } from "@/lib/api-keys/public-view";
import { findTasks, mirrorChatTurnSafe } from "@/lib/biomni/entity-store";
import { validateCreateTaskInput } from "@/lib/api-keys/task-input";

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
  const mirrored = await findTasks(page.map((row) => row.id));
  const data = page.map((row) => {
    const task = mirrored.get(row.id);
    return task ? taskRecordView(task) : taskView(row);
  });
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
 * Creates one conversation in the caller's project; `initial_messages` are
 * seeded as plain user messages. Model tier and flags are validated but not yet
 * routed — deployment model selection is unchanged.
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
  if (!parsed.ok) return apiError(parsed.error, 400);

  const project = await prisma.project.findFirst({
    where: { id: parsed.value.projectId, userId: identity.userId },
    select: { id: true, userId: true, name: true, description: true, createdAt: true },
  });
  if (!project) return apiError("project_not_found", 404);

  const conversation = await prisma.conversation.create({
    data: { userId: identity.userId, projectId: project.id, title: parsed.value.title || null },
    select: { id: true, userId: true, title: true, createdAt: true, projectId: true, context: true },
  });
  const seeded = parsed.value.initialMessages.length
    ? await prisma.$transaction(parsed.value.initialMessages.map((content) => prisma.message.create({
        data: { conversationId: conversation.id, role: "user", content },
      })))
    : [];
  await mirrorChatTurnSafe({
    project,
    conversation,
    taskStatus: "idle",
    platform: "api",
    model: parsed.value.model,
    planMode: parsed.value.planMode,
    autoMode: parsed.value.autoMode,
    disableFallbacks: parsed.value.disableFallbacks,
  });
  for (const message of seeded) {
    await mirrorChatTurnSafe({
      project,
      conversation,
      message,
      taskStatus: "idle",
      platform: "api",
    });
  }
  const mirrored = await findTasks([conversation.id]);
  const task = mirrored.get(conversation.id);
  return apiJson(task ? taskRecordView(task) : taskView(conversation), 201);
}
