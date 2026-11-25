import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { listWorkbenchTasksForViewer } from "@/lib/workbench/tasks";

/**
 * Sidebar task feed. One entry per analysis thread (with the plan it produced
 * attached), plus legacy plans that predate the thread pairing — so opening a
 * new analysis never strands the previous one.
 *
 * 共享项目里的任务也在这里出现（成员不再登录后一片空白）。每行带 `role` /
 * `shared` / `ownerUserId`：非 owner 的行**不带** run、pipeline 与计费/作业
 * 明细，客户端据此把任务页锁成只读。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const projectId = new URL(req.url).searchParams.get("projectId") || undefined;
  const tasks = await listWorkbenchTasksForViewer(userId, 50, projectId);
  return NextResponse.json({ tasks }, { headers: { "Cache-Control": "private, no-store" } });
}
