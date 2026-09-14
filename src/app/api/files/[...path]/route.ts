import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { blobPath } from "@/lib/files";
import { readFile } from "fs/promises";

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const userId = (await resolveUserId(req))!;
  const { path } = await ctx.params;
  if (path[0] !== userId && userId !== "user-demo") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  try {
    const buf = await readFile(blobPath(path));
    const name = path[path.length - 1] || "file";
    const type = name.endsWith(".svg")
      ? "image/svg+xml"
      : name.endsWith(".md") || name.endsWith(".txt") || name.endsWith(".tsv")
        ? "text/plain; charset=utf-8"
        : name.endsWith(".png")
          ? "image/png"
          : "application/octet-stream";
    const inline = /\.(svg|png|jpg|jpeg|gif|md|txt|tsv|csv)$/i.test(name);
    return new NextResponse(buf, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
      },
    });
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
