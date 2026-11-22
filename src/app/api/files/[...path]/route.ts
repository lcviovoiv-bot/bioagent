import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { contentDisposition, figureMediaType, readOwnedBlob } from "@/lib/file-download";
import { prisma } from "@/lib/db";
import { browserSvg } from "@/lib/plot/browser-svg";

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { path: rawPath } = await ctx.params;
  // Older clients built /api/files/{userId}/{relPath} even though the stored
  // relPath already starts with <userId>/. Strip that duplicated leading
  // segment so already-cached URLs keep working; the ownership check below
  // still runs against the registered relPath.
  const path = Array.isArray(rawPath) && rawPath[0] === userId && rawPath[1] === userId
    ? rawPath.slice(1)
    : rawPath;
  if (!Array.isArray(path) || path.length < 2 || path.some((segment) =>
    typeof segment !== "string" || !segment || segment === "." || segment === ".." || /[\/\\:\u0000-\u001f\u007f]/.test(segment)
  )) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (path[0] !== userId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  try {
    // ProjectFile paths are recorded with '/' by uploads and with the native
    // separator by job output indexing. Both candidates describe the complete
    // path, including the user id; neither grants access without ownership.
    const candidates = [...new Set([path.join("/"), path.join("\\")])];
    const registered = await prisma.projectFile.findFirst({
      where: { relPath: { in: candidates }, project: { userId } },
      select: { id: true, name: true, mime: true },
    });
    if (!registered) return NextResponse.json({ error: "not found" }, { status: 404 });

    // Shared boundary (src/lib/file-download.ts): symlink/junction and
    // realpath containment checks plus an O_NOFOLLOW open.
    const buf = await readOwnedBlob({ userId, segments: path });
    if (!buf) return NextResponse.json({ error: "not found" }, { status: 404 });

    // The stored basename is content-addressed for direct uploads
    // (`<sha12>.tsv`), so downloading by path would hand the user a hash.
    // The row holds the name they uploaded; that is the name they get back.
    const storedName = path[path.length - 1] || "file";
    const name = registered.name || storedName;
    const type = registered.mime && registered.mime !== "application/octet-stream"
      ? registered.mime
      : figureMediaType(name);
    const inline = new URL(req.url).searchParams.get("inline") === "1" && type.startsWith("image/");
    // Stored volcano SVGs may still have the matplotlib prologue. Rewrite on
    // the way out so an `<img>` thumbnail paints without re-running the job.
    // Expose only the file bytes as a Web Response-compatible view, without
    // copying ordinary filesystem buffers or exposing their pooled backing bytes.
    const body = type === "image/svg+xml" ? browserSvg(buf.toString("utf8"))
      : buf.buffer instanceof ArrayBuffer ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
      : Uint8Array.from(buf);
    return new NextResponse(body, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": contentDisposition(name, inline),
      },
    });
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
