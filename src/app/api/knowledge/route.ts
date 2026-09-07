import { NextResponse } from "next/server";
import {
  KnowledgeUploadError,
  MAX_KNOWLEDGE_FILE_BYTES,
  listKnowledge,
  saveKnowledge,
  saveKnowledgeUpload,
} from "@/lib/knowledge";

export const runtime = "nodejs";

export async function GET() {
  const docs = listKnowledge().map((d) => ({
    id: d.id,
    file: d.file,
    title: d.title,
    preview: d.body.slice(0, 160),
  }));
  return NextResponse.json(docs);
}

function collectFiles(form: FormData): File[] {
  const files: File[] = [];
  for (const value of form.values()) {
    if (value instanceof File && value.name) files.push(value);
  }
  return files;
}

async function handleMultipart(req: Request) {
  const form = await req.formData();
  const files = collectFiles(form);
  if (!files.length) {
    return NextResponse.json({ error: "请选择要上传的文件" }, { status: 400 });
  }

  const saved: { file: string; title: string }[] = [];
  const errors: { name: string; error: string }[] = [];

  for (const file of files) {
    if (file.size > MAX_KNOWLEDGE_FILE_BYTES) {
      errors.push({ name: file.name, error: "超过 5MB 上限" });
      continue;
    }
    try {
      const buffer = Buffer.from(await file.arrayBuffer());
      const result = await saveKnowledgeUpload({ name: file.name, buffer });
      saved.push(result);
    } catch (err) {
      const message =
        err instanceof KnowledgeUploadError ? err.message : `${file.name} 写入失败`;
      errors.push({ name: file.name, error: message });
    }
  }

  if (!saved.length) {
    return NextResponse.json(
      { error: errors[0]?.error || "上传失败", saved, errors },
      { status: 400 },
    );
  }

  return NextResponse.json({ saved, errors });
}

export async function POST(req: Request) {
  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    return handleMultipart(req);
  }

  const body = (await req.json()) as { title?: string; body?: string };
  const title = body.title?.trim();
  const text = body.body?.trim();
  if (!title || !text) return NextResponse.json({ error: "需要 title 和 body" }, { status: 400 });
  const saved = saveKnowledge(title, text);
  return NextResponse.json(saved);
}
