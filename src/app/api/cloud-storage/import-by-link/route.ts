import { NextResponse } from "next/server";

import { errorJson, json, mapCloudError } from "@/lib/cloud-storage/http";
import { createImportJob, parseImportLinks, parseTargetPath, requireWritableTarget } from "@/lib/cloud-storage/imports";
import { requireLinkedUser } from "@/lib/control/session-user";
import { capabilityAllowed, capabilityDeniedBody } from "@/lib/runtime/capability-gate";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `POST /api/cloud-storage/import-by-link`（上游 `eV`）→ 只有 `{ import_id }`。
 *
 * 一条链接一个文件、全部落在同一个任务里：上游返回的也是单个 `import_id`，
 * 前端只有一个进度面板。`provider` 记为 `s3`（链接形态在任务内部逐条判定，
 * 因为一次粘贴里可能既有 Drive 又有预签名 URL）。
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
    const links = parseImportLinks(body.links);
    const projectId = await requireWritableTarget(userId, body.project_id);
    const targetSegments = parseTargetPath(body.target_path);
    const importId = createImportJob({
      userId,
      provider: "s3",
      projectId,
      targetSegments,
      files: links.map((link, index) => ({
        ref: link.url,
        name: link.name?.trim() || `link-${index + 1}`,
        size: 0,
        folderName: link.folder_name ?? "",
      })),
    });
    return json({ import_id: importId }, 202);
  } catch (error) {
    if (error instanceof SettingsHttpError) return errorJson(error.code, error.status);
    return mapCloudError(error);
  }
}
