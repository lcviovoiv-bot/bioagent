import { NextResponse } from "next/server";
import { requireOpsCliSuper } from "@/lib/auth";
import { errorStatus, proposeChange, publicChange } from "@/lib/ops/ai-ops";

export async function POST(req: Request) {
  const gate = await requireOpsCliSuper(req);
  if (gate instanceof NextResponse) return gate;

  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    payload?: Record<string, unknown>;
    reason?: string;
    sensitive?: boolean;
  };

  try {
    const row = await proposeChange({
      proposedById: gate.admin.id,
      action: body.action || "",
      payload: body.payload && typeof body.payload === "object" ? body.payload : {},
      reason: body.reason,
      sensitive: Boolean(body.sensitive),
    });
    return NextResponse.json({ change: publicChange(row) }, { status: 201 });
  } catch (e) {
    const code = e instanceof Error ? e.message : "propose_failed";
    return NextResponse.json({ error: code }, { status: errorStatus(code) });
  }
}
