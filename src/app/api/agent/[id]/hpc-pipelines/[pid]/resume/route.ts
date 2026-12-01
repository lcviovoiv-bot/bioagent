import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { resumeHpcPipeline } from "@/lib/hpc/handlers/pipelines";

export const dynamic = "force-dynamic";

/**
 * `POST /v2/agent/{session_id}/hpc-pipelines/{pid}/resume`。
 * 只有 cancelled / failed / paused 可续跑；已成功的任务保留（Nextflow -resume）。
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; pid: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id, pid } = await ctx.params;
  return resumeHpcPipeline({ userId, sessionId: id, req }, pid);
}
