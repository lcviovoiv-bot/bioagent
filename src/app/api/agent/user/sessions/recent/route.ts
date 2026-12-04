import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { listWorkbenchTasksForViewer } from "@/lib/workbench/tasks";
import { parsePagination } from "../../../sessions/_lib/sessions";

/**
 * `GET /api/agent/user/sessions/recent` —— 最近会话（侧栏「最近任务」）。
 *
 * 委托给 `listWorkbenchTasksForViewer` 这一条统一 feed，而不是另起一套
 * `recentSessions()` 查询：侧栏真正渲染的是 `GET /api/conversations`，两套查询
 * 各自过滤（项目、共享、归档、父会话）必然对不上——「最近的会话不展示」就是
 * 这么来的。现在两条端点同源，语义只有一处。
 *
 * 默认排除已归档：归档的语义就是「从最近列表里拿掉」。想连归档一起看，走项目
 * 集合端点并显式 `includeArchived=1`。
 *
 * 缓存：响应带 `Cache-Control: private, no-store`。这里**不写** `export const
 * dynamic = "force-dynamic"`——Next 16 的 route handler 默认就不静态化，而
 * `tests/billing-projects/endpoints.test.ts` 的契约测试禁止 route.ts 出现 HTTP
 * 方法以外的导出（`export const dynamic` 会被判成「helper 混进 route」）。语义
 * 完全一致，没必要为此动测试。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { take } = parsePagination(new URL(req.url).searchParams, { take: 12, max: 50 });
  const sessions = await listWorkbenchTasksForViewer(userId, take);
  return NextResponse.json(
    { sessions, take },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
