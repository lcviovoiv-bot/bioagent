import { readFundingDecision, readFundingOrigin, recordFundingDecision } from "@/lib/agent/runtime/runtime-funding-origin";
import { resolveFundingContext } from "@/lib/agent/runtime/runtime-funding-context";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { freezeForPlanConfirm, closeJobBill } from "@/lib/billing/plan-confirm-freeze";
import { reserveOrganizationUsage } from "@/lib/organizations/usage";
import { estimateFrozenFen } from "@/lib/money";
import { pipelinePriceFen } from "@/lib/pipelines/catalog";
import { reconcileModelLedgerUsage } from "@/lib/agent/runtime/a1-model-close";
import { parseWorkflowMeta } from "@/lib/workflow/stages";
import { walletAuthorityLabel } from "@/lib/control/wallet-authority";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { assertBiomniRunFundingAllowed } from "@/lib/agent/runtime/biomni-cost-guard";
import { InsufficientBalanceError } from "@/lib/billing/wallet";
import { appendRunEvent } from "@/lib/agent/runtime/store";
import { closeGrantSql, prepareJobRuntimeClose } from "@/lib/agent/runtime/runtime-billing-close-guard";
import { assertNoRuntimeCloseIntent } from "@/lib/agent/runtime/runtime-billing-close-intent";
import { getActiveProSubscription, PRO_HPC_PRIORITY } from "@/lib/billing/pro-subscription";

/** HPC claim priority for a paying Pro subscriber. */
const PRO_PRIORITY = PRO_HPC_PRIORITY;

type ApprovedPlan = { id: string; pipelineId: string; projectId: string; cpus: number; memMb: number; timeSec: number; sampleCount: number; paramsJson: string };

function runtimeTokenEstimate(paramsJson?: string): number {
  if (paramsJson === undefined) return 15;
  const params = JSON.parse(paramsJson) as Record<string, unknown>;
  return params.execution === "a1" ? 0 : 15;
}

export function runtimeCostCeiling(plan: Pick<ApprovedPlan, "pipelineId" | "sampleCount" | "timeSec" | "cpus"> & Partial<Pick<ApprovedPlan, "paramsJson">>) {
  return estimateFrozenFen({ pipelinePriceFen: pipelinePriceFen(plan.pipelineId, plan.sampleCount, plan.timeSec), cpus: plan.cpus, timeSec: plan.timeSec, tokenEstimateFen: runtimeTokenEstimate(plan.paramsJson) });
}

