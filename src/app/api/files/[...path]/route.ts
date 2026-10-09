import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { blobPath } from "@/lib/files";
import { browserSvg } from "@/lib/plot/browser-svg";
import { readFile } from "fs/promises";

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
  const { path } = await ctx.params;
  if (path[0] !== userId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  try {
    const buf = await readFile(blobPath(path));
    const name = path[path.length - 1] || "file";
    const type = figureMediaType(name);
    const inline = new URL(req.url).searchParams.get("inline") === "1" && type.startsWith("image/");
    // Stored volcano SVGs may still have the matplotlib prologue. Rewrite on
    // the way out so an `<img>` thumbnail paints without re-running the job.
    const body = type === "image/svg+xml" ? browserSvg(buf.toString("utf8")) : buf;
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
