import { NextResponse } from "next/server";
import { requireOwnedConversation } from "../../sessions/_lib/guard";
import { getSessionSummary } from "../../sessions/_lib/session-store";
import { prismaSessionStateStore } from "../../sessions/_lib/session-state";

/**
 * `POST /api/agent/[id]/archive` —— 归档 / 取消归档。
 *
 * 上游把它做成 write-only（INV 索引里 405），并且**没有**独立的状态列：归档只是
 * 「从默认列表里拿掉」。我方沿用同一语义，落在 `AgentSessionState.archivedAt`
 * （additive 表），`?undo=1` 或 `{archived:false}` 逆向恢复。
 *
 * 归档不取消运行中的 run：归档是视图动作，杀掉正在跑的分析是另一件事
 * （cancel 端点）。把它俩合并会让「整理列表」变成「误杀任务」。
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const url = new URL(req.url);
  const undo = url.searchParams.get("undo") === "1" || body.archived === false;

  const store = prismaSessionStateStore();
  const state = await store.patch(id, { archived: !undo });
  const session = await getSessionSummary(owned.userId, id, store);
  return NextResponse.json({ archived: Boolean(state.archivedAt), archivedAt: state.archivedAt, session });
}
