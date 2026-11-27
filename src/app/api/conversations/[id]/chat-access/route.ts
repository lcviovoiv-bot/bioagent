import { NextResponse } from "next/server";

import { ConversationHandoffError, handoffConversation } from "@/lib/conversations/handoff";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * 上游 `PATCH /v2/agent/{sessionId}/chat-access {target_user_id}`。
 *
 * 语义是「任务归属转移」而不是加一条读取授权，完整决策与代价见
 * `docs/biomni-parity/HANDOFF-SEMANTICS-20261127.md` 与
 * `src/lib/conversations/handoff.ts`。
 */
export async function PATCH(req: Request, ctx: Context) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    assertSameOrigin(req);
    const { id } = await ctx.params;
    const body = await readJsonObject(req);
    const targetUserId = body.target_user_id ?? body.targetUserId;
    if (typeof targetUserId !== "string") {
      return NextResponse.json({ error: "target_user_required" }, { status: 400 });
    }

    const result = await handoffConversation({
      actorUserId: userId,
      conversationId: id,
      targetUserId,
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ConversationHandoffError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("conversation_handoff_failed", {
      type: error instanceof Error ? error.name : typeof error,
    });
    return NextResponse.json({ error: "handoff_failed" }, { status: 500 });
  }
}