/** A real Job/TaskBill bridge; no worker may run before the original ledger freezes. */
export async function fundApprovedRuntime(input: {
  runId: string; userId: string; plan: ApprovedPlan; request: Request; conversationId?: string | null;
}) {
  const jobId = `ar_${input.runId}`;
  const params = JSON.parse(input.plan.paramsJson) as Record<string, unknown>;
  if (params.organizationId !== undefined && (typeof params.organizationId !== "string" || !params.organizationId)) throw new Error("organization_id_invalid");
  const organizationId = typeof params.organizationId === "string" ? params.organizationId : undefined;
  const price = pipelinePriceFen(input.plan.pipelineId, input.plan.sampleCount, input.plan.timeSec);
  const budget = { pipelinePriceFen: price, cpus: input.plan.cpus, timeSec: input.plan.timeSec, tokenEstimateFen: runtimeTokenEstimate(input.plan.paramsJson) };
  const runtimeFundingInputHash = createHash("sha256").update(JSON.stringify({ pipelineId: input.plan.pipelineId, sampleCount: input.plan.sampleCount, memMb: input.plan.memMb, ...budget })).digest("hex");
  // Biomni gate: no wallet pre-freeze means nothing would stop a runaway turn
  // from spending silently. Enforce the per-turn / per-session ceilings and the
  // wallet floor BEFORE the first financial write, so a refused turn leaves no
  // Job, TaskBill or freeze behind. Frozen authority is unchanged.
  if (a1GateMode() === "biomni") {
    await assertBiomniRunFundingAllowed({
      userId: input.userId,
      conversationId: input.conversationId ?? null,
      estimateFen: estimateFrozenFen(budget),
      request: input.request,
    });
  }
  // Biomni has no pre-freeze: the run is funded as usage (daily quota only) and
  // settled from metered usage. The frozen gate keeps the existing wallet
  // authority, including the control adapter refusal.
  const billingAuthority = a1GateMode() === "biomni" ? "usage" as const : walletAuthorityLabel();
  // Pro subscribers' HPC jobs are claimed first by pull agents. Read once
  // before the transaction; a plan change mid-flight must not rewrite admission.
  const priority = (await getActiveProSubscription(input.userId)) ? PRO_PRIORITY : 0;
  const metadata = { runtimeFundingInputHash, agentRuntimeRunId: input.runId, organizationId, billingAuthority, runtimeComputeMeter: "wall_time_estimate", falseCompletionGuard: "blocked" };
  let alreadyFunded = false;
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("UPDATE AgentRun SET id=id WHERE id=?",input.runId);
    const run = await tx.agentRun.findUniqueOrThrow({ where: { id: input.runId } });
    if (run.userId !== input.userId || run.projectId !== input.plan.projectId || run.status !== "approving" || run.cancelRequestedAt) throw new Error("runtime_approval_cancelled");
    await assertNoRuntimeCloseIntent(closeGrantSql(tx),{runId:run.id,jobId});
    // Admission (Job + organization reservation) happens before the freeze, so a
    // missing control funding adapter must fail at the freeze step, not here:
    // `freezeForPlanConfirm` refuses it before any outbound call. Short-circuiting
    // earlier would leave the caller's funding_unknown path without the Job and
    // quota reservation it has to reconcile.
    const funding=await resolveFundingContext({runId:run.id,userId:run.userId,projectId:run.projectId}, closeGrantSql(tx).query);
    const storedOrigin=await readFundingOrigin(closeGrantSql(tx),run.id,funding.options);
    if(storedOrigin.epochId!==funding.epochId) throw new Error("runtime_funding_epoch_mismatch");
    const decision=await readFundingDecision(closeGrantSql(tx),run.id,funding.options);
    if(decision?.kind==="no_funds_close") throw new Error("runtime_funding_closed");
    const approvedBudget = JSON.parse(run.budgetJson) as { maxCostFen?: unknown };
    if (!Number.isSafeInteger(approvedBudget.maxCostFen) || Number(approvedBudget.maxCostFen) < estimateFrozenFen(budget)) throw new Error("runtime_cost_ceiling_changed");
    const existing = await tx.job.findUnique({ where: { id: jobId }, include: { bill: true } });
    if (existing) {
      const prior = parseWorkflowMeta(existing.workflowMetaJson) as ReturnType<typeof parseWorkflowMeta> & { runtimeFundingInputHash?: string };
      if (existing.userId !== input.userId || existing.projectId !== input.plan.projectId ||
        existing.planId !== input.plan.id || existing.pipelineId !== input.plan.pipelineId ||
        existing.adapter !== "agent-runtime" || existing.externalId !== `agent-runtime:${input.runId}` ||
        existing.cpus !== input.plan.cpus || existing.memMb !== input.plan.memMb || existing.timeSec !== input.plan.timeSec ||
        existing.status !== "queued" || prior.runtimeFundingInputHash !== runtimeFundingInputHash || prior.agentRuntimeRunId !== input.runId ||
        prior.organizationId !== organizationId || prior.billingAuthority !== metadata.billingAuthority ||
        (run.billingJobId !== null && run.billingJobId !== jobId)) {
        throw new Error("runtime_funding_retry_scope_mismatch");
      }
      if (existing.bill) {
        if (existing.bill.status !== "running" || existing.bill.billingAuthority !== metadata.billingAuthority) {
          throw new Error("runtime_funding_retry_scope_mismatch");
        }
        if (metadata.billingAuthority === "usage") {
          // Usage funding has no freeze decision or ledger; only the zero-frozen
          // usage mirror proves the retry already ran this path.
          if (existing.bill.frozenFen !== 0 || decision) throw new Error("runtime_funding_retry_scope_mismatch");
          alreadyFunded = true;
        } else {
          if (!decision || decision.kind!=="local_freeze" || decision.billId!==existing.bill.id || !decision.freezeLedgerId || decision.amountFen!==estimateFrozenFen(budget)) {
            throw new Error("runtime_funding_retry_scope_mismatch");
          }
          await recordFundingDecision(closeGrantSql(tx),run.id,{kind:"local_freeze",billId:existing.bill.id,freezeLedgerId:decision.freezeLedgerId,amountFen:estimateFrozenFen(budget),request:{pipelinePriceFen:budget.pipelinePriceFen,cpus:budget.cpus,timeSec:budget.timeSec,tokenEstimateFen:budget.tokenEstimateFen}},funding.options);
          alreadyFunded = true;
        }
      } else if(decision) throw new Error("runtime_funding_retry_scope_mismatch");
    } else if(decision) throw new Error("runtime_funding_retry_scope_mismatch");
    else await tx.job.create({ data: {
      id: jobId, userId: input.userId, projectId: input.plan.projectId, planId: input.plan.id,
      pipelineId: input.plan.pipelineId, adapter: "agent-runtime", externalId: `agent-runtime:${input.runId}`,
      status: "queued", workflowStage: "confirm", workflowMetaJson: JSON.stringify(metadata),
      cpus: input.plan.cpus, memMb: input.plan.memMb, timeSec: input.plan.timeSec, priority,
    } });
    await tx.agentRun.update({ where: { id: run.id }, data: { billingJobId: jobId } });
  });
  if (alreadyFunded) return jobId;
  if (organizationId) await reserveOrganizationUsage({ organizationId, userId: input.userId, jobId, estimateFen: estimateFrozenFen(budget), cpus: budget.cpus, memMb: input.plan.memMb });
  let frozen;
  try {
    frozen = await freezeForPlanConfirm({ userId: input.userId, jobId, ...budget }, { request: input.request });
  } catch (error) {
    if (error instanceof InsufficientBalanceError) {
      await prisma.job.update({ where: { id: jobId }, data: { workflowMetaJson: JSON.stringify({ ...metadata, controlFreezeRejected: true }) } });
    }
    throw error;
  }
  await prisma.job.update({ where: { id: jobId }, data: { workflowMetaJson: JSON.stringify({ ...metadata, billingAuthority: frozen.authority, controlBillId: frozen.controlBillId, controlBilled: frozen.authority === "control" }), workflowStage: "execute" } });
  return jobId;
}

