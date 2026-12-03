import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject, settingsJson, SettingsHttpError } from "@/lib/settings/http";
import { findChangelog } from "../_lib/catalog";
import { markRead, readReceipt, syncFromLocal } from "../_lib/receipts";

export const dynamic = "force-dynamic";

/**
 * GET /api/changelogs/read
 *
 * 跨设备回执：`{last_read_at, dismissed_ids, synced_at}`。
 * 前端把它与本地 `dismissed-changelogs` 合并（本地优先），服务端不可用时静默降级。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    return settingsJson(await readReceipt(userId));
  } catch {
    return settingsJson({ error: "changelog_receipt_unavailable" }, 503);
  }
}

/**
 * POST /api/changelogs/read
 *
 * body: `{ changelog_id: string, local_ids?: string[] }`
 *  - 只传 `changelog_id` → 标记单条已读（幂等）；
 *  - 附带 `local_ids` → 顺便把本地集合整体上抬（清缓存/换设备后重新对齐），仍限 50 条。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 8192);
    const allowed = new Set(["changelog_id", "local_ids"]);
    if (Object.keys(body).some((key) => !allowed.has(key))) {
      return settingsJson({ error: "invalid_read_receipt" }, 400);
    }
    const changelogId = typeof body.changelog_id === "string" ? body.changelog_id.trim() : "";
    if (!changelogId || changelogId.length > 128) return settingsJson({ error: "invalid_read_receipt" }, 400);
    if (!findChangelog(changelogId)) return settingsJson({ error: "changelog_not_found" }, 404);

    let localIds: string[] = [];
    if (body.local_ids !== undefined) {
      if (!Array.isArray(body.local_ids) || body.local_ids.length > 200) {
        return settingsJson({ error: "invalid_read_receipt" }, 400);
      }
      localIds = body.local_ids.filter((id): id is string => typeof id === "string" && id.length <= 128);
    }

    const receipt = localIds.length > 0
      ? await syncFromLocal(userId, [...localIds, changelogId])
      : await markRead(userId, changelogId);
    return settingsJson({ ...receipt, changelog_id: changelogId });
  } catch (error) {
    if (error instanceof SettingsHttpError) return settingsJson({ error: error.code }, error.status);
    return settingsJson({ error: "changelog_receipt_unavailable" }, 503);
  }
}
