import { NextResponse } from "next/server";
import { requireOpsCliSuper } from "@/lib/auth";
import { InsufficientBalanceError } from "@/lib/billing/wallet";
import { ControlCallError } from "@/lib/control/billing";
import { applyChange, errorStatus, publicChange } from "@/lib/ops/ai-ops";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireOpsCliSuper(req);
  if (gate instanceof NextResponse) return gate;

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { approvalToken?: string };
  const approvalToken = (body.approvalToken || "").trim();
  if (!approvalToken) {
    return NextResponse.json({ error: "approval_token_required" }, { status: 400 });
  }

  try {
    const { change, result } = await applyChange({
      changeRequestId: id,
      approvalToken,
      actorId: gate.admin.id,
    });
    return NextResponse.json({
      change: publicChange(change, { includeResult: true }),
      result,
    });
  } catch (e) {
    if (e instanceof InsufficientBalanceError) {
      return NextResponse.json(
        { error: e.message, needFen: e.needFen, availableFen: e.availableFen },
        { status: 402 },
      );
    }
    if (e instanceof ControlCallError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    const code = e instanceof Error ? e.message : "apply_failed";
    return NextResponse.json({ error: code }, { status: errorStatus(code) });
  }
}
