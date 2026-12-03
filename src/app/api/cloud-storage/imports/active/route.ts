import { NextResponse } from "next/server";

import { errorJson, json, mapCloudError } from "@/lib/cloud-storage/http";
import { cancelImport, listActiveImports } from "@/lib/cloud-storage/imports";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, SettingsHttpError } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function importIdOf(req: Request): string | undefined {
  const raw = new URL(req.url).searchParams.get("import_id");
  if (raw === null) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 128) throw new SettingsHttpError(400, "invalid_import_id");
  return trimmed;
}

/**
 * `GET /api/cloud-storage/imports/active`（上游 `QX`）。
 *
 * `import_id` **可选**：
 *  - 给了 → `{ import_id, done, files[] }`（单任务快照）；
 *  - 没给 → `{ imports: [...] }`（当前用户全部活跃导入）。
 *
 * 后者是「导入到一半切页/刷新」唯一的恢复路径（INV-03 §4.2）。轮询快照而
 * 非推送，所以这里每次都是真实当前状态，不缓存。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    const importId = importIdOf(req);
    const jobs = listActiveImports(userId, importId);
    if (importId) {
      const [job] = jobs;
      if (!job) return errorJson("import_not_found", 404);
      return json(job);
    }
    return json({ imports: jobs });
  } catch (error) {
    if (error instanceof SettingsHttpError) return errorJson(error.code, error.status);
    return mapCloudError(error);
  }
}

/**
 * `DELETE /api/cloud-storage/imports/active?import_id=`（上游 `wz`）。
 *
 * 取消是服务端动作，不只是「前端停止轮询」：`wz` 存在的意义就是让任务在
 * 服务端停下来（INV-03 §E2-2 证据 B）。没有 `import_id` 时取消全部。
 */
export async function DELETE(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
    const importId = importIdOf(req);
    if (importId) {
      const cancelled = cancelImport(userId, importId);
      return json(cancelled ? { success: true } : { success: false, error: "import_not_found" });
    }
    for (const job of listActiveImports(userId)) cancelImport(userId, job.import_id);
    return json({ success: true });
  } catch (error) {
    if (error instanceof SettingsHttpError) return errorJson(error.code, error.status);
    return mapCloudError(error);
  }
}
