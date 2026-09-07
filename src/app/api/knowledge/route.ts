import { NextResponse } from "next/server";
import { listKnowledge, saveKnowledge } from "@/lib/knowledge";

export async function GET() {
  const docs = listKnowledge().map((d) => ({
    id: d.id,
    file: d.file,
    title: d.title,
    preview: d.body.slice(0, 160),
  }));
  return NextResponse.json(docs);
}

export async function POST(req: Request) {
  const body = (await req.json()) as { title?: string; body?: string };
  const title = body.title?.trim();
  const text = body.body?.trim();
  if (!title || !text) return NextResponse.json({ error: "需要 title 和 body" }, { status: 400 });
  const saved = saveKnowledge(title, text);
  return NextResponse.json(saved);
}
