import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { recentSessions } from "../../../sessions/_lib/session-store";
import { parsePagination } from "../../../sessions/_lib/sessions";

/**
 * `GET /api/agent/user/sessions/recent` —— 最近会话（侧栏「最近任务」）。
 *
 * 默认排除已归档：归档的语义就是「从最近列表里拿掉」。想连归档一起看，
 * 走项目集合端点并显式 `includeArchived=1`。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { take } = parsePagination(new URL(req.url).searchParams, { take: 12, max: 50 });
  const sessions = await recentSessions(userId, take);
  return NextResponse.json({ sessions, take });
}
