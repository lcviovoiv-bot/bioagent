import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { confirmAndSubmit } from "@/lib/hpc/jobs";
import { InsufficientBalanceError } from "@/lib/billing/wallet";
import { MissingInputError, RunningJobCapError } from "@/lib/hpc/limits";
import { HisAccountNotProvisionedError, HisGatewayNotConnectedError } from "@/lib/hpc/his";
import { WorkflowGateError } from "@/lib/workflow/stages";
import { prisma } from "@/lib/db";
import { pipelinePriceFen } from "@/lib/pipelines/catalog";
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
        pipelinePriceFen: pipelinePriceFen(plan.pipelineId, plan.sampleCount, plan.timeSec),
        cpus: plan.cpus,
        memMb: plan.memMb,
        timeSec: plan.timeSec,
      }),
    );
  } catch {
    return JSON.stringify(withConfirmDefaults(body));
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (controlProxyEnabled()) {
    const body = await bodyForConfirmProxy(req, id);
    return proxyPlanConfirm(req, id, body);
  }
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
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
