import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { putUploadPart, UploadError } from "@/lib/uploads/session";
import { withUploadPartBody } from "@/lib/uploads/bounded-request";
import { prisma } from "@/lib/db";

export async function PUT(req: Request, ctx: { params: Promise<{ id: string; n: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id, n } = await ctx.params;
  const partNumber = Number(n);
  try {
    const session = await prisma.uploadSession.findUnique({ where: { id } });
    return await withUploadPartBody(req, session, userId, partNumber, async (body, validSession) => {
      const result = await putUploadPart({ userId, uploadId: id, partNumber, body });
      return NextResponse.json({
        uploadId: id,
        partNumber,
        received: result.received,
        partCount: validSession.partCount,
        progress: result.received.length / validSession.partCount,
      });
    });
  } catch (e) {
    if (e instanceof UploadError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
