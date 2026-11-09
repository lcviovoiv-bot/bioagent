import { prisma } from "@/lib/db";
import { apiError, apiJson, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { messageView } from "@/lib/api-keys/public-view";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** WP7-b: `GET /experimental/tasks/{task_id}/messages/{message_id}`. */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string; messageId: string }> },
) {
  const { id, messageId } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  if (!ID.test(messageId)) return apiError("invalid_message_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  if (!publicApiLimiter(identity.keyId).allowed) return apiError("rate_limited", 429);

  const task = await prisma.conversation.findFirst({
    where: { id, userId: identity.userId },
    select: { id: true },
  });
  if (!task) return apiError("task_not_found", 404);
  const message = await prisma.message.findFirst({ where: { id: messageId, conversationId: id } });
  if (!message) return apiError("message_not_found", 404);
  return apiJson(messageView(message, id));
}

/**
 * WP7-b: `POST /experimental/tasks/{task_id}/messages/{message_id}/cancel`
 * (MessageStatusAck).
 *
 * The product has no per-message run record, so cancellation is recorded in the
 * message payload as `{"cancelled":true}` and reported as "cancelled". Repeated
 * cancels are idempotent.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string; messageId: string }> },
) {
  const { id, messageId } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  if (!ID.test(messageId)) return apiError("invalid_message_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = maintenanceBlocked("POST /api/v1/experimental/tasks/{task_id}/messages/{message_id}/cancel");
  if (blocked) return blocked;
  if (!hasScope(identity.scopes, "tasks:write")) return apiError("insufficient_scope", 403);
  if (!publicApiLimiter(identity.keyId).allowed) return apiError("rate_limited", 429);

  const task = await prisma.conversation.findFirst({ where: { id, userId: identity.userId }, select: { id: true } });
  if (!task) return apiError("task_not_found", 404);
  const message = await prisma.message.findFirst({
    where: { id: messageId, conversationId: id },
    select: { id: true, payload: true },
  });
  if (!message) return apiError("message_not_found", 404);

  const payload: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(message.payload || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) Object.assign(payload, parsed);
  } catch {
    // A corrupt payload is replaced rather than propagated.
  }
  payload.cancelled = true;
  await prisma.message.update({ where: { id: message.id }, data: { payload: JSON.stringify(payload) } });
  return apiJson({ type: "message_status", id: message.id, status: "cancelled" });
}
