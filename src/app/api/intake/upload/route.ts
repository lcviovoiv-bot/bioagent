import { randomBytes } from "crypto";
import { mkdir, writeFile } from "fs/promises";
import { extname, join } from "path";
import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import { attachUpload } from "@/lib/intake/session";

export const runtime = "nodejs";

const ALLOWED_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf", ".doc", ".docx"]);
const ALLOWED_MIME_PREFIX = ["image/"];
const ALLOWED_MIME = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const MAX_BYTES = 12 * 1024 * 1024;

function safeExt(name: string, mime: string) {
  const e = extname(name || "").toLowerCase();
  if (ALLOWED_EXT.has(e)) return e;
  if (mime === "application/pdf") return ".pdf";
  if (mime.includes("wordprocessingml")) return ".docx";
  if (mime === "application/msword") return ".doc";
  if (mime.startsWith("image/")) return `.${mime.slice(6).split("+")[0] || "png"}`;
  return "";
}

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const sessionId = String(form.get("sessionId") || "");
    const fieldId = String(form.get("fieldId") || "references");
    const file = form.get("file");
    if (!sessionId) return NextResponse.json({ error: "sessionId required" }, { status: 400 });
    if (!(file instanceof File)) return NextResponse.json({ error: "请选择文件" }, { status: 400 });
    if (file.size <= 0) return NextResponse.json({ error: "文件为空" }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "文件不能超过 12MB" }, { status: 400 });

    const mime = file.type || "application/octet-stream";
    const okMime =
      ALLOWED_MIME_PREFIX.some((p) => mime.startsWith(p)) ||
      ALLOWED_MIME.has(mime) ||
      mime === "application/octet-stream";
    const ext = safeExt(file.name, mime);
    if (!okMime || !ext || !ALLOWED_EXT.has(ext)) {
      return NextResponse.json({ error: "仅支持图片、PDF 或 Word（.doc/.docx）" }, { status: 400 });
    }

    const dir = join(process.cwd(), "uploads/intake", sessionId);
    await mkdir(dir, { recursive: true });
    const id = randomBytes(8).toString("hex");
    const stored = `${id}${ext}`;
    const buf = Buffer.from(await file.arrayBuffer());
    await writeFile(join(dir, stored), buf);

    const meta = {
      id,
      name: file.name || stored,
      mime,
      size: file.size,
      url: `/api/intake/files/${sessionId}/${stored}`,
      fieldId,
    };
    const session = await attachUpload(sessionId, fieldId, meta, DEMO_USER_ID);
    return NextResponse.json({ file: meta, session });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "上传失败" }, { status: 400 });
  }
}
