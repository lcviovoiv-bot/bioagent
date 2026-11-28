import { NextResponse } from "next/server";
import { runReadWhere } from "@/lib/agent/runtime/run-access";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { submitRunRequest } from "@/lib/agent/runtime/submit-and-dispatch";

export const dynamic = "force-dynamic";

/**
 * The runtime run collection.
 *
 * `GET` lists runs. `POST` is the only way in: it resolves a spec from the
 * request, seals it, funds it and dispatches it in the same call, so a run is
 * never left waiting for a second approval click. The handler itself lives in
 * `submit-and-dispatch.ts` because the chat-adjacent callers reach the same
 * code; this file owns only the HTTP surface.
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const url = new URL(req.url);
  const projectId = url.searchParams.get("projectId") || undefined;
  const takeParam = Number(url.searchParams.get("take") ?? 30);
  const take = Number.isSafeInteger(takeParam) ? Math.max(1, Math.min(100, takeParam)) : 30;
  const cursorId = url.searchParams.get("cursor") || undefined;
  // 自己跑的 + 交接给自己的，缺一段都会让交接后的任务显示「没跑过」。
  const where = { ...runReadWhere(userId), ...(projectId ? { projectId } : {}) };
  if (cursorId && !(await prisma.agentRun.findFirst({ where: { ...where, id: cursorId }, select: { id: true } }))) {
    return NextResponse.json({ error: "cursor_not_found" }, { status: 400 });
  }
  const runs = await prisma.agentRun.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: take + 1, ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}) });
  const hasMore = runs.length > take;
  if (hasMore) runs.pop();
  return NextResponse.json({ runs, nextCursor: hasMore ? runs.at(-1)?.id ?? null : null });
}

/** Submit a resolved spec and dispatch it. One call, one run, no approval. */
export async function POST(req: Request) {
  return submitRunRequest(req);
}
