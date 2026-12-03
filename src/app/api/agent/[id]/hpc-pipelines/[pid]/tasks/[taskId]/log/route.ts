import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { hpcPipelineTaskLog } from "@/lib/hpc/handlers/pipelines";

export const dynamic = "force-dynamic";

/** `GET /v2/agent/{session_id}/hpc-pipelines/{pid}/tasks/{tid}/log?tail=200`。 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string; pid: string; taskId: string }> },
) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id, pid, taskId } = await ctx.params;
  return hpcPipelineTaskLog({ userId, sessionId: id, req }, pid, taskId);
}
