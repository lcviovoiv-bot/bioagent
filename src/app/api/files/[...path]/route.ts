import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { blobPath, blobRoot } from "@/lib/files";
import { prisma } from "@/lib/db";
import { browserSvg } from "@/lib/plot/browser-svg";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";

function figureMediaType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".pdf")) return "application/pdf";
  return "application/octet-stream";
}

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
      select: { id: true },
    });
    if (!registered) return NextResponse.json({ error: "not found" }, { status: 404 });

    // Reject symlinks and junctions at every component, including blob root.
    // This is not atomic against directory replacement and cannot detect hard
    // links to files elsewhere in the filesystem.
    const rootInfo = await lstat(blobRoot());
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error("invalid blob root");
    for (let i = 1; i <= path.length; i++) {
      const info = await lstat(blobPath(path.slice(0, i)));
      if (info.isSymbolicLink() || (i === path.length ? !info.isFile() : !info.isDirectory())) throw new Error("invalid path component");
    }
    const root = await realpath(blobRoot());
    const userRoot = await realpath(blobPath([userId]));
    const withinRoot = relative(root, userRoot);
    if (!withinRoot || isAbsolute(withinRoot) || withinRoot === ".." || withinRoot.startsWith(`..${sep}`)) throw new Error("user path escape");
    const filePath = await realpath(blobPath(path));
    const within = relative(userRoot, filePath);
    if (!within || isAbsolute(within) || within === ".." || within.startsWith(`..${sep}`)) throw new Error("path escape");
    const handle = await open(blobPath(path), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    let buf: Buffer;
    try {
      if (!(await handle.stat()).isFile()) throw new Error("not a file");
      buf = await handle.readFile();
    } finally {
      await handle.close();
    }
    const name = path[path.length - 1] || "file";
    const type = figureMediaType(name);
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
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/"/g, "")}"`,
      },
    });
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
