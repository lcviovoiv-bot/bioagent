import { readFile, stat } from "fs/promises";
import { join, normalize } from "path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export async function GET(_req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const { path: parts } = await ctx.params;
  if (!parts?.length) return NextResponse.json({ error: "not found" }, { status: 404 });
  const joined = parts.join("/");
  if (joined.includes("..")) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const rel = normalize(joined);
  if (rel.startsWith("..") || rel.includes("/../")) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const abs = join(process.cwd(), "uploads/intake", rel);
  try {
    const st = await stat(abs);
    if (!st.isFile()) return NextResponse.json({ error: "not found" }, { status: 404 });
    const data = await readFile(abs);
    const ext = abs.slice(abs.lastIndexOf(".")).toLowerCase();
    return new NextResponse(data, {
      headers: {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
