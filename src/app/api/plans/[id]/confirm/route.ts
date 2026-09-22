import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { unauthorized } from "@/lib/auth";
import { confirmAndSubmit } from "@/lib/hpc/jobs";
import { InsufficientBalanceError } from "@/lib/billing/wallet";
import { ControlFreezeError } from "@/lib/billing/plan-confirm-freeze";
import { MissingInputError, RunningJobCapError } from "@/lib/hpc/limits";
import { HisAccountNotProvisionedError, HisGatewayNotConnectedError } from "@/lib/hpc/his";
import { WorkflowGateError } from "@/lib/workflow/stages";
import { requirePlanUser } from "@/lib/control/session-user";
import { safeJobId } from "@/lib/control/handlers";

const LOCK_REQUIRED = "请先在对话中锁定计划。锁定不会提交天河；批准后才会预冻结并进入逐步编排。";

// Flag-on 批准 must not call Go ConfirmPlan. That path only freezes and inserts
// adapter=confirm with an empty external id, which never reaches Tianhe adapters.

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!safeJobId(id)) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  const userId = await requirePlanUser(req);
  if (userId instanceof NextResponse) return userId;
  if (!userId) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { useDemoData?: boolean; conversationId?: string };
  const existing = await prisma.analysisPlan.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "计划不存在" }, { status: 404 });
  // Chat lock is the only way onto the task card. Draft confirm used to submit immediately.
  if (existing.status === "draft") {
    return NextResponse.json({ error: LOCK_REQUIRED }, { status: 409 });
  }
  try {
    const job = await confirmAndSubmit(id, userId, {
      useDemoData: body.useDemoData === true,
      conversationId: body.conversationId,
      billingRequest: req,
    });
    return NextResponse.json({ job, computeTarget: job.adapter });
  } catch (e) {
    if (e instanceof ControlFreezeError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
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
