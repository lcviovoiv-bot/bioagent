import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { cancelQueuedSession } from "@/lib/hpc/handlers/queue";

export const dynamic = "force-dynamic";

/**
 * `DELETE /v2/queue/{session_id}` —— "cancel queued session"（INV-05 §1.5）。
 *
 * 只取消**排队中**的作业/流水线；运行中的请走 `POST .../hpc-jobs/{jobId}/cancel`
 * 或 `POST .../hpc-pipelines/{pid}/cancel`，两条取消语义严格分离（§4.4）。
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ sessionId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { sessionId } = await ctx.params;
  return cancelQueuedSession({ userId, sessionId, req });
}
