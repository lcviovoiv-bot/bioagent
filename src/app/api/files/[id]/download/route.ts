import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { contentDisposition, figureMediaType, readOwnedBlob, safeBlobSegments } from "@/lib/file-download";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { browserSvg } from "@/lib/plot/browser-svg";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/files/[id]/download`
 *
 * Streams bytes for a single `ProjectFile` by id using the exact same
 * authorization (`resolveProjectFileAccess`) and symlink-safe blob boundary
 * (`readOwnedBlob`) as `/api/files/[...path]`.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await ctx.params;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ error: "file_not_found" }, { status: 404, headers: NO_STORE });
  }

  const file = await prisma.projectFile.findUnique({ where: { id } });
  if (!file) {
    return NextResponse.json({ error: "file_not_found" }, { status: 404, headers: NO_STORE });
  }

  const access = await resolveProjectFileAccess(userId, file);
  if (!access) {
    return NextResponse.json({ error: "file_not_found" }, { status: 404, headers: NO_STORE });
  }
  if (file.kind === "folder") {
    return NextResponse.json({ error: "download_not_supported_for_folder" }, { status: 415, headers: NO_STORE });
  }

  const ownerUserId = access.project.userId;
  const segments = safeBlobSegments(file.relPath);
  if (!segments || segments.length < 2 || segments[0] !== ownerUserId) {
    return NextResponse.json({ error: "file_not_found" }, { status: 404, headers: NO_STORE });
  }

  const buf = await readOwnedBlob({ userId: ownerUserId, segments });
  if (!buf) {
    return NextResponse.json({ error: "file_not_found" }, { status: 404, headers: NO_STORE });
  }

  const name = file.name || segments[segments.length - 1] || "file";
  const type =
    file.mime && file.mime !== "application/octet-stream" ? file.mime : figureMediaType(name);
  const inline = new URL(req.url).searchParams.get("inline") === "1" && type.startsWith("image/");
  const body =
    type === "image/svg+xml"
      ? browserSvg(buf.toString("utf8"))
      : buf.buffer instanceof ArrayBuffer
        ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
        : Uint8Array.from(buf);

  return new NextResponse(body, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": contentDisposition(name, inline),
      "X-Content-Type-Options": "nosniff",
      ...NO_STORE,
    },
  });
}
