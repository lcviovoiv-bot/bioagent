/**
 * Approve one sealed revision and dispatch it — the only transaction that turns
 * a created run into a queued one.
 *
 * This used to be `POST /api/agent-runs/:id/plans/:revision/approve`: a second
 * HTTP round trip the caller made after submitting. biomni has no such step —
 * an input set is priced, funded and run — so that endpoint is gone. The
 * transaction is not, because it is where the money, the policy snapshot and
 * the broker receipt are bound under one fence. Callers reach it exactly once,
 * immediately after `submitRunSpec` sealed revision 1, with the request that
 * created the run: the freeze still happens under the session that asked for
 * the work, and never on a later, unattended click.
 *
 * The route signature (`req`, `ctx.params`) is kept on purpose. The guards
 * inside read the caller from the session, and re-checking the sealed hash and
 * budget against the persisted revision is what proves the dispatched work is
 * the work that was priced.
 */
import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import type { RunBudget } from "./submit-run";
import { appendRunEvent } from "@/lib/agent/runtime/store";
import { hashRunSpec, type RunSpec } from "@/lib/agent/runtime/run-spec";
import { fundApprovedRuntime, closeRuntimeBilling } from "@/lib/agent/runtime/billing";
import { CostLimitError, PaymentRequiredError } from "@/lib/agent/runtime/biomni-cost-guard";
import { OrganizationPolicyError } from "@/lib/organizations/usage";
import { organizationPolicyResponse } from "@/lib/organizations/policy-response";
import { preflightReferenceBindings } from "@/lib/references/registry";
import { approveReferenceMountsOrThrow, buildApprovedReferenceMounts } from "@/lib/agent/runtime/reference-mounts";
import { parseWorkflowMeta } from "@/lib/workflow/stages";
import { randomUUID } from "node:crypto";
import { reviewRuntimePlan, verifyRuntimeSubmission } from "@/lib/agent/runtime/preflight";
import { readReviewedSequence } from "@/lib/agent/runtime/reviewed-input";
import { a1WorkerConfigurationError } from "@/lib/agent/runtime/a1-proposal";
import { captureApprovedInputEvidence } from "@/lib/agent/runtime/approved-input-evidence";
import { freezeA1ModelPolicy, verifyA1ModelPolicy } from "@/lib/agent/runtime/a1-model-policy";

import { toolCallBudgetCeiling } from "@/lib/agent/loop-budget";
import { assertNoRuntimeCloseIntent } from "@/lib/agent/runtime/runtime-billing-close-intent";
import { closeGrantSql } from "@/lib/agent/runtime/runtime-billing-close-guard";
import type { Prisma } from "@prisma/client";

import { freezeExecutionPolicySnapshot } from "@/lib/agent/runtime/a1-execution-policy-snapshot";
import { loadFrozenModelRouting, type FrozenModelRouting, type PlatformConfigReader } from "@/lib/agent/runtime/a1-model-registration";
import { issueRegistrationReceiptForApproval, type IssuanceTx } from "@/lib/agent/runtime/a1-registration-receipt-issuer";

type Budget = { cpuSeconds: number; memoryMb: number; maxToolCalls: number; maxCostFen: number };

/** Statuses that mean the dispatch transaction already ran for this run. */

/** Caller owns transaction; acquire the SQLite writer lock before binding/fence reads. */
async function assertApprovalUnfenced(tx: Prisma.TransactionClient, id: string, userId: string, requireFunded: boolean): Promise<void> {
  const locked=await tx.$executeRawUnsafe('UPDATE AgentRun SET id=id WHERE id=? AND userId=?',id,userId);
  if(locked!==1) throw new Error("runtime_approval_binding_invalid");
  const run=await tx.agentRun.findFirst({where:{id,userId},select:{id:true,userId:true,projectId:true,billingJobId:true}});
  if(!run) throw new Error("runtime_approval_binding_invalid");
  if(!run.billingJobId) {
    if(requireFunded) throw new Error("runtime_approval_binding_invalid");
    await assertNoRuntimeCloseIntent(closeGrantSql(tx),{runId:run.id});
    return;
  }
  const job=await tx.job.findUnique({where:{id:run.billingJobId},include:{bill:true}});
  if(!job || !job.bill || job.userId!==run.userId || job.projectId!==run.projectId || job.adapter!=="agent-runtime" || job.externalId!==`agent-runtime:${run.id}` || job.bill.userId!==run.userId || job.bill.status!=="running") throw new Error("runtime_approval_binding_invalid");
  await assertNoRuntimeCloseIntent(closeGrantSql(tx),{runId:run.id,jobId:job.id,billId:job.bill.id});
}
function fenceError(error:unknown): boolean {
  return error instanceof Error && /^(runtime_close_fenced|close_schema_not_ready|runtime_approval_binding_invalid)$/.test(error.message);
}

