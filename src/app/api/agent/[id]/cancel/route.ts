import { NextResponse } from "next/server";
import { requireOwnedConversation } from "../../sessions/_lib/guard";
import { cancelConversationRuns } from "../../sessions/_lib/cancel";

/**
 * `POST /api/agent/[id]/cancel` —— 协作式取消（默认）。
 *
 * 只置取消标记，worker 收尾；详见 `sessions/_lib/cancel.ts` 的两档说明。
 * 202：请求已受理但不是「已经停了」，用 202 而不是 200 才诚实。
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const outcome = await cancelConversationRuns({ userId: owned.userId, conversationId: id, mode: "cooperative" });
  return NextResponse.json(outcome, { status: 202 });
}
