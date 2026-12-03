import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { hpcJobLogs } from "@/lib/hpc/handlers/jobs";

export const dynamic = "force-dynamic";

/** 对齐上游 `GET /v2/agent/{session_id}/hpc-jobs/{job_id}/logs?tail=200`。 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; jobId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id, jobId } = await ctx.params;
  return hpcJobLogs({ userId, sessionId: id, req }, jobId);
}
