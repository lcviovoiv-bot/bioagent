import { NextResponse } from "next/server";
import { requireOwnedConversation } from "../../sessions/_lib/guard";
import { cancelConversationRuns } from "../../sessions/_lib/cancel";

/**
 * `POST /api/agent/[id]/force-cancel` —— 强制取消。
 *
 * 未起跑的 run 直接判 `cancelled`；已在跑的仍只能协作取消（接口没有能力杀别人的
 * 进程），响应里分别回 `forced` 与 `requested`，不让调用方误以为全停了。
 *
 * 响应形状与 `cancel` 完全一致（同一个 `CancelOutcome`）：`heartbeat_alive` /
 * `queued_run_cancelled` / `cancel_cutoff_at` 也在这里回来——`force` 不改变语义，
 * 判据是心跳（REA-2 / Q2B）。
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const outcome = await cancelConversationRuns({ userId: owned.userId, conversationId: id, mode: "force" });
  return NextResponse.json(outcome, { status: 202 });
}
