import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { confirmAndSubmit } from "@/lib/hpc/jobs";
import { InsufficientBalanceError } from "@/lib/billing/wallet";
import { MissingInputError, RunningJobCapError } from "@/lib/hpc/limits";
import { HisAccountNotProvisionedError, HisGatewayNotConnectedError } from "@/lib/hpc/his";
import { WorkflowGateError } from "@/lib/workflow/stages";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyPlanConfirm } from "@/lib/control/handlers";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (controlProxyEnabled()) return proxyPlanConfirm(req, (await ctx.params).id);
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { useDemoData?: boolean; conversationId?: string };
  try {
    const job = await confirmAndSubmit(id, userId, {
      useDemoData: body.useDemoData === true,
      conversationId: body.conversationId,
    });
    return NextResponse.json({ job });
  } catch (e) {
    if (e instanceof InsufficientBalanceError) {
      return NextResponse.json({ error: e.message, needFen: e.needFen, availableFen: e.availableFen }, { status: 402 });
    }
    if (e instanceof RunningJobCapError) {
      return NextResponse.json({ error: e.message, limit: e.limit }, { status: 429 });
    }
    if (e instanceof MissingInputError) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    if (e instanceof WorkflowGateError) {
      return NextResponse.json({ error: e.message, required: e.required, current: e.current }, { status: 403 });
    }
    if (e instanceof HisAccountNotProvisionedError || e instanceof HisGatewayNotConnectedError) {
      return NextResponse.json({ error: e.message }, { status: 503 });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "submit failed" }, { status: 400 });
  }
}
