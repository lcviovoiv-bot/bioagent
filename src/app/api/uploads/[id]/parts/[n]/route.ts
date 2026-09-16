import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { putUploadPart, readBodyBuffer, UploadError } from "@/lib/uploads/session";
import { prisma } from "@/lib/db";
import { PART_SIZE_OBJECT } from "@/lib/uploads/strategy";

export async function PUT(req: Request, ctx: { params: Promise<{ id: string; n: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id, n } = await ctx.params;
  const partNumber = Number(n);
  try {
    const session = await prisma.uploadSession.findUnique({ where: { id } });
    if (!session || session.userId !== userId) {
      return NextResponse.json({ error: "上传会话不存在" }, { status: 404 });
    }
    const body = await readBodyBuffer(req, Math.max(session.partSize, PART_SIZE_OBJECT));
    const result = await putUploadPart({ userId, uploadId: id, partNumber, body });
    return NextResponse.json({
      uploadId: id,
      partNumber,
      received: result.received,
      partCount: session.partCount,
      progress: result.received.length / session.partCount,
    });
  } catch (e) {
    if (e instanceof UploadError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
