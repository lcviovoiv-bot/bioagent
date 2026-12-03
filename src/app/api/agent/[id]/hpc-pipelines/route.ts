import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { listHpcPipelines } from "@/lib/hpc/handlers/pipelines";

export const dynamic = "force-dynamic";

/**
 * `GET /v2/agent/{session_id}/hpc-pipelines`（INV-05 §1.3）—— Nextflow DAG 资源，
 * 与 `hpc-jobs`（单工具作业）是两套资源，字段/状态/产物接口都不共用。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  return listHpcPipelines({ userId, sessionId: id, req });
}
