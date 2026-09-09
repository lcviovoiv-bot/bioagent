import { randomBytes } from "crypto";
import { createReadStream, existsSync } from "fs";
import { unlink, writeFile } from "fs/promises";
import { basename, extname, join } from "path";
import { Readable } from "stream";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  RESULT_ZIP_DIR,
  RESULT_ZIP_MAX_BYTES,
  ensureResultZipDir,
  isZipUpload,
  resultZipAbsPath,
  serializeResultZipMeta,
} from "@/lib/intake/result-zip";
import { requireOpsWrite } from "@/lib/ops-auth";

export const runtime = "nodejs";

function contentDisposition(filename: string) {
  const ascii = filename.replace(/[^\x20-\x7E]/g, "_") || "result.zip";
  const encoded = encodeURIComponent(filename);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = await prisma.intakeSession.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "测试单不存在" }, { status: 404 });
  if (!row.resultZipPath) {
    return NextResponse.json({ error: "尚未上传测试结果" }, { status: 404 });
  }
  const abs = resultZipAbsPath(row.resultZipPath);
  if (!existsSync(abs)) {
    return NextResponse.json({ error: "测试结果文件不存在" }, { status: 404 });
  }
  const stream = Readable.toWeb(createReadStream(abs)) as unknown as BodyInit;
  const name = row.resultZipName || basename(row.resultZipPath) || "测试结果.zip";
  return new NextResponse(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(name),
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireOpsWrite(req, "test-orders");
  if ("error" in auth) return auth.error;

  const { id } = await ctx.params;
  const row = await prisma.intakeSession.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "测试单不存在" }, { status: 404 });

  try {
    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("multipart/form-data")) {
      return NextResponse.json({ error: "请使用 multipart 上传 ZIP" }, { status: 400 });
    }

    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "请选择 ZIP 文件" }, { status: 400 });
    }
    if (file.size <= 0) {
      return NextResponse.json({ error: "文件为空" }, { status: 400 });
    }
    if (file.size > RESULT_ZIP_MAX_BYTES) {
      return NextResponse.json({ error: "ZIP 不能超过 80MB" }, { status: 400 });
    }

    const mime = file.type || "application/octet-stream";
    if (!isZipUpload(file.name, mime)) {
      return NextResponse.json({ error: "仅支持 .zip 压缩包" }, { status: 400 });
    }

    const dir = ensureResultZipDir(id);
    const stored = `${randomBytes(8).toString("hex")}.zip`;
    const abs = join(dir, stored);
    const relative = join(RESULT_ZIP_DIR, id, stored).replace(/\\/g, "/");
    const buf = Buffer.from(await file.arrayBuffer());
    await writeFile(abs, buf);

    if (row.resultZipPath) {
      const prev = resultZipAbsPath(row.resultZipPath);
      if (existsSync(prev) && prev !== abs) {
        await unlink(prev).catch(() => undefined);
      }
    }

    const baseName = basename(file.name || "测试结果", extname(file.name || ""));
    const originalName =
      file.name && extname(file.name).toLowerCase() === ".zip"
        ? file.name
        : `${baseName || "测试结果"}.zip`;

    const updated = await prisma.intakeSession.update({
      where: { id },
      data: {
        resultZipPath: relative,
        resultZipName: originalName,
        resultZipUploadedAt: new Date(),
      },
    });

    return NextResponse.json({
      ok: true,
      resultZip: serializeResultZipMeta(updated),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "上传失败" },
      { status: 400 },
    );
  }
}
