import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { cancelHpcJob } from "@/lib/hpc/handlers/jobs";

export const dynamic = "force-dynamic";

/**
 * 对齐上游 `POST /v2/agent/{session_id}/hpc-jobs/{job_id}/cancel`（INV-05 §1.3）。
 *
 * 只负责**运行中/暂停中**的作业取消；排队中的会话要走 `DELETE /api/queue/[sessionId]`，
 * 走错通道返回 409 并指出正确通道（§4.4）。
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string; jobId: string }> },
) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id, jobId } = await ctx.params;
  return cancelHpcJob({ userId, sessionId: id, req }, jobId);
}
