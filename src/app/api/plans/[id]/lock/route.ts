import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { lockChatPlan, PlanLockError } from "@/lib/plan/lock";

/** Pin a chat draft for task-card review. Never freezes or submits. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  try {
    const plan = await lockChatPlan(id, userId);
    return NextResponse.json({ plan, submitted: false });
  } catch (e) {
    if (e instanceof PlanLockError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "lock failed" }, { status: 400 });
  }
}
