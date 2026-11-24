import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { contentDisposition, figureMediaType, readOwnedBlob } from "@/lib/file-download";
import { prisma } from "@/lib/db";
import { resolveProjectAccess } from "@/lib/projects/access";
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
  try {
    // ProjectFile paths are recorded with '/' by uploads and with the native
    // separator by job output indexing. Both candidates describe the complete
    // path, including the owner's user id; access is decided by project role
    // below, never by the fact that a path looks like it starts with an id.
    const candidates = [...new Set([path.join("/"), path.join("\\")])];
    const registered = await prisma.projectFile.findFirst({
      where: { relPath: { in: candidates } },
      select: { id: true, name: true, mime: true, project: { select: { id: true } } },
    });
    if (!registered) return NextResponse.json({ error: "not found" }, { status: 404 });

    // 单点判定：归属人 → owner；成员 → viewer/editor；工作区可见 → 同组织成员。
    // 非 owner 的路径前缀是归属人的 id，所以字节边界必须用归属人的根目录。
    const access = await resolveProjectAccess(userId, registered.project.id);
    if (!access || access.role === "none") return NextResponse.json({ error: "not found" }, { status: 404 });
    const ownerUserId = access.project.userId;
    if (path[0] !== ownerUserId) return NextResponse.json({ error: "not found" }, { status: 404 });

    // Shared boundary (src/lib/file-download.ts): symlink/junction and
    // realpath containment checks plus an O_NOFOLLOW open.
    const buf = await readOwnedBlob({ userId: ownerUserId, segments: path });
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
