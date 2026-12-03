import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOwnedConversation } from "../../sessions/_lib/guard";
import { deriveSessionStatus } from "../../sessions/_lib/sessions";
import { prismaSessionStateStore } from "../../sessions/_lib/session-state";

/**
 * `GET /api/agent/[id]/forks` —— 这个会话复制出去的后代。
 *
 * 血缘在 `AgentSessionState.forkedFromId`（additive 表）。这里**只查一层**：
 * 上游的 fork 是「从某条消息开新任务」，树深度通常为 1；递归展开需要一个
 * 递归 CTE，而收益只有「看孙代」，等有人真的需要再加。
 *
 * 表未迁移时返回空数组而不是 500：调用方拿到的是「还没有 fork」，这与真实
 * 状态在功能上等价（读不到血缘不等于会话不存在）。
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const store = prismaSessionStateStore();
  const states = await store.list(await forkCandidateIds(owned.userId));
  const forkedIds = [...states.entries()].filter(([, state]) => state.forkedFromId === id).map(([conversationId]) => conversationId);

  if (forkedIds.length === 0) return NextResponse.json({ sessionId: id, forks: [] });

  const rows = await prisma.conversation.findMany({
    where: { id: { in: forkedIds }, userId: owned.userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, title: true, createdAt: true },
  });
  const statesById = await store.list(rows.map((row) => row.id));

  return NextResponse.json({
    sessionId: id,
    forks: rows.map((row) => ({
      id: row.id,
      title: row.title?.trim() || "未命名任务",
      createdAt: row.createdAt.toISOString(),
      status: deriveSessionStatus({
        archived: Boolean(statesById.get(row.id)?.archivedAt),
        runStatuses: [],
      }),
      forkedFromId: statesById.get(row.id)?.forkedFromId ?? null,
    })),
  });
}

/**
 * 血缘表里出现过的会话 id（只要状态行的 id，不需要内容）。
 *
 * 附加表很小（只存有状态的会话），整表列 id 比「先猜候选再查」更简单；
 * 真要放大到十万级，这里应该改成 `WHERE forkedFromId = ?` 的直查。
 */
async function forkCandidateIds(userId: string): Promise<string[]> {
  const rows = await prisma.conversation.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true },
  });
  return rows.map((row) => row.id);
}
