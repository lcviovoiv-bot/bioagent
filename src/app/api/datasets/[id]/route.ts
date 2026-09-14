import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { completeObjectUpload, prepareObjectUpload, serializeDataset } from "@/lib/datasets";
import { prisma } from "@/lib/db";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await resolveUserId(req, { fallbackDemo: false });
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const { id } = await ctx.params;
  const body = (await req.json()) as {
    action?: "presign" | "complete";
    filename?: string;
    sizeBytes?: number;
    sha256?: string;
    objectKey?: string;
  };

  const dataset = await prisma.dataset.findFirst({ where: { id, userId } });
  if (!dataset) return NextResponse.json({ error: "数据集不存在" }, { status: 404 });

  try {
    if (body.action === "complete") {
      if (!body.objectKey) return NextResponse.json({ error: "objectKey required" }, { status: 400 });
      const object = await completeObjectUpload({
        userId,
        datasetId: id,
        objectKey: body.objectKey,
        sizeBytes: body.sizeBytes,
        sha256: body.sha256,
      });
      return NextResponse.json({
        object: { ...object, sizeBytes: object.sizeBytes.toString() },
      });
    }

    if (!body.filename) return NextResponse.json({ error: "filename required" }, { status: 400 });
    const prepared = await prepareObjectUpload({
      req,
      userId,
      datasetId: id,
      filename: body.filename,
      sizeBytes: Number(body.sizeBytes || 0),
      sha256: body.sha256,
    });
    return NextResponse.json({
      dataset: serializeDataset({ ...prepared.dataset, objects: [] }),
      object: { ...prepared.object, sizeBytes: prepared.object.sizeBytes.toString() },
      upload: prepared.upload,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "upload prepare failed" }, { status: 400 });
  }
}
