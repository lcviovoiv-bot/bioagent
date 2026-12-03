import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { hpcPipelineLineageOutputs } from "@/lib/hpc/handlers/pipelines";

export const dynamic = "force-dynamic";

/** `GET /v2/agent/{session_id}/hpc-pipelines/{pid}/lineage/outputs?process=`。 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; pid: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id, pid } = await ctx.params;
  return hpcPipelineLineageOutputs({ userId, sessionId: id, req }, pid);
}
