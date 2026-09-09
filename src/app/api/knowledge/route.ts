import { NextResponse } from "next/server";
import {
  KnowledgeUploadError,
  MAX_KNOWLEDGE_FILE_BYTES,
  listKnowledge,
  normalizeKnowledgeCategory,
  saveKnowledge,
  saveKnowledgeUpload,
  stripKnowledgeMeta,
} from "@/lib/knowledge";
import { requireOpsWrite } from "@/lib/ops-auth";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const category = url.searchParams.get("category");
  const docs = listKnowledge({ category }).map((d) => ({
    id: d.id,
    file: d.file,
    title: d.title,
    category: d.category,
    preview: stripKnowledgeMeta(d.body).slice(0, 160),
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
  const categoryRaw = String(form.get("category") || "").trim();
  const category = normalizeKnowledgeCategory(categoryRaw) || categoryRaw || null;
  const files = collectFiles(form);
  if (!files.length) {
    return NextResponse.json({ error: "请选择要上传的文件" }, { status: 400 });
  }

  const saved: { file: string; title: string; category: string; warning?: string }[] = [];
  const errors: { name: string; error: string }[] = [];
  const warnings: string[] = [];

  for (const file of files) {
    if (file.size > MAX_KNOWLEDGE_FILE_BYTES) {
      errors.push({ name: file.name, error: "超过 10MB 上限" });
      continue;
    }
    try {
      const buffer = Buffer.from(await file.arrayBuffer());
      const results = await saveKnowledgeUpload({ name: file.name, buffer, category });
      saved.push(...results);
      for (const r of results) {
        if (r.warning) {
          const line = `${file.name}：${r.warning}`;
          if (!warnings.includes(line)) warnings.push(line);
        }
      }
    } catch (err) {
      const message =
        err instanceof KnowledgeUploadError ? err.message : `${file.name} 写入失败`;
      errors.push({ name: file.name, error: message });
    }
  }

  if (!saved.length) {
    return NextResponse.json(
      { error: errors[0]?.error || "上传失败", saved, errors, warnings },
      { status: 400 },
    );
  }

  return NextResponse.json({ saved, errors, warnings });
}

export async function POST(req: Request) {
  const auth = await requireOpsWrite(req, "knowledge");
  if ("error" in auth) return auth.error;

  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    return handleMultipart(req);
  }

  const body = (await req.json()) as { title?: string; body?: string; category?: string };
  const title = body.title?.trim();
  const text = body.body?.trim();
  if (!title || !text) return NextResponse.json({ error: "需要 title 和 body" }, { status: 400 });
  const saved = saveKnowledge(title, text, body.category);
  return NextResponse.json(saved);
}
