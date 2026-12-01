import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { hpcPipelineLineageOutput } from "@/lib/hpc/handlers/pipelines";

export const dynamic = "force-dynamic";

/**
 * `GET /v2/agent/{session_id}/hpc-pipelines/{pid}/lineage/output?path=`。
 *
 * 结构化产物只有 pipeline 有（INV-05 §1.6）；本端点给的是**出处索引**，字节由既有
 * 文件面（`/api/files/...`，自带归属校验与鉴权流式下载）负责。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; pid: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id, pid } = await ctx.params;
  return hpcPipelineLineageOutput({ userId, sessionId: id, req }, pid);
}
