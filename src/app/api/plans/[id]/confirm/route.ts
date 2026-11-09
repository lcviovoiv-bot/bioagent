import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { unauthorized } from "@/lib/auth";
import { confirmAndSubmit } from "@/lib/hpc/jobs";
import { InsufficientBalanceError } from "@/lib/billing/wallet";
import { ControlFreezeError } from "@/lib/billing/plan-confirm-freeze";
import { InputBindingError, MissingInputError, RunningJobCapError } from "@/lib/hpc/limits";
import { healAnalysisPlan } from "@/lib/plan/input-binding";
import { HisAccountNotProvisionedError, HisGatewayNotConnectedError, SchedulerBusyError } from "@/lib/hpc/his";
import { WorkflowGateError } from "@/lib/workflow/stages";
import { requirePlanUser } from "@/lib/control/session-user";
import { safeJobId } from "@/lib/control/handlers";
import { isConversationPlan } from "@/lib/agent/runtime/a1-proposal";
import { assertHpcWalletPrecheck, PaymentRequiredError } from "@/lib/agent/runtime/biomni-cost-guard";
import { capabilityAllowed, capabilityDeniedBody } from "@/lib/runtime/capability-gate";
import { maintenanceActive, maintenanceDeniedBody } from "@/lib/runtime/maintenance-gate";

const LOCK_REQUIRED = "请先在对话中锁定计划。锁定不会提交天河；批准后才会预冻结并进入逐步编排。";

/**
 * Pipelines whose bundled demo inputs cannot complete. Empty now that the FASTQ
 * SKU ships 20k simulated pairs drawn from the reference its STAR index is built
 * from; keep the guard so a regression (e.g. demo files deleted) fails fast
 * instead of freezing credits and failing on the node.
 */
const DEMO_UNSUITABLE_PIPELINES = new Set<string>();
const DEMO_UNSUITABLE_MESSAGE = "本流程演示数据不适用，请上传真实数据后再批准。";

// Flag-on 批准 must not call Go ConfirmPlan. That path only freezes and inserts
// adapter=confirm with an empty external id, which never reaches Tianhe adapters.

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (maintenanceActive()) {
    return NextResponse.json(maintenanceDeniedBody(), { status: 503 });
  }
  const { id } = await ctx.params;
  if (!safeJobId(id)) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  const userId = await requirePlanUser(req);
  if (userId instanceof NextResponse) return userId;
  if (!userId) return unauthorized();
  if (!capabilityAllowed("hpcPipelines")) {
    return NextResponse.json(capabilityDeniedBody("hpcPipelines"), { status: 503 });
  }
  let parsed: unknown;
  try { parsed = await req.json(); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return NextResponse.json({ error: "invalid_json_object" }, { status: 400 });
  const body = parsed as {
    useDemoData?: boolean;
    conversationId?: string;
    inputFileIds?: unknown;
    acknowledgedWarnings?: unknown;
  };
  const existing = await prisma.analysisPlan.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "计划不存在" }, { status: 404 });
  const reboundIds = Array.isArray(body.inputFileIds)
    ? body.inputFileIds.map(String).filter(Boolean).slice(0, 12)
    : undefined;
  // Chat lock is the only way onto the task card. Draft confirm used to submit immediately.
  if (existing.status === "draft") {
    return NextResponse.json({ error: LOCK_REQUIRED }, { status: 409 });
  }
  /**
   * Fail fast on demo data for the FASTQ pipeline. The bundled demo reads are
   * four synthetic records — fastp/FastQC/STAR all pass, then featureCounts
   * dies with "No paired-end reads were detected" after the credits are already
   * frozen and the user has waited on the queue. Refuse before freezing.
   */
  if (body.useDemoData === true && DEMO_UNSUITABLE_PIPELINES.has(existing.pipelineId)) {
    return NextResponse.json({ error: DEMO_UNSUITABLE_MESSAGE }, { status: 400 });
  }
  let params: Record<string, unknown>;
  try { params = JSON.parse(existing.paramsJson || "{}"); } catch { return NextResponse.json({ error: "plan_params_invalid" }, { status: 409 }); }
  if (params.execution !== "a1" && params.execution !== "reviewed-upstream-tool" && await isConversationPlan(existing, params)) {
    return NextResponse.json({ error: "旧对话计划须重新锁定为官方 A1 计划后批准。", code: "a1_plan_requires_relock" }, { status: 409 });
  }
  if (params.execution === "a1") {
    const { confirmA1ChatPlan } = await import("@/lib/agent/runtime/chat-confirm");
    return confirmA1ChatPlan(req, existing, body);
  }
  const healed = await healAnalysisPlan(existing);
  // WP2-2: HPC submit keeps its frozen authority, but under the biomni gate a
  // balance pre-check fails fast (402, `payment_required`) before the scheduler
  // or the freeze is touched. The Go/Prisma freeze below stays authoritative.
  try {
    await assertHpcWalletPrecheck({ userId, estimateFen: existing.estimateFen, request: req });
  } catch (e) {
    if (e instanceof PaymentRequiredError) {
      return NextResponse.json(
        { error: e.message, code: e.code, needFen: e.needFen, availableFen: e.availableFen },
        { status: 402 },
      );
    }
    throw e;
  }
  try {
    const job = await confirmAndSubmit(id, userId, {
      useDemoData: body.useDemoData === true,
      conversationId: body.conversationId,
      billingRequest: req,
      inputFileIds: reboundIds,
    });
    const inputBindingNotice = reboundIds?.length
      ? "已改用所选的项目文件。"
      : body.useDemoData === true && healed.changed
        ? [healed.notice, "本次批准使用内置演示数据，不读取已绑定的项目文件。"].filter(Boolean).join("")
        : healed.notice;
    return NextResponse.json({
      job,
      computeTarget: job.adapter,
      ...(inputBindingNotice ? { inputBindingNotice } : {}),
    });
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
    if (e instanceof InputBindingError) {
      return NextResponse.json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, { status: 400 });
    }
    if (e instanceof WorkflowGateError) {
      return NextResponse.json({ error: e.message, required: e.required, current: e.current }, { status: 403 });
    }
    if (e instanceof SchedulerBusyError) {
      return NextResponse.json(
        { error: e.message, code: "scheduler_busy", retryAfterSec: e.retryAfterSec },
        { status: 429, headers: { "Retry-After": String(e.retryAfterSec) } },
      );
    }
    if (e instanceof HisAccountNotProvisionedError || e instanceof HisGatewayNotConnectedError) {
      return NextResponse.json({ error: e.message }, { status: 503 });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "submit failed" }, { status: 400 });
  }
}