export async function assertRuntimeFunded(runId: string) {
  return prisma.$transaction(async tx => {
    if(await tx.$executeRawUnsafe("UPDATE AgentRun SET id=id WHERE id=?",runId)!==1) throw new Error("runtime_financial_binding_required");
    const run=await tx.agentRun.findUniqueOrThrow({where:{id:runId}});
    const job=run.billingJobId ? await tx.job.findFirst({where:{id:run.billingJobId,userId:run.userId,projectId:run.projectId,adapter:"agent-runtime"},include:{bill:true}}) : null;
    if(!job || !job.bill || job.bill.status!=="running" || job.externalId!==`agent-runtime:${run.id}` || parseWorkflowMeta(job.workflowMetaJson).agentRuntimeRunId!==runId) throw new Error("runtime_financial_binding_required");
    const metadata=parseWorkflowMeta(job.workflowMetaJson);
    if(a1GateMode()==="biomni" && metadata.billingAuthority==="usage") {
      // Usage-funded runs have no freeze ledger or funding decision; the
      // zero-frozen usage mirror plus the job/run binding is the whole gate.
      if(job.bill.billingAuthority!=="usage" || job.bill.frozenFen!==0 || metadata.controlBilled===true || metadata.controlBillId) throw new Error("runtime_financial_binding_required");
      return job;
    }
    const context=await resolveFundingContext({runId:run.id,userId:run.userId,projectId:run.projectId}, closeGrantSql(tx).query);
    const storedOrigin=await readFundingOrigin(closeGrantSql(tx),run.id,context.options);
    if(storedOrigin.epochId!==context.epochId) throw new Error("runtime_funding_epoch_mismatch");
    const decision=await readFundingDecision(closeGrantSql(tx),run.id,context.options);
    if(!decision || decision.kind!=="local_freeze" || decision.billId!==job.bill.id || decision.amountFen!==job.bill.frozenFen) throw new Error("runtime_financial_binding_required");
    return job;
  });
}

/**
 * Actual usage is measured upstream and persisted on the run (`consumedJson`).
 * An absent or malformed meter is zero, never an invented estimate.
 */