export async function approveAndDispatchRun(
  req: Request,
  ctx: { params: Promise<{ id: string; revision: string }> },
): Promise<NextResponse> {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const { id, revision: revisionText } = await ctx.params;
  const revisionNumber = Number(revisionText);
  if (!Number.isSafeInteger(revisionNumber) || revisionNumber < 1) return NextResponse.json({ error: "invalid_revision" }, { status: 400 });
  let body: { inputHash?: unknown; budget?: unknown; acknowledgedWarnings?: unknown };
  try { body = await req.json() as typeof body; } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  // `null` and `[]` parse as valid JSON but carry no fields; without this guard
  // reading `body.inputHash` below throws and turns a bad request into a 500.
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "invalid_json_object" }, { status: 400 });
  const run = await prisma.agentRun.findFirst({ where: { id, userId } });
  if (!run) return NextResponse.json({ error: "run_not_found" }, { status: 404 });
  const planRevision = await prisma.agentPlanRevision.findFirst({ where: { runId: id, revision: revisionNumber } });
  if (!planRevision) return NextResponse.json({ error: "revision_not_found" }, { status: 404 });
  // One dispatch per sealed revision. Submission-level replays are handled
  // before this point by the idempotency key in `submitRunRequest`; a second
  // dispatch attempt against a revision that already left the waiting state is
  // a conflict, not a silent success.
  if (run.status !== "waiting_for_approval" || planRevision.status !== "awaiting_approval") {
    return NextResponse.json({ error: "revision_not_approvable", status: planRevision.status }, { status: 409 });
  }
  if (body.inputHash !== run.inputHash || body.inputHash !== planRevision.inputHash) return NextResponse.json({ error: "input_hash_mismatch" }, { status: 409 });
  let snapshot: { specId?: string; pipelineId?: string; params?: unknown; cpus?: number; memMb?: number; timeSec?: number; sampleCount?: number };
  let budget: Budget;
  try {
    snapshot = JSON.parse(planRevision.planJson) as typeof snapshot;
    budget = JSON.parse(planRevision.budgetJson) as Budget;
  } catch { return NextResponse.json({ error: "revision_snapshot_invalid" }, { status: 409 }); }
  if (!isBudget(body.budget) || body.budget.cpuSeconds !== budget.cpuSeconds || body.budget.memoryMb !== budget.memoryMb || body.budget.maxToolCalls !== budget.maxToolCalls || body.budget.maxCostFen !== budget.maxCostFen) return NextResponse.json({ error: "budget_mismatch" }, { status: 409 });
  if (!Number.isInteger(snapshot.cpus) || !Number.isInteger(snapshot.memMb) || !Number.isInteger(snapshot.timeSec) || snapshot.cpus! * snapshot.timeSec! > budget.cpuSeconds || snapshot.memMb! > budget.memoryMb || budget.maxToolCalls < 1 || budget.maxToolCalls > toolCallBudgetCeiling()) {
    return NextResponse.json({ error: "budget_exceeded" }, { status: 409 });
  }
  /**
   * The snapshot is self-describing: revision 1 names the run's own spec, and
   * re-hashing it against the same projectFile rows is what detects "the inputs
   * changed after review". A snapshot without a spec id is refused rather than
   * guessed at — the plan-bound shape that used to be accepted here has no
   * backing table since S4.
   */
  const runSpec: RunSpec | null = typeof snapshot.specId === "string" && typeof snapshot.pipelineId === "string"
    ? {
        specId: snapshot.specId,
        projectId: run.projectId,
        pipelineId: snapshot.pipelineId,
        params: (snapshot.params && typeof snapshot.params === "object" && !Array.isArray(snapshot.params) ? snapshot.params : {}) as Record<string, unknown>,
        cpus: snapshot.cpus!, memMb: snapshot.memMb!, timeSec: snapshot.timeSec!,
        ...(Number.isInteger(snapshot.sampleCount) ? { sampleCount: snapshot.sampleCount } : {}),
      }
    : null;
  if (!runSpec) return NextResponse.json({ error: "revision_snapshot_invalid" }, { status: 409 });
  const freshHash = await hashRunSpec(runSpec).catch(() => "");
  if (!freshHash || freshHash !== planRevision.inputHash || freshHash !== run.inputHash) return NextResponse.json({ error: "plan_inputs_changed" }, { status: 409 });
  let scientificReview: ReturnType<typeof reviewRuntimePlan>;
  let referenceMounts: ReturnType<typeof buildApprovedReferenceMounts> | null = null;
  let isA1 = false;
  try {
    const params = runSpec.params;
    if (params.execution === "a1") {
      isA1 = true;
      const configurationError = a1WorkerConfigurationError();
      if (configurationError) return NextResponse.json({ error: configurationError }, { status: 503 });
    }
    scientificReview = reviewRuntimePlan(params, body.acknowledgedWarnings ?? []);
    if (!scientificReview.submittable) return NextResponse.json({ error: "scientific_review_required", scientificReview }, { status: 409 });
    const sealed = JSON.parse(planRevision.planJson) as { submissionBundle?: unknown };
    verifyRuntimeSubmission(params, sealed.submissionBundle);
    if (params.execution === "reviewed-upstream-tool") await readReviewedSequence({ userId, projectId: run.projectId, params });
    const references = await preflightReferenceBindings({ bindings: params.referenceBindings, ownerScope: { ownerId: userId, projectId: run.projectId } });
    // WB5B: validated bindings become an identity-only mount snapshot attached
    // to the approval evidence; non-empty mounts still require a real verified
    // readonly consumer (fail-closed) — preflight success alone is not a mount.
    referenceMounts = buildApprovedReferenceMounts({
      runId: id, ownerId: userId, projectId: run.projectId, inputHash: freshHash, revision: revisionNumber, bindings: references.bindings,
    });
    await approveReferenceMountsOrThrow(referenceMounts);
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "runtime_preflight_failed" }, { status: 409 }); }

  try {
    await prisma.$transaction(async (tx) => {
      await assertApprovalUnfenced(tx,id,userId,false);
      const latest = await tx.agentPlanRevision.findFirst({ where: { runId: id }, orderBy: { revision: "desc" }, select: { id: true } });
      if (latest?.id !== planRevision.id) throw new Error("revision_superseded");
      const stagedInputs = await captureApprovedInputEvidence(tx, { spec: runSpec, runId: id, revision: revisionNumber,
        inputHash: freshHash, ownerId: userId, projectId: run.projectId });
      const changed = await tx.agentPlanRevision.updateMany({ where: { id: planRevision.id, status: "awaiting_approval" }, data: { status: "approved", approvedByUserId: userId, approvedAt: new Date() } });
      if (changed.count !== 1) throw new Error("revision_approval_race");
      const updated = await tx.agentRun.updateMany({ where: { id, userId, status: "waiting_for_approval", inputHash: freshHash, cancelRequestedAt: null }, data: { status: "approving", approvedPlanRevisionId: planRevision.id } });
      if (updated.count !== 1) throw new Error("run_approval_race");
      const binding = { runId: id, revisionId: planRevision.id, revision: revisionNumber, userId, projectId: run.projectId, inputHash: freshHash };
      let routing: FrozenModelRouting | null = null;
      let executionPolicy;
      if (isA1) {
        await freezeA1ModelPolicy(tx, binding);
        // Freeze the v2 routing snapshot from server-owned PlatformConfig only.
        // A missing row leaves routing null: the event keeps its old shape and
        // a v1 receipt is still usable.
        routing = await loadFrozenModelRouting(tx.platformConfig as PlatformConfigReader);
        // The same approval transaction binds the reviewed original bytes and
        // operator policy. Failure rolls back approval and never reaches funding.
        executionPolicy = await freezeExecutionPolicySnapshot({
          execute: (sql, ...values) => tx.$executeRawUnsafe(sql, ...values),
          query: <T>(sql: string, ...values: (string | number | null)[]) => tx.$queryRawUnsafe<T[]>(sql, ...values),
        }, { ...binding, planJson: planRevision.planJson, budgetJson: planRevision.budgetJson }, verifyA1ModelPolicy);
      }
      const last = await tx.agentRunEvent.findFirst({ where: { runId: id }, orderBy: { seq: "desc" }, select: { seq: true } });
      await tx.agentRunEvent.create({ data: { id: randomUUID(), runId: id, seq: (last?.seq ?? 0) + 1, type: "approval_evidence", payloadJson: JSON.stringify({ revision: revisionNumber, inputHash: freshHash, approvedByUserId: userId, scientificReview, stagedInputs, ...(executionPolicy ? { executionPolicy } : {}), ...(referenceMounts?.mounts.length ? { referenceMounts } : {}), ...(routing ? { registrationRouting: { provider: routing.provider, region: routing.region, locked: routing.locked, organizationId: routing.organizationId, credentialScope: routing.credentialScope } } : {}) }) } });
      // Idempotently issue the broker receipt in this same approval transaction.
      // No local try/catch: a failed issuance must fail the approval (and roll
      // back) rather than leave a queued run with no receipt.
      if (isA1) {
        await issueRegistrationReceiptForApproval(tx as unknown as IssuanceTx, binding, routing);
      }
    });
  } catch (error) {
    if (fenceError(error)) return NextResponse.json({ error: (error as Error).message }, { status: 409 });
    if (error instanceof Error && /^a1_(?:model|execution)_policy_/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 503 });
    if (error instanceof Error && /approval_race|approval_input_metadata_changed|revision_superseded/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
  try {
    // Price the run from its frozen spec and fund a Job that carries no planId.
    const fundingPlan = { id: runSpec.specId, jobPlanId: null, pipelineId: runSpec.pipelineId, projectId: run.projectId,
      cpus: runSpec.cpus, memMb: runSpec.memMb, timeSec: runSpec.timeSec,
      sampleCount: runSpec.sampleCount ?? 1, paramsJson: JSON.stringify(runSpec.params) };
    await fundApprovedRuntime({ runId: id, userId, plan: fundingPlan, request: req, conversationId: run.conversationId });
    await prisma.$transaction(async tx => {
      await assertApprovalUnfenced(tx,id,userId,true);
      const funded = await tx.agentRun.updateMany({ where: { id, userId, status: "approving", cancelRequestedAt: null }, data: { status: "queued" } });
      if (funded.count !== 1) throw new Error("runtime_approval_cancelled");
    });
  } catch (error) {
    // 被额度闸或成本闸拒时，run 都还停在上面那个事务提交后的 `approving`。
    // 两条路径必须用同一段处置：在这里落终态，否则 reconciler 只能把它报成
    // funding_outcome_unknown——那会把「按规矩拒绝」记成「钱不知去向」。
    const failRun = async (errorCode: string) => {
      const changed = await prisma.agentRun.updateMany({
        where: { id, userId, status: { in: ["approving", "cancelling"] } },
        data: { status: "failed", endedAt: new Date(), errorCode },
      });
      if (changed.count === 1) await appendRunEvent(id, "failed", { errorCode });
    };
    // 额度闸在冻结之前就拒绝：`reserveOrganizationUsage` 先于 `freezeForPlanConfirm`，
    // 所以走到这里时一分钱都没冻，不需要 closeRuntimeBilling。状态码由映射层统一给，
    // 路由不再自己拼——否则 plan 返回 429、approve 仍返回 409 的老问题会重现。
    if (error instanceof OrganizationPolicyError) {
      await failRun(error.code);
      return organizationPolicyResponse(error.code);
    }
    if (error instanceof PaymentRequiredError || error instanceof CostLimitError) {
      await failRun(error.code);
      if (error instanceof PaymentRequiredError) {
        return NextResponse.json(
          { error: error.message, code: error.code, needFen: error.needFen, availableFen: error.availableFen },
          { status: 402 },
        );
      }
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 });
    }
    if (fenceError(error)) return NextResponse.json({ error: (error as Error).message }, { status: 409 });
    const cancelled = await prisma.agentRun.findUnique({ where: { id }, select: { cancelRequestedAt: true } });
    const billingJob = await prisma.job.findUnique({ where: { id: `ar_${id}` }, include: { bill: true } });
    if (billingJob && !billingJob.bill && parseWorkflowMeta(billingJob.workflowMetaJson).billingAuthority === "control" && !JSON.parse(billingJob.workflowMetaJson || "{}").controlFreezeRejected) {
      await prisma.agentRun.updateMany({ where: { id, userId, status: { in: ["approving", "cancelling", "funding_unknown"] } }, data: { status: "funding_unknown", errorCode: "funding_outcome_unknown" } });
      await appendRunEvent(id, "funding_outcome_unknown", { reason: "control_freeze_unconfirmed" });
      return NextResponse.json({ error: "funding_outcome_unknown" }, { status: 503 });
    }
    const status = cancelled?.cancelRequestedAt ? "cancelled" : "failed";
    const changed = await prisma.agentRun.updateMany({ where: { id, userId, status: { in: ["approving", "cancelling"] } }, data: { status, endedAt: new Date(), errorCode: status === "failed" ? "runtime_funding_failed" : null } });
    if (changed.count === 1) {
      await closeRuntimeBilling(id, status, req);
      await appendRunEvent(id, status, { errorCode: status === "failed" ? "runtime_funding_failed" : "user_request" });
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : "runtime_funding_failed" }, { status: 409 });
  }
  await appendRunEvent(id, "plan_approved", { revision: revisionNumber, inputHash: freshHash, budget, approvedByUserId: userId });
  await appendRunEvent(id, "queued", { message: "已冻结预算并进入队列，等待受控 worker 领取" });
  const updatedRun = await prisma.agentRun.findFirstOrThrow({ where: { id, userId } });
  return NextResponse.json({ run: updatedRun, revision: revisionNumber });
}

