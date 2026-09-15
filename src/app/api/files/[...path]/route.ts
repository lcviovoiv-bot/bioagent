import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { blobPath } from "@/lib/files";
import { readFile } from "fs/promises";

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { path } = await ctx.params;
  if (path[0] !== userId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  try {
    const buf = await readFile(blobPath(path));
    const name = path[path.length - 1] || "file";
    const type = name.endsWith(".svg") ? "image/svg+xml" : "application/octet-stream";
    return new NextResponse(buf, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `attachment; filename="${name}"`,
      },
    });
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
