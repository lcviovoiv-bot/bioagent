import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { listHpcJobs } from "@/lib/hpc/handlers/jobs";

export const dynamic = "force-dynamic";

/**
 * 对齐上游 `GET /v2/agent/{session_id}/hpc-jobs`（INV-05 §1.3）。
 *
 * 返回**裸数组**，且读失败也返回 `[]`（上游语义）；区分"空"与"坏"靠
 * `x-hpc-source` 响应头，不靠改变响应形状。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  return listHpcJobs({ userId, sessionId: id, req });
}
