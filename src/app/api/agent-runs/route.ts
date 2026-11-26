import { NextResponse } from "next/server";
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
  /**
   * 会话作用域的 run 列表（S7 集群接线用）。
   *
   * 聊天里的一轮产出的是 Message，不是 `AgentRun`；swarm 的父 run 只可能来自真正
   * 提交过执行的工作流（文献复现 / 定时任务 / 运行台）。任务页要看「这条对话里有没有
   * 一份跑完的结果可以二次分析」，所以按 `conversationId` 过滤，而不是把整个项目的
   * run 拉到前端再筛（会在项目 run 很多时漏掉本会话的那条）。
   * 归属仍由 `userId` 兜底，因此这个过滤不是权限边界。
   */
  const conversationId = url.searchParams.get("conversationId") || undefined;
  const takeParam = Number(url.searchParams.get("take") ?? 30);
  const take = Number.isSafeInteger(takeParam) ? Math.max(1, Math.min(100, takeParam)) : 30;
  const cursorId = url.searchParams.get("cursor") || undefined;
  const where = { userId, ...(projectId ? { projectId } : {}), ...(conversationId ? { conversationId } : {}) };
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
