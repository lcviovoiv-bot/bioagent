import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { syncTaskFromConversationSafe } from "@/lib/biomni/entity-store";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * WP7-b: `POST /experimental/tasks/{task_id}/cancel` (TaskStatusAck).
 *
 * Conversations have no run status row, so cancellation is recorded in the
 * conversation context as `{"cancelled":true}`; task views then report
 * "cancelled". Cancelling twice is idempotent.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = apiMaintenanceBlocked("POST /api/v1/experimental/tasks/{task_id}/cancel");
  if (blocked) return blocked;
  if (!hasScope(identity.scopes, "tasks:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "cancel"));
  if (limited) return limited;

  const task = await prisma.conversation.findFirst({
    where: { id, userId: identity.userId },
    select: { id: true, context: true },
  });
  if (!task) return apiError("task_not_found", 404);

  const context: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(task.context || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) Object.assign(context, parsed);
  } catch {
    // A corrupt context is replaced rather than propagated.
  }
  context.cancelled = true;
  await prisma.conversation.update({ where: { id }, data: { context: JSON.stringify(context) } });
  await syncTaskFromConversationSafe(id, { status: "cancelled" });
  return apiJson({ type: "task_status", id, status: "cancelled" });
}
