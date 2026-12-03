import { NextResponse } from "next/server";
import { localUserIdForRequest } from "@/lib/control/session-user";
import { contentDisposition, figureMediaType, readOwnedBlob, safeBlobSegments } from "@/lib/file-download";
import { ArtifactShareError, readSharedArtifactFile } from "@/lib/shares/artifact-share";

export const dynamic = "force-dynamic";

/**
 * GET /api/shared/artifacts/[shareId]/files/[index]
 *
 * 上游 `GET /v2/shared/artifacts/{shareId}/files/{index}` 的同位：按分享里的位置取字节。
 * 授权与元数据共用 `readSharedArtifactFile` —— 能看到清单的人才能下，反过来也一样；
 * 撤销后立即 410，不设缓存。
 */
export async function GET(req: Request, ctx: { params: Promise<{ shareId: string; index: string }> }) {
  const { shareId, index: rawIndex } = await ctx.params;
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0) return NextResponse.json({ error: "file_not_in_share" }, { status: 404 });
  const viewerUserId = await localUserIdForRequest(req);
  try {
    const file = await readSharedArtifactFile({ shareId, index, viewerUserId });
    const segments = safeBlobSegments(file.relPath);
    if (!segments || segments[0] !== file.ownerUserId) return NextResponse.json({ error: "file_gone" }, { status: 410 });
    const buf = await readOwnedBlob({ userId: file.ownerUserId, segments });
    if (!buf) return NextResponse.json({ error: "file_gone" }, { status: 410 });
    const type = file.mime && file.mime !== "application/octet-stream" ? file.mime : figureMediaType(file.name);
    const body = buf.buffer instanceof ArrayBuffer
      ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
      : Uint8Array.from(buf);
    return new NextResponse(body, {
      headers: {
        "Content-Type": type,
        "Content-Length": String(buf.byteLength),
        "Content-Disposition": contentDisposition(file.name),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof ArtifactShareError) return NextResponse.json({ error: error.code }, { status: error.status });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
