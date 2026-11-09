import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * WP7-b: `POST /experimental/tasks/{task_id}/messages/{message_id}/cancel`
 * (CancelMessageRequest -> MessageStatusAck).
 *
 * The product has no per-message run record, so cancellation is recorded in the
 * message payload as `{"cancelled":true}`. With nothing left to settle, both the
 * graceful and force forms terminate immediately at `cancelled` (the contract
 * enum permits `cancelling` only while a reply is still winding down, and this
 * deployment never has one). Repeated cancels are idempotent.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; messageId: string }> }) {
  const { id, messageId } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  if (!ID.test(messageId)) return apiError("invalid_message_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = apiMaintenanceBlocked(
    "POST /api/v1/experimental/tasks/{task_id}/messages/{message_id}/cancel",
  );
  if (blocked) return blocked;
  if (!hasScope(identity.scopes, "tasks:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "cancel"));
  if (limited) return limited;

  const raw = await req.text().catch(() => "");
  let body: unknown = undefined;
  if (raw.trim()) {
    try {
      body = JSON.parse(raw);
    } catch {
      return apiError("invalid_request_body", 400);
    }
  }
  if (body !== undefined && body !== null) {
    if (!isRecord(body)) return apiError("invalid_request_body", 400);
    for (const key of Object.keys(body)) {
      if (key !== "force") return apiError("unknown_field", 400);
    }
    if (body.force !== undefined && typeof body.force !== "boolean") return apiError("invalid_force", 400);
  }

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
    if (isRecord(parsed)) Object.assign(payload, parsed);
  } catch {
    // A corrupt payload is replaced rather than propagated.
  }
  payload.cancelled = true;
  await prisma.message.update({ where: { id: message.id }, data: { payload: JSON.stringify(payload) } });
  return apiJson({ type: "message_status", id: message.id, status: "cancelled" });
}
