import { NextResponse } from "next/server";
import { localUserIdForRequest } from "@/lib/control/session-user";
import { ArtifactShareError, readArtifactShare } from "@/lib/shares/artifact-share";

export const dynamic = "force-dynamic";

/**
 * GET /api/shared/artifacts/[shareId]   （公开读，对齐上游 `/v2/shared/artifacts/{id}`）
 *
 * 匿名可达：这是 `/f/:shareId` 落地页唯一的数据源。可见性由 `state` 表达 ——
 * `not_shared_with_viewer` 时**连文件名都不返回**，只回状态，避免"状态码是 403、
 * 但响应体里已经泄露清单"的老坑。
 */
export async function GET(req: Request, ctx: { params: Promise<{ shareId: string }> }) {
  const { shareId } = await ctx.params;
  const viewerUserId = await localUserIdForRequest(req);
  try {
    const share = await readArtifactShare({ shareId, viewerUserId });
    return NextResponse.json({ share }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ArtifactShareError) return NextResponse.json({ error: error.code }, { status: error.status });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