function usageActualFenOf(consumedJson: string | null): number {
  try {
    const parsed = JSON.parse(consumedJson || "{}") as { actualFen?: unknown } | null;
    const value = parsed && typeof parsed === "object" ? parsed.actualFen : undefined;
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
}

/**
 * The per-turn meter accrues on the bill (`tokenFen`, `computeFen`), while a
 * run that settled through the watchdog may also mirror the amount into
 * `consumedJson.actualFen`. Close from whichever exists; a usage run that
 * accrued nothing still closes at zero, never on an invented estimate.
 */
function billMeterFen(bill: { tokenFen: number; computeFen: number } | null | undefined): number {
  if (!bill) return 0;
  const token = Number.isSafeInteger(bill.tokenFen) && bill.tokenFen > 0 ? bill.tokenFen : 0;
  const compute = Number.isSafeInteger(bill.computeFen) && bill.computeFen > 0 ? bill.computeFen : 0;
  return token + compute;
}

/** Retries close the same financial authority; never creates a second wallet. */
export async function closeRuntimeBilling(runId: string, status: "completed" | "failed" | "cancelled", request?: Request) {
  const run = await prisma.agentRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== status || run.billingSettledAt || !run.billingJobId) return;
  const job = await prisma.job.findUnique({ where: { id: run.billingJobId }, include: { bill: true, plan: true } });
  if (!job) throw new Error("runtime_billing_job_missing");
  // A control freeze may have succeeded before its local mirror was persisted.
  // Never mark it settled based only on the absence of that mirror.
  const meta = parseWorkflowMeta(job.workflowMetaJson);
  let freezeRejected = false;
  try { freezeRejected = JSON.parse(job.workflowMetaJson || "{}").controlFreezeRejected === true; } catch { freezeRejected = false; }
  if (!job.bill && meta.billingAuthority === "control" && !freezeRejected) throw new Error("runtime_control_funding_outcome_unknown");
  // Usage funding (Biomni gate) never froze money and never produced close
  // evidence. Delegate to the single usage-settlement implementation so the
  // worker's terminal path and this reconciler share one bill/event/quota path.
  if (meta.billingAuthority === "usage" || job.bill?.billingAuthority === "usage") {
    if (a1GateMode() !== "biomni") throw new Error("runtime_usage_billing_requires_biomni_gate");
    if (meta.billingAuthority !== "usage") throw new Error("runtime_usage_billing_mismatch");
    if (job.bill && (job.bill.billingAuthority !== "usage" || job.bill.frozenFen !== 0)) throw new Error("runtime_usage_billing_mismatch");
    const alreadyClosed = job.bill?.status === "settled" || job.bill?.status === "forfeit";
    const measuredFen = usageActualFenOf(run.consumedJson) || billMeterFen(job.bill);
    const { settleRuntimeUsage } = await import("./settle-usage");
    await settleRuntimeUsage({
      runId,
      jobId: job.id,
      actualFen: alreadyClosed && job.bill ? job.bill.actualFen : measuredFen,
      organizationId: meta.organizationId,
    });
    await prisma.job.update({ where: { id: job.id }, data: { status, startedAt: run.startedAt, endedAt: run.endedAt ?? new Date(), workflowStage: status === "completed" ? "completed" : "check", error: run.errorCode ?? "" } });
    await prisma.agentRun.updateMany({ where: { id: runId, status, billingSettledAt: null }, data: { billingSettledAt: new Date() } });
    return;
  }
  if (!job.bill) {
    // Nothing was frozen locally: `controlFreezeRejected` is only written after
    // the freeze was refused before any ledger write. Without that proof the
    // absent bill is not evidence, so keep the run and quota reservation open
    // for a later reconciliation instead of inventing a close.
    if (!freezeRejected) throw new Error("runtime_funding_outcome_unknown");
    if (meta.organizationId) {
      const { closeOrganizationUsage } = await import("@/lib/organizations/usage");
      await closeOrganizationUsage(job.id, 0, prisma, { allowUnfundedRuntimeClose: true });
    }
    await prisma.job.update({ where: { id: job.id }, data: { status, startedAt: run.startedAt, endedAt: run.endedAt ?? new Date(), workflowStage: status === "completed" ? "completed" : "check", error: run.errorCode ?? "" } });
    await prisma.agentRun.updateMany({ where: { id: runId, status, billingSettledAt: null }, data: { billingSettledAt: new Date() } });
    return;
  }
  // Runtime amounts come from the fixed, trusted close evidence, not a mutable
  // caller amount or a new wall-time estimate on each reconciliation attempt.
  const intent = await prisma.$transaction(tx => prepareJobRuntimeClose(closeGrantSql(tx),job.id));
  if (!intent) throw new Error("runtime_close_binding_required");
  const actualFen = intent.actualFen;
  await closeJobBill({ billId: job.bill.id, jobId: job.id, workflowMetaJson: job.workflowMetaJson, actualFen, mode:intent.mode, request, note:intent.reason });
  if (parseWorkflowMeta(job.workflowMetaJson).organizationId) {
    const { closeOrganizationUsage } = await import("@/lib/organizations/usage");
    await closeOrganizationUsage(job.id, actualFen);
  }
  await prisma.job.update({ where: { id: job.id }, data: { status, startedAt: run.startedAt, endedAt: run.endedAt ?? new Date(), workflowStage: status === "completed" ? "completed" : "check", error: run.errorCode ?? "" } });
  await prisma.agentRun.updateMany({ where: { id: runId, status, billingSettledAt: null }, data: { billingSettledAt: new Date() } });
}

