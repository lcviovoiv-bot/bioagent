import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { initUploadSession, UploadError } from "@/lib/uploads/session";
import { METHOD_LABEL } from "@/lib/uploads/strategy";

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  try {
    const body = (await req.json()) as { name?: string; sizeBytes?: number; mime?: string };
    const { session, strategy } = await initUploadSession({
      userId,
      name: body.name || "upload.bin",
      sizeBytes: Number(body.sizeBytes),
      mime: body.mime,
    });
    return NextResponse.json({
      uploadId: session.id,
      method: strategy.method,
      methodLabel: METHOD_LABEL[strategy.method],
      partSize: strategy.partSize,
      partCount: strategy.partCount,
      reason: strategy.reason,
      productionNote: strategy.productionNote,
      sizeBytes: String(session.sizeBytes),
    });
  } catch (e) {
    if (e instanceof UploadError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
