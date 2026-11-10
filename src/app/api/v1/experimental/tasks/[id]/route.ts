import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { taskRecordView, taskView } from "@/lib/api-keys/public-view";
import { findTasks, forgetTaskSafe } from "@/lib/biomni/entity-store";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** WP7-b: `GET /experimental/tasks/{task_id}`. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "read"));
  if (limited) return limited;

  const conversation = await prisma.conversation.findFirst({
    where: { id, userId: identity.userId },
    select: { id: true, title: true, createdAt: true, projectId: true, context: true },
  });
  if (!conversation) return apiError("task_not_found", 404);
  const mirrored = await findTasks([conversation.id]);
  const task = mirrored.get(conversation.id);
  return apiJson(task ? taskRecordView(task) : taskView(conversation));
}
/**
 * WP7-b: `DELETE /experimental/tasks/{task_id}` (TaskDeleted).
 *
 * Deletes the owned conversation; messages follow the schema's cascade. A task
 * that belongs to someone else answers 404, never 403, so existence is not
 * disclosed.
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = apiMaintenanceBlocked("DELETE /api/v1/experimental/tasks/{task_id}");
  if (blocked) return blocked;
  if (!hasScope(identity.scopes, "tasks:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "cancel"));
  if (limited) return limited;

  const task = await prisma.conversation.findFirst({ where: { id, userId: identity.userId }, select: { id: true } });
  if (!task) return apiError("task_not_found", 404);
  await prisma.conversation.delete({ where: { id } });
  await forgetTaskSafe(id);
  return apiJson({ type: "task_deleted", id });
}
