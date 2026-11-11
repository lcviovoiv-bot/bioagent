import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { runScienceReview } from "@/lib/science-review/task-review";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Product scientific review of one message.
 *
 * The review engine lives in `src/lib/science-review/task-review.ts` so the
 * public API (`POST /api/v1/experimental/tasks/{id}/review`) reuses it instead
 * of duplicating the prompt/parse/storage logic. Request and response shapes are
 * unchanged.
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const body = (await req.json().catch(() => ({}))) as { conversationId?: unknown; messageId?: unknown };
  if (typeof body.conversationId !== "string" || typeof body.messageId !== "string") {
    return NextResponse.json({ error: "invalid_review_request" }, { status: 400 });
  }
  const result = await runScienceReview({
    userId,
    conversationId: body.conversationId,
    messageId: body.messageId,
  });
  if (!result.ok) return NextResponse.json({ error: result.code }, { status: result.status });
  return NextResponse.json({ review: result.review });
}
