import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin } from "@/lib/settings/http";
import { ArtifactShareError, readArtifactShare, revokeArtifactShare } from "@/lib/shares/artifact-share";

export const dynamic = "force-dynamic";

/**
 * GET    /api/artifact-shares/[shareId]   创建者查看自己的分享（含任务溯源）
 * DELETE /api/artifact-shares/[shareId]   撤销，返回 `{state:"revoked"}`（与上游同形）
 *
 * 撤销是立即生效的：公开读面每次现查 `revokedAt`，不做缓存。
 */
export async function GET(req: Request, ctx: { params: Promise<{ shareId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { shareId } = await ctx.params;
  try {
    const share = await readArtifactShare({ shareId, viewerUserId: userId });
    // 别人的分享在这里同样只可能是 not_shared_with_viewer，不区分「不存在」。
    if (share.state === "not_shared_with_viewer") return NextResponse.json({ error: "share_not_found" }, { status: 404 });
    return NextResponse.json({ share }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ArtifactShareError) return NextResponse.json({ error: error.code }, { status: error.status });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ shareId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const { shareId } = await ctx.params;
  try {
    const result = await revokeArtifactShare({ userId, shareId });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ArtifactShareError) return NextResponse.json({ error: error.code }, { status: error.status });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
