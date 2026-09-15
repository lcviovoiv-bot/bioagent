import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { confirmAndSubmit } from "@/lib/hpc/jobs";
import { InsufficientBalanceError } from "@/lib/billing/wallet";
import { ComplianceBlockedError } from "@/lib/pipelines/catalog";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = (await resolveUserId(req))!;
  const { id } = await ctx.params;
  try {
    const job = await confirmAndSubmit(id, userId);
    return NextResponse.json({ job });
  } catch (e) {
    if (e instanceof InsufficientBalanceError) {
      return NextResponse.json({ error: e.message, needFen: e.needFen, availableFen: e.availableFen }, { status: 402 });
    }
    if (e instanceof ComplianceBlockedError) {
      return NextResponse.json({ error: e.message, code: "compliance_blocked" }, { status: 403 });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "submit failed" }, { status: 400 });
  }
}
