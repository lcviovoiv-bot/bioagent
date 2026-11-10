import { after } from "next/server";
import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { runningTaskCapacity, RUNNING_TASK_STATUSES } from "@/lib/api-keys/concurrency";
import { publicApiCreditsState } from "@/lib/api-keys/credits";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { runScienceReview, scienceReviewModelAvailable } from "@/lib/science-review/task-review";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * WP7-b: `POST /experimental/tasks/{task_id}/review` (TaskReviewAck).
 *
 * Runs the same scientific review as the product's `/api/science-review` route
 * (`src/lib/science-review/task-review.ts`) against the task's latest message and
 * answers immediately with `{type:"task_review", id, status:"running"}`; the
 * review itself runs after the response via Next's `after()`.
 *
 * Preconditions are checked synchronously so the ack never hides an immediate
 * refusal: task must exist, have material, the model must be configured, the
 * wallet must hold prepaid credits, and the deployment must have task capacity.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = apiMaintenanceBlocked("POST /api/v1/experimental/tasks/{task_id}/review");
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
    select: { id: true, _count: { select: { messages: true } } },
  });
  if (!task) return apiError("task_not_found", 404);
  if (task._count.messages === 0) return apiError("review_material_missing", 422);
  if (!scienceReviewModelAvailable()) return apiError("review_model_unavailable", 503);

  const capacity = await runningTaskCapacity(() =>
    prisma.agentRun.count({ where: { status: { in: [...RUNNING_TASK_STATUSES] } } }),
  );
  if (!capacity.allowed) {
    return apiError(capacity.code, 429, { headers: { "retry-after": "60" } });
  }

  after(async () => {
    // A failed background review stays unreported on the task (the captured ack
    // is fire-and-forget); it never fabricates findings.
    await runScienceReview({ userId: identity.userId, conversationId: id }).catch(() => undefined);
  });
  return apiJson({ type: "task_review", id, status: "running" });
}
