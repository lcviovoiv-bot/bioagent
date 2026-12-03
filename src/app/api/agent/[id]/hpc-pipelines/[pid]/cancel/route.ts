import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { cancelHpcPipeline } from "@/lib/hpc/handlers/pipelines";

export const dynamic = "force-dynamic";

/** `POST /v2/agent/{session_id}/hpc-pipelines/{pid}/cancel`。 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; pid: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id, pid } = await ctx.params;
  return cancelHpcPipeline({ userId, sessionId: id, req }, pid);
}
