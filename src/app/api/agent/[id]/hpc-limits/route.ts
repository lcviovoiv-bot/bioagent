import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { hpcLimits } from "@/lib/hpc/handlers/jobs";

export const dynamic = "force-dynamic";

/**
 * 对齐上游 `GET /v2/agent/{session_id}/hpc-limits`（INV-05 §1.7）。
 *
 * 默认配额严格是 1 机 / 1 core / 16GB，账号级 `gpu_access` 与 `hpc_pipeline_access`
 * 原样回显，让前端徽标与提交闸门读同一组值。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  return hpcLimits({ userId, sessionId: id, req });
}
