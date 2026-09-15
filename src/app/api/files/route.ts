import { NextResponse } from "next/server";
import { extname } from "path";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ensureProject } from "@/lib/hpc/jobs";
import { sha256, writeBlob } from "@/lib/files";

const MAX = 50 * 1024 * 1024;
const OK = new Set([".tsv", ".csv", ".txt", ".svg", ".png", ".jpg", ".json"]);

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "请选择文件" }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ error: "文件不能超过 50MB；更大文件请走对象存储直传" }, { status: 400 });
  const ext = extname(file.name || "").toLowerCase();
  if (ext && !OK.has(ext)) return NextResponse.json({ error: "首期仅支持 tsv/csv/txt/图片" }, { status: 400 });
  const project = await ensureProject(userId);
  const buf = Buffer.from(await file.arrayBuffer());
  const id = sha256(buf).slice(0, 12);
  const stored = `${id}${ext || ".tsv"}`;
  const rel = `${userId}/${project.id}/in/${stored}`;
  await writeBlob([userId, project.id, "in", stored], buf);
  const rec = await prisma.projectFile.create({
    data: {
      projectId: project.id,
      kind: "input",
      name: file.name,
      relPath: rel,
      mime: file.type || "text/plain",
      size: buf.length,
      sha256: sha256(buf),
    },
  });
  return NextResponse.json({ file: rec });
}