function isBudget(value: unknown): value is Budget {
  if (!value || typeof value !== "object") return false;
  const budget = value as Record<string, unknown>;
  return Number.isSafeInteger(budget.cpuSeconds) && Number(budget.cpuSeconds) > 0 && Number.isSafeInteger(budget.memoryMb) && Number(budget.memoryMb) > 0 && Number.isSafeInteger(budget.maxToolCalls) && Number(budget.maxToolCalls) > 0 && Number.isSafeInteger(budget.maxCostFen) && Number(budget.maxCostFen) >= 0;
}

/** Only the identity of the caller travels: the body is rebuilt from the seal. */
function sessionHeaders(request: Request): Headers {
  const headers = new Headers({ "content-type": "application/json" });
  for (const name of ["cookie", "authorization", "x-auth-token", "x-user-id"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
}

/**
 * Dispatch the run `submitRunSpec` just sealed.
 *
 * The values are handed over rather than re-parsed from the caller's request:
 * that body has already been consumed, and re-sending the frozen hash and budget
 * is what lets the shared transaction re-derive and compare them against the
 * persisted revision. A run whose seal no longer matches is refused, so this is
 * not a shortcut past the checks — it is the same check with a fresh body.
 */
export async function dispatchSealedRun(input: {
  runId: string;
  inputHash: string;
  budget: RunBudget;
  acknowledgedWarnings?: string[];
  request: Request;
}): Promise<NextResponse> {
  const body = JSON.stringify({
    inputHash: input.inputHash,
    budget: input.budget,
    acknowledgedWarnings: input.acknowledgedWarnings ?? [],
  });
  return approveAndDispatchRun(
    new Request(`http://runtime.internal/api/agent-runs/${encodeURIComponent(input.runId)}/dispatch`, {
      method: "POST",
      headers: sessionHeaders(input.request),
      body,
    }),
    { params: Promise.resolve({ id: input.runId, revision: "1" }) },
  );
}
