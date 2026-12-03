import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { hpcPipelineTasks } from "@/lib/hpc/handlers/pipelines";

export const dynamic = "force-dynamic";

/**
 * `GET /v2/agent/{session_id}/hpc-pipelines/{pid}/tasks?process=`。
 *
 * 上游**没有**路径式 `/tasks/{x}` 列表（该 URL 404，INV-05 §1.3），任务列表只能靠
 * `?process=` 过滤；只有单任务的 `/tasks/{taskId}/log` 是路径式。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; pid: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id, pid } = await ctx.params;
  return hpcPipelineTasks({ userId, sessionId: id, req }, pid);
}
