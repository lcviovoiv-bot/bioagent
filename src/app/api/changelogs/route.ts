import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { settingsJson } from "@/lib/settings/http";
import { sortedChangelogs } from "../_lib/catalog";

export const dynamic = "force-dynamic";

/**
 * GET /api/changelogs?limit=20
 *
 * 上游：`GET /v2/changelogs?limit=20 → {changelogs:[…]}`（匿名 401，故此处也要求登录）。
 * 分页用 limit 语义（不是 take/skip），默认 20、上限 100。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  const raw = new URL(req.url).searchParams.get("limit");
  let limit = 20;
  if (raw !== null && raw !== "") {
    if (!/^\d+$/.test(raw)) return settingsJson({ error: "invalid_limit" }, 400);
    limit = Number(raw);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) return settingsJson({ error: "invalid_limit" }, 400);
  }
  const all = sortedChangelogs();
  return settingsJson({ changelogs: all.slice(0, limit), total: all.length });
}
