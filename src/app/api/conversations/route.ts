import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { listWorkbenchTasks } from "@/lib/workbench/tasks";

/**
 * Sidebar task feed. One entry per analysis thread (with the plan it produced
 * attached), plus legacy plans that predate the thread pairing — so opening a
 * new analysis never strands the previous one.
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const tasks = await listWorkbenchTasks(userId);
  return NextResponse.json({ tasks });
}
