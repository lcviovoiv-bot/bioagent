import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { contentDisposition, figureMediaType, readOwnedBlob } from "@/lib/file-download";
import { prisma } from "@/lib/db";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { browserSvg } from "@/lib/plot/browser-svg";

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { path: rawPath } = await ctx.params;
  if (!Array.isArray(rawPath) || rawPath.length < 2 || rawPath.some((segment) =>
    typeof segment !== "string" || !segment || segment === "." || segment === ".." || /[\/\\:\u0000-\u001f\u007f]/.test(segment)
  )) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  // 路径的第一段不一定是谁：项目成员拿到的 relPath 以**归属人** id 开头，而前端
  // `apiFilesHref` 会先补自己的 id（历史行为，已缓存的 URL 也长这样）。所以按
  // 「原样」与「去掉调用者前缀」两种形状各查一次行，再用行的 project 归属定权限，
  // 最后只保留第一段等于归属人 id 的那个形状去读字节。
  const shapes = [...new Set([rawPath.join("\u0000"), rawPath.slice(1).join("\u0000")])].map((joined) => joined.split("\u0000"));
  // 既有可观测语义：请求别人的路径前缀是 403，自己前缀但读不到是 404（后者不泄露
  // 「这个文件登记在哪个项目」）。共享项目让「别人前缀」也可能是合法的，所以判定
  // 要在查到行并算出角色之后再下结论 —— 这里先备好映射。
  const deny = (): NextResponse =>
    rawPath[0] === userId
      ? NextResponse.json({ error: "not found" }, { status: 404 })
      : NextResponse.json({ error: "forbidden" }, { status: 403 });
  try {
    // ProjectFile paths are recorded with '/' by uploads and with the native
    // separator by job output indexing. Both candidates describe the complete
    // path, including the owner's user id; access is decided by project role
    // below, never by the fact that a path looks like it starts with an id.
    //
    // Keep the shape each candidate came from: `relPath` is the authority, so the
    // bytes must be read along the exact shape that matched it. Picking "any
    // shape starting with the owner id" is wrong for legacy doubled-user URLs
    // (`/<uid>/<uid>/<pid>/...`): both shapes start with that id, and the longer
    // one resolves to a non-existent `<uid>/<uid>` root (404 on a cached link).
    const candidates = shapes.flatMap((shape) => [
      { shape, relPath: shape.join("/") },
      { shape, relPath: shape.join("\\") },
    ]);
    const registered = await prisma.projectFile.findFirst({
      where: { relPath: { in: [...new Set(candidates.map((candidate) => candidate.relPath))] } },
      select: { name: true, mime: true, projectId: true, relPath: true, sourceRef: true },
    });
    if (!registered) return deny();

    // 单点判定：归属人 → owner；成员 → viewer/editor；工作区可见 → 同组织成员。
    // 非 owner 的路径前缀是归属人的 id，所以字节边界必须用归属人的根目录。
    const access = await resolveProjectFileAccess(userId, registered);
    if (!access) return deny();
    const ownerUserId = access.project.userId;
    const path = candidates.find((candidate) => candidate.relPath === registered.relPath)?.shape;
    if (!path || path[0] !== ownerUserId) return deny();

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
