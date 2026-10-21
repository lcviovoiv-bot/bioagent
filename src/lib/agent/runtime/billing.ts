import { prisma } from "@/lib/db";
import { freezeForPlanConfirm, closeJobBill } from "@/lib/billing/plan-confirm-freeze";
import { reserveOrganizationUsage } from "@/lib/organizations/usage";
import { estimateFrozenFen, coreHourFen } from "@/lib/money";
import { pipelinePriceFen } from "@/lib/pipelines/catalog";
import { parseWorkflowMeta } from "@/lib/workflow/stages";

type ApprovedPlan = { id: string; pipelineId: string; projectId: string; cpus: number; memMb: number; timeSec: number; sampleCount: number; paramsJson: string };

export function runtimeCostCeiling(plan: Pick<ApprovedPlan, "pipelineId" | "sampleCount" | "timeSec" | "cpus">) {
  return estimateFrozenFen({ pipelinePriceFen: pipelinePriceFen(plan.pipelineId, plan.sampleCount, plan.timeSec), cpus: plan.cpus, timeSec: plan.timeSec, tokenEstimateFen: 15 });
}

/** A real Job/TaskBill bridge; no worker may run before the original ledger freezes. */
export async function fundApprovedRuntime(input: {
  runId: string; userId: string; plan: ApprovedPlan; request: Request;
}) {
  const jobId = `ar_${input.runId}`;
  const params = JSON.parse(input.plan.paramsJson) as Record<string, unknown>;
  if (params.organizationId !== undefined && (typeof params.organizationId !== "string" || !params.organizationId)) throw new Error("organization_id_invalid");
  const organizationId = typeof params.organizationId === "string" ? params.organizationId : undefined;
  const price = pipelinePriceFen(input.plan.pipelineId, input.plan.sampleCount, input.plan.timeSec);
  const budget = { pipelinePriceFen: price, cpus: input.plan.cpus, timeSec: input.plan.timeSec, tokenEstimateFen: 15 };
  const metadata = { agentRuntimeRunId: input.runId, organizationId, runtimeComputeMeter: "wall_time_estimate", falseCompletionGuard: "blocked" };
  await prisma.$transaction(async (tx) => {
    const run = await tx.agentRun.findUniqueOrThrow({ where: { id: input.runId } });
    if (run.userId !== input.userId || run.status !== "approving" || run.cancelRequestedAt) throw new Error("runtime_approval_cancelled");
    const approvedBudget = JSON.parse(run.budgetJson) as { maxCostFen?: unknown };
    if (!Number.isSafeInteger(approvedBudget.maxCostFen) || Number(approvedBudget.maxCostFen) < estimateFrozenFen(budget)) throw new Error("runtime_cost_ceiling_changed");
    await tx.job.create({ data: {
      id: jobId, userId: input.userId, projectId: input.plan.projectId, planId: input.plan.id,
      pipelineId: input.plan.pipelineId, adapter: "agent-runtime", externalId: `agent-runtime:${input.runId}`,
      status: "queued", workflowStage: "confirm", workflowMetaJson: JSON.stringify(metadata),
      cpus: input.plan.cpus, memMb: input.plan.memMb, timeSec: input.plan.timeSec,
    } });
    await tx.agentRun.update({ where: { id: run.id }, data: { billingJobId: jobId } });
  });
  if (organizationId) await reserveOrganizationUsage({ organizationId, userId: input.userId, jobId, estimateFen: estimateFrozenFen(budget), cpus: budget.cpus, memMb: input.plan.memMb });
  const frozen = await freezeForPlanConfirm({ userId: input.userId, jobId, ...budget }, { request: input.request });
  await prisma.job.update({ where: { id: jobId }, data: { workflowMetaJson: JSON.stringify({ ...metadata, billingAuthority: frozen.authority, controlBillId: frozen.controlBillId, controlBilled: frozen.authority === "control" }), workflowStage: "execute" } });
  return jobId;
}

export async function assertRuntimeFunded(runId: string) {
  const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
  const job = run.billingJobId ? await prisma.job.findFirst({ where: { id: run.billingJobId, userId: run.userId, projectId: run.projectId, adapter: "agent-runtime" }, include: { bill: true } }) : null;
  if (!job || !job.bill || job.bill.status !== "running" || parseWorkflowMeta(job.workflowMetaJson).agentRuntimeRunId !== runId) throw new Error("runtime_financial_binding_required");
  return job;
}

/** Retries close the same financial authority; never creates a second wallet. */
export async function closeRuntimeBilling(runId: string, status: "completed" | "failed" | "cancelled", request?: Request) {
  const run = await prisma.agentRun.findUnique({ where: { id: runId } });
  if (!run?.billingJobId) return;
  const job = await prisma.job.findUnique({ where: { id: run.billingJobId }, include: { bill: true, plan: true } });
  if (!job) throw new Error("runtime_billing_job_missing");
  const elapsedSec = run.startedAt ? Math.max(0, Math.ceil(((run.endedAt ?? new Date()).getTime() - run.startedAt.getTime()) / 1000)) : 0;
  // This is the existing wall-time accounting policy, not measured CPU/token usage.
  // Adapter startup failures are fully refunded; accurate provider token metering remains separate.
  const actualFen = status === "completed" ? coreHourFen(job.cpus, elapsedSec) + pipelinePriceFen(job.pipelineId, job.plan?.sampleCount ?? 1, job.timeSec) : 0;
  if (job.bill) await closeJobBill({ billId: job.bill.id, jobId: job.id, workflowMetaJson: job.workflowMetaJson, actualFen, request, note: status === "completed" ? "科研执行结算（既有墙钟估算口径）" : "科研执行未完成，释放冻结" });
  if (!job.bill && parseWorkflowMeta(job.workflowMetaJson).organizationId) {
    const { closeOrganizationUsage } = await import("@/lib/organizations/usage");
    await closeOrganizationUsage(job.id, 0);
  }
  await prisma.job.update({ where: { id: job.id }, data: { status, startedAt: run.startedAt, endedAt: run.endedAt ?? new Date(), workflowStage: status === "completed" ? "completed" : "check", error: run.errorCode ?? "" } });
}