/** Durable retry: terminal state is the outbox; failed closes remain pending. */
export async function reconcileRuntimeBilling(): Promise<number> {
  // Funding spans a remote ledger call. An abandoned approval must not be
  // executed or refunded until its uncertain external freeze is reconciled.
  await prisma.agentRun.updateMany({
    where: { status: { in: ["approving", "cancelling"] }, startedAt: null, updatedAt: { lt: new Date(Date.now() - 300_000) } },
    data: { status: "funding_unknown", errorCode: "funding_outcome_unknown" },
  });
  const fundingPending = await prisma.agentRun.findMany({
    where: { status: "funding_unknown", billingJobId: { not: null }, startedAt: null, workerLeaseToken: null },
    orderBy: { updatedAt: "asc" }, take: 20,
  });
  for (const run of fundingPending) {
    const job = await prisma.job.findFirst({ where: { id: run.billingJobId!, userId: run.userId, projectId: run.projectId, adapter: "agent-runtime" }, include: { bill: true } });
    const rejected = job && JSON.parse(job.workflowMetaJson || "{}").controlFreezeRejected === true;
    if (job?.bill || rejected) {
      // This run never reached the execution queue. A persisted bill proves
      // which authority froze it; terminate the interrupted approval and let
      // the ordinary terminal outbox close that same bill idempotently.
      const changed = await prisma.agentRun.updateMany({
        where: { id: run.id, status: "funding_unknown", startedAt: null, workerLeaseToken: null },
        data: { status: "failed", endedAt: new Date(), errorCode: "funding_interrupted" },
      });
      if (changed.count) await appendRunEvent(run.id, "failed", { errorCode: "funding_interrupted" });
    } else {
      // No mirror cannot prove that a remote freeze failed. Keep it isolated,
      // but rotate the scan so ambiguous rows cannot starve recoverable ones.
      await prisma.agentRun.updateMany({ where: { id: run.id, status: "funding_unknown" }, data: { updatedAt: new Date() } });
    }
  }
  const pending = await prisma.agentRun.findMany({
    where: { status: { in: ["completed", "failed", "cancelled"] }, billingJobId: { not: null }, billingSettledAt: null },
    orderBy: { updatedAt: "asc" }, take: 20,
  });
  let closed = 0;
  for (const run of pending) {
    try {
      await closeRuntimeBilling(run.id, run.status as "completed" | "failed" | "cancelled");
      closed += 1;
    } catch {
      // A later worker tick retries. Do not report or overwrite execution state.
      // Rotate failures so an unavailable authority cannot starve other bills.
      await prisma.agentRun.updateMany({ where: { id: run.id, billingSettledAt: null }, data: { updatedAt: new Date() } });
    }
  }
  // Ledger usage is compared afterwards, and only recorded: the fen bill above
  // stays the authority for money until an operator reconciles the difference.
  try { await reconcileModelLedgerUsage(); } catch { /* observation only */ }
  return closed;
}
