import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { decideChange, errorStatus, publicChange } from "@/lib/ops/ai-ops";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as {
    decision?: string;
    note?: string;
  };
  const decision = body.decision === "reject" ? "reject" : body.decision === "approve" ? "approve" : null;
  if (!decision) {
    return NextResponse.json({ error: "decision_required" }, { status: 400 });
  }

  try {
    const { change, approvalToken } = await decideChange({
      changeRequestId: id,
      reviewerId: gate.admin.id,
      decision,
      note: body.note,
    });
    return NextResponse.json({
      change: publicChange(change),
      // Returned once; never stored in plaintext. Do not log to user workbench.
      approvalToken: approvalToken || undefined,
    });
  } catch (e) {
    const code = e instanceof Error ? e.message : "decide_failed";
    return NextResponse.json({ error: code }, { status: errorStatus(code) });
  }
}
