import { NextResponse } from "next/server";

import { errorJson, json, mapCloudError } from "@/lib/cloud-storage/http";
import { createImportJob, parseImportFiles, parseTargetPath, requireWritableTarget } from "@/lib/cloud-storage/imports";
import { isCloudProvider } from "@/lib/cloud-storage/types";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { capabilityAllowed, capabilityDeniedBody } from "@/lib/runtime/capability-gate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `POST /api/cloud-storage/import`（上游 `Jy`）→ **只有** `{ import_id }`。
 *
 * 响应里多一个字段都会破坏前端那条「先本地插 `pending-<ts>`、拿到 id 立刻
 * 替换、再 3s 轮询」的路径，所以这里连 `status` 都不给。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  if (!capabilityAllowed("cloudStorage")) {
    return NextResponse.json(capabilityDeniedBody("cloudStorage"), { status: 503 });
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 256 * 1024);
    const provider = body.provider;
    if (!isCloudProvider(provider) || provider === "s3") throw new SettingsHttpError(400, "unsupported_provider");
    const files = parseImportFiles(body.files);
    const projectId = await requireWritableTarget(userId, body.project_id);
    const targetSegments = parseTargetPath(body.target_path);
    const importId = createImportJob({
      userId,
      provider,
      projectId,
      targetSegments,
      files: files.map((file) => ({ ref: file.file_id, name: file.name, size: file.size })),
    });
    return json({ import_id: importId }, 202);
  } catch (error) {
    if (error instanceof SettingsHttpError) return errorJson(error.code, error.status);
    return mapCloudError(error);
  }
}
