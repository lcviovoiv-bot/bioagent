import { NextResponse } from "next/server";
import { runScienceReview } from "@/lib/science-review/task-review";
import { requireOwnedConversation } from "../../sessions/_lib/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `POST /api/agent/[id]/review` (write-only; GET -> 405).
 *
 * Triggers scientific review for an owned agent session by delegating directly
 * to `runScienceReview` (shared with `/api/science-review` and public API v1).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const body = (await req.json().catch(() => ({}))) as {
    messageId?: unknown;
    message_id?: unknown;
  };
  const rawMessageId = body.messageId ?? body.message_id;
  if (rawMessageId !== undefined && typeof rawMessageId !== "string") {
    return NextResponse.json({ error: "invalid_review_request" }, { status: 400, headers: NO_STORE });
  }

  const result = await runScienceReview({
    userId: owned.userId,
    conversationId: id,
    messageId: rawMessageId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.code }, { status: result.status, headers: NO_STORE });
  }
  return NextResponse.json(
    { session_id: id, message_id: result.messageId, review: result.review },
    { headers: NO_STORE },
  );
}
