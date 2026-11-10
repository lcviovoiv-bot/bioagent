import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { publicApiCreditsState } from "@/lib/api-keys/credits";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { messageList, messageRecordView, messageView, sendMessageResult, taskCancelledFromContext, taskRecordView, taskView, validateSendMessageInput } from "@/lib/api-keys/public-view";
import { findMessages, findTasks, mirrorChatTurnSafe } from "@/lib/biomni/entity-store";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function parseLimit(raw: string | null): number | null {
  if (raw === null) return 20;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= 100 ? value : null;
}

/** WP7-b: `GET /experimental/tasks/{task_id}/messages`, oldest first. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "read"));
  if (limited) return limited;

  const task = await prisma.conversation.findFirst({
    where: { id, userId: identity.userId },
    select: { id: true },
  });
  if (!task) return apiError("task_not_found", 404);

  const url = new URL(req.url);
  const limit = parseLimit(url.searchParams.get("limit"));
  if (limit === null) return apiError("invalid_limit", 400);
  const beforeId = url.searchParams.get("before_id");
  const afterId = url.searchParams.get("after_id");
  const cursorId = beforeId ?? afterId;
  if (cursorId !== null && !ID.test(cursorId)) return apiError("invalid_cursor", 400);

  let cursorWhere = {};
  if (cursorId) {
    const cursor = await prisma.message.findFirst({
      where: { id: cursorId, conversationId: id },
      select: { createdAt: true, id: true },
    });
    if (!cursor) return apiError("cursor_not_found", 404);
    cursorWhere = beforeId
      ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }] }] }
      : { OR: [{ createdAt: { gt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { gt: cursor.id } }] }] };
  }

  const rows = await prisma.message.findMany({
    where: { conversationId: id, ...cursorWhere },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
  });
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const mirrored = await findMessages(page.map((row) => row.id));
  const data = page.map((row) => {
    const message = mirrored.get(row.id);
    return message ? messageRecordView(message, id) : messageView(row, id);
  });
  return apiJson(messageList(data, hasMore));
}
/**
 * WP7-b: `POST /experimental/tasks/{task_id}/messages` (SendMessageRequest).
 *
 * Appends one user message to the owned conversation. No model turn is started
 * here: the reply pipeline stays behind the product's own chat route.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = apiMaintenanceBlocked("POST /api/v1/experimental/tasks/{task_id}/messages");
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

  const task = await prisma.conversation.findFirst({
    where: { id, userId: identity.userId },
    select: { id: true, title: true, createdAt: true, projectId: true, context: true },
  });
  if (!task) return apiError("task_not_found", 404);
  if (taskCancelledFromContext(task.context)) return apiError("task_cancelled", 409);

  const body: unknown = await req.json().catch(() => null);
  const parsed = validateSendMessageInput(body);
  if (!parsed.ok) return apiError(parsed.error, 400);

  const message = await prisma.message.create({
    data: { conversationId: id, role: "user", content: parsed.content },
  });
  const project = task.projectId
    ? await prisma.project.findFirst({
        where: { id: task.projectId, userId: identity.userId },
        select: { id: true, userId: true, name: true, description: true, createdAt: true },
      })
    : null;
  if (project) {
    await mirrorChatTurnSafe({
      project,
      conversation: { ...task, userId: identity.userId },
      message,
      taskStatus: "running",
      platform: "api",
    });
  }
  const mirroredTask = await findTasks([task.id]);
  const mirroredMessage = await findMessages([message.id]);
  const taskBody = mirroredTask.get(task.id);
  const messageBody = mirroredMessage.get(message.id);
  return apiJson(sendMessageResult(
    taskBody ? taskRecordView(taskBody) : taskView(task),
    messageBody ? messageRecordView(messageBody, id) : messageView(message, id),
  ), 201);
}
