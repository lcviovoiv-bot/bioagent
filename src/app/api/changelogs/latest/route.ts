import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { settingsJson } from "@/lib/settings/http";
import { latestChangelog } from "../_lib/catalog";

export const dynamic = "force-dynamic";

/**
 * GET /api/changelogs/latest
 *
 * 上游语义：返回**单个对象或 null**（不是数组、不是 404）。
 * 前端拿 `changelog_id` 去比 `dismissed-changelogs` 集合决定是否自动弹窗。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  const entry = latestChangelog();
  // 没有条目时显式返回 null body，让前端 `!!data` 判断成立。
  const response = entry ? settingsJson(entry) : new NextResponse("null", {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
  });
  return response;
}
