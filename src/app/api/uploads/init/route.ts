import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { initUploadSession, UploadError } from "@/lib/uploads/session";
import { readBoundedRequest } from "@/lib/uploads/bounded-request";
import { METHOD_LABEL } from "@/lib/uploads/strategy";
import { capabilityAllowed, capabilityDeniedBody } from "@/lib/runtime/capability-gate";
import { maintenanceActive, maintenanceDeniedBody } from "@/lib/runtime/maintenance-gate";

export async function POST(req: Request) {
  if (maintenanceActive()) {
    return NextResponse.json(maintenanceDeniedBody(), { status: 503 });
  }
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  if (!capabilityAllowed("cloudStorage")) {
    return NextResponse.json(capabilityDeniedBody("cloudStorage"), { status: 503 });
  }
  try {
    const bytes = await readBoundedRequest(req, 16 * 1024);
    let body: { name?: string; sizeBytes?: number; mime?: string };
    try { body = JSON.parse(bytes.toString("utf8")); }
    catch { throw new UploadError("无效的上传请求", 400); }
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        (body.name !== undefined && (typeof body.name !== "string" || body.name.length > 255)) ||
        (body.mime !== undefined && (typeof body.mime !== "string" || body.mime.length > 255))) {
      throw new UploadError("无效的上传请求", 400);
    }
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
