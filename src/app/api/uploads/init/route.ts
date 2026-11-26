import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { initUploadSession, UploadError } from "@/lib/uploads/session";
import { ProjectScopeError } from "@/lib/projects/access";
import { readRequestProjectId } from "@/lib/projects/request-scope";
import { readBoundedRequest } from "@/lib/uploads/bounded-request";
import { METHOD_LABEL } from "@/lib/uploads/strategy";
import { capabilityAllowed, capabilityDeniedBody } from "@/lib/runtime/capability-gate";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";

export async function POST(req: Request) {
  const blocked = maintenanceBlocked("uploads.init");
  if (blocked) return blocked;
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  if (!capabilityAllowed("cloudStorage")) {
    return NextResponse.json(capabilityDeniedBody("cloudStorage"), { status: 503 });
  }
  try {
    const bytes = await readBoundedRequest(req, 16 * 1024);
    let body: { name?: string; sizeBytes?: number; mime?: string; projectId?: string; project_id?: string; folderId?: string };
    try { body = JSON.parse(bytes.toString("utf8")); }
    catch { throw new UploadError("无效的上传请求", 400); }
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        (body.name !== undefined && (typeof body.name !== "string" || body.name.length > 1024)) ||
        (body.mime !== undefined && (typeof body.mime !== "string" || body.mime.length > 255))) {
      throw new UploadError("无效的上传请求", 400);
    }
    // Both spellings are accepted: the browser uses projectId, CLI/tools use project_id.
    const projectId = readRequestProjectId(body.projectId, body.project_id);
    if (projectId === "invalid") throw new UploadError("invalid projectId", 400);
    // All supported folder uploads fit the direct channel under uploadMaxBytes().
    if (body.folderId !== undefined) throw new UploadError("文件夹上传超过单文件限额", 413);
    const { session, strategy } = await initUploadSession({
      userId,
      name: body.name || "upload.bin",
      sizeBytes: Number(body.sizeBytes),
      mime: body.mime,
      projectId,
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
    // 显式项目不可写：把判定结果如实回给调用方，绝不静默改投默认项目。
    if (e instanceof ProjectScopeError) {
      return NextResponse.json({ code: e.code, error: e.message }, { status: e.status });
    }
    throw e;
  }
}
