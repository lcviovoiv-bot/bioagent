import { after } from "next/server";
import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { runningTaskCapacity, RUNNING_TASK_STATUSES } from "@/lib/api-keys/concurrency";
import { publicApiCreditsState } from "@/lib/api-keys/credits";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { appendReviewContext, runningReviewFromContext, settleReviewContext } from "@/lib/api-keys/public-view";
import { newId } from "@/lib/ids";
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
 * The review is also a task-level record (`Conversation.context.apiReviews`,
 * see `public-view.ts`): the ack writes it as `running`, the background task
 * settles it to `done` (with the reviewed `message_id`) or `failed` (with the
 * stable error code), and `GET /tasks/{id}` reads it back. Calling this while a
 * review is running returns the running state instead of starting a second one.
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
    select: { id: true, context: true, _count: { select: { messages: true } } },
  });
  if (!task) return apiError("task_not_found", 404);

  // "Calling this while a review is running returns the running state."
  if (runningReviewFromContext(task.context)) {
    return apiJson({ type: "task_review", id, status: "running" });
  }

  if (task._count.messages === 0) return apiError("review_material_missing", 422);
  if (!scienceReviewModelAvailable()) return apiError("review_model_unavailable", 503);

  const capacity = await runningTaskCapacity(() =>
    prisma.agentRun.count({ where: { status: { in: [...RUNNING_TASK_STATUSES] } } }),
  );
  if (!capacity.allowed) {
    return apiError(capacity.code, 429, { headers: { "retry-after": "60" } });
  }

  const reviewId = newId("rev");
  await prisma.conversation.update({
    where: { id },
    data: {
      context: appendReviewContext(task.context, {
        id: reviewId,
        type: "scientific_review",
        status: "running",
        created_at: new Date().toISOString(),
        message_id: null,
        error_message: null,
      }),
    },
  });

  after(async () => {
    // A failed background review is recorded on the task with its stable code
    // (never a fabricated finding), so the caller can see why nothing appeared.
    const result = await runScienceReview({ userId: identity.userId, conversationId: id }).catch(() => ({
      ok: false as const,
      status: 503,
      code: "review_model_failed" as const,
    }));
    const current = await prisma.conversation
      .findFirst({ where: { id, userId: identity.userId }, select: { context: true } })
      .catch(() => null);
    if (!current) return;
    const context = result.ok
      ? settleReviewContext(current.context, { id: reviewId, status: "done", messageId: result.messageId })
      : settleReviewContext(current.context, { id: reviewId, status: "failed", errorMessage: result.code });
    await prisma.conversation.update({ where: { id }, data: { context } }).catch(() => undefined);
  });
  return apiJson({ type: "task_review", id, status: "running" });
}
