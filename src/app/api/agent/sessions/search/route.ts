import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { searchSessions } from "../_lib/session-store";
import { parsePagination } from "../_lib/sessions";

/**
 * `GET /api/agent/sessions/search?q=&take=` —— 会话检索。
 *
 * 先按标题/技能命中，再退化到首条用户消息；`matchedBy` 把「为什么命中」告诉
 * 前端，命中面不同要给的提示也不同（正文命中通常需要高亮片段，标题命中不需要）。
 *
 * `q` 为空返回空列表而不是全量：检索端点不该被当成列表端点的别名。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? url.searchParams.get("query") ?? "").trim();
  if (!q) return NextResponse.json({ sessions: [], matchedBy: "none", query: "" });

  const { take } = parsePagination(url.searchParams, { take: 20, max: 100 });
  const { sessions, matchedBy } = await searchSessions({ userId, query: q, take });
  return NextResponse.json({ sessions, matchedBy, query: q });
}
