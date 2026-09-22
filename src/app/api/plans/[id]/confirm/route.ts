import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { confirmAndSubmit } from "@/lib/hpc/jobs";
import { InsufficientBalanceError } from "@/lib/billing/wallet";
import { ControlFreezeError } from "@/lib/billing/plan-confirm-freeze";
import { MissingInputError, RunningJobCapError } from "@/lib/hpc/limits";
import { HisAccountNotProvisionedError, HisGatewayNotConnectedError } from "@/lib/hpc/his";
import { WorkflowGateError } from "@/lib/workflow/stages";
import { prisma } from "@/lib/db";
import { withConfirmDefaults } from "@/lib/control/adapt";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyPlanConfirm } from "@/lib/control/handlers";

async function bodyForConfirmProxy(req: Request, planId: string): Promise<string> {
  const raw = await req.text();
  if (!raw) return JSON.stringify(withConfirmDefaults({}));
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return raw;
  const body = parsed as Record<string, unknown>;
  const hasPipeline = typeof body.pipelineId === "string" && body.pipelineId.trim() !== "";
  if (hasPipeline) return JSON.stringify(withConfirmDefaults(body));
  try {
    const plan = await prisma.analysisPlan.findUnique({ where: { id: planId } });
    if (!plan) return JSON.stringify(withConfirmDefaults(body));
    return JSON.stringify(
      withConfirmDefaults(body, {
        pipelineId: plan.pipelineId,
        sampleCount: plan.sampleCount,
        cpus: plan.cpus,
        memMb: plan.memMb,
        timeSec: plan.timeSec,
      }),
    );
  } catch {
    return JSON.stringify(withConfirmDefaults(body));
  }
}

const LOCK_REQUIRED = "请先在对话中锁定计划。锁定不会提交天河；批准后才会预冻结并进入逐步编排。";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (controlProxyEnabled()) {
    const body = await bodyForConfirmProxy(req, id);
    return proxyPlanConfirm(req, id, body);
  }
  const userId = await requireUserId(req);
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
