import type { Prisma, PrismaClient } from "@prisma/client";
import { parseWorkflowMeta } from "@/lib/workflow/stages";

/**
 * Local proof that an `execution_unknown` usage run never claimed remote
 * execution. This is not a started-provenance recovery and it is not the
 * queued local-freeze cancel. A committed cancel event is written only after
 * every open-phase check passes; settlement then trusts that event plus the
 * same negative evidence, and only for a zero measured amount.
 */
export const PRISTINE_UNKNOWN_USAGE_MIN_AGE_MS = 24 * 60 * 60 * 1000;
export const PRISTINE_UNKNOWN_USAGE_CANCEL_REASON = "pristine_unknown_usage_cancel";

export type UsageCloseDb = PrismaClient | Prisma.TransactionClient;
export type UsageClosePhase = "open" | "committed" | "settled";
export type UsageCloseVerdict =
  | { ok: true; runId: string; jobId: string; billId: string; userId: string }
  | { ok: false; runId: string; reason: string };

type RunRow = {
  id: string;
  userId: string;
  projectId: string;
  status: string;
  approvedPlanRevisionId: string | null;
  billingJobId: string | null;
  billingSettledAt: Date | null;
  consumedJson: string;
  workerLeaseToken: string | null;
  workerLeaseUntil: Date | null;
  cancelRequestedAt: Date | null;
  endedAt: Date | null;
};

function fail(runId: string, reason: string): UsageCloseVerdict {
  return { ok: false, runId, reason };
}

function emptyObject(raw: string): boolean {
  try {
    const value = JSON.parse(raw) as unknown;
    return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0;
  } catch {
    return false;
  }
}

function ourCancel(payloadJson: string): boolean {
  try {
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;
    return payload.reason === PRISTINE_UNKNOWN_USAGE_CANCEL_REASON
      && payload.provenance === "pristine"
      && payload.actualFen === 0;
  } catch {
    return false;
  }
}

async function tableCount(db: UsageCloseDb, table: "RuntimeExecutionOutcomeReceipt" | "RuntimeExecutionOutcomeDispatchBinding", runId: string): Promise<number | null> {
  const present = await db.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type='table' AND name=?", table);
  if (present.length !== 1) return null;
  const rows = await db.$queryRawUnsafe<{ n: number | bigint }[]>(`SELECT COUNT(*) AS n FROM ${table} WHERE runId=?`, runId);
  return Number(rows[0]?.n ?? 0);
}

/** Every check is required. The first miss is the refusal; nothing is written here. */
export async function assessPristineUnknownUsageClose(db: UsageCloseDb, runId: string, now: number, phase: UsageClosePhase): Promise<UsageCloseVerdict> {
  if (!Number.isSafeInteger(now) || now < 0) return fail(runId, "invalid_clock");
  const run = await db.agentRun.findUnique({ where: { id: runId } }) as RunRow | null;
  if (!run) return fail(runId, "run_missing");
  if (!run.billingJobId) return fail(runId, "binding_invalid");
  const job = await db.job.findUnique({ where: { id: run.billingJobId }, include: { bill: true } });
  const bill = job?.bill;
  if (!job || !bill || job.userId !== run.userId || job.projectId !== run.projectId || bill.userId !== run.userId
    || job.adapter !== "agent-runtime" || job.externalId !== `agent-runtime:${run.id}`) {
    return fail(runId, "binding_invalid");
  }
  if (!run.cancelRequestedAt || !Number.isFinite(run.cancelRequestedAt.getTime())) return fail(runId, "cancel_intent_missing");
  if (phase === "open") {
    if (run.status !== "execution_unknown") return fail(runId, "not_execution_unknown");
    if (run.endedAt || run.billingSettledAt) return fail(runId, "already_closed");
  } else if (run.status !== "cancelled" || !run.endedAt) {
    return fail(runId, "not_execution_unknown");
  } else if (phase === "committed" && run.billingSettledAt) {
    return fail(runId, "already_settled");
  } else if (phase === "settled" && !run.billingSettledAt) {
    return fail(runId, "close_incomplete");
  }

  const events = await db.agentRunEvent.findMany({ where: { runId: run.id }, orderBy: { seq: "asc" } });
  const dispatches = events.filter((event) => event.type === "scientific_remote_dispatch");
  if (dispatches.length === 0) return fail(runId, "dispatch_receipt_missing");
  if (dispatches.length !== 1) return fail(runId, "dispatch_receipt_repeated");
  const unknowns = events.filter((event) => event.type === "execution_outcome_unknown");
  if (unknowns.length === 0) return fail(runId, "outcome_unknown_missing");
  const unknownAt = Math.min(...unknowns.map((event) => event.createdAt.getTime()));
  if (!Number.isFinite(unknownAt) || unknownAt < dispatches[0].createdAt.getTime()) return fail(runId, "outcome_unknown_missing");
  if (phase === "open" && now - unknownAt < PRISTINE_UNKNOWN_USAGE_MIN_AGE_MS) return fail(runId, "too_young");
  const cancels = events.filter((event) => event.type === "cancelled" && ourCancel(event.payloadJson));
  if (phase === "open" && cancels.length !== 0) return fail(runId, "cancel_event_conflict");
  if (phase !== "open" && cancels.length !== 1) return fail(runId, "cancel_event_missing");

  const marker = await db.runtimeExecutionProvenance.findUnique({ where: { runId: run.id } });
  if (!marker) return fail(runId, "provenance_missing");
  if (marker.state !== "pristine" || marker.protocol !== "dispatch-provenance-v1" || marker.userId !== run.userId || marker.projectId !== run.projectId) {
    return fail(runId, "provenance_not_pristine");
  }
  if (run.workerLeaseToken || run.workerLeaseUntil || job.workerLeaseToken || job.workerLeaseUntil || job.agentLeaseToken || job.agentLeaseUntil) {
    return fail(runId, "lease_live");
  }
  const receipts = await db.agentModelRegistrationReceipt.findMany({ where: { runId: run.id } });
  for (const receipt of receipts) {
    const until = receipt.reservedUntil?.getTime();
    if (receipt.status === "reserved" && (until === undefined || !Number.isFinite(until) || until > now)) return fail(runId, "lease_live");
  }

  const meta = parseWorkflowMeta(job.workflowMetaJson);
  if (meta.billingAuthority !== "usage" || bill.billingAuthority !== "usage" || bill.controlBillId !== "" || meta.controlBilled === true || meta.controlBillId) {
    return fail(runId, "not_usage_authority");
  }
  if (meta.organizationId || await db.organizationUsageReservation.findUnique({ where: { jobId: job.id } })) return fail(runId, "organization_present");
  if (meta.falseCompletionGuard !== "blocked") return fail(runId, "completion_guard_not_blocked");
  if (meta.agentRuntimeRunId !== run.id) return fail(runId, "binding_invalid");
  const zeroBill = bill.estimateFen === 0 && bill.frozenFen === 0 && bill.computeFen === 0 && bill.tokenFen === 0 && bill.actualFen === 0;
  if (!zeroBill) return fail(runId, "bill_not_zero_usage");
  if (phase === "settled" ? bill.status !== "settled" : bill.status !== "running") return fail(runId, "bill_not_zero_usage");
  if (!emptyObject(run.consumedJson)) return fail(runId, "consumed_not_empty");
  if (await db.walletLedger.count({ where: { billId: bill.id } }) !== 0) return fail(runId, "ledger_present");

  if (!run.approvedPlanRevisionId) return fail(runId, "not_a1");
  const revision = await db.agentPlanRevision.findFirst({ where: { id: run.approvedPlanRevisionId, runId: run.id, status: "approved" } });
  if (!revision) return fail(runId, "not_a1");
  let plan: unknown;
  try { plan = JSON.parse(revision.planJson); } catch { return fail(runId, "not_a1"); }
  const params = plan && typeof plan === "object" && !Array.isArray(plan) ? (plan as { params?: unknown }).params : null;
  const execution = params && typeof params === "object" && !Array.isArray(params) ? (params as { execution?: unknown }).execution : null;
  if (execution !== "a1") return fail(runId, "not_a1");

  const grants = await db.agentExecutionGrant.findMany({ where: { runId: run.id } });
  for (const grant of grants) {
    if (grant.executionId || grant.instance || grant.startNonce || grant.epoch != null || grant.leaseUntil != null) return fail(runId, "grant_execution_started");
    if (grant.state !== "terminal" || grant.terminalReason !== "cancelled_before_claim") return fail(runId, "grant_not_terminal");
    if (grant.userId !== run.userId || grant.projectId !== run.projectId) return fail(runId, "grant_execution_started");
  }
  const bindings = await tableCount(db, "RuntimeExecutionOutcomeDispatchBinding", run.id);
  // Issuing a grant writes the holder binding in the same transaction. The
  // binding's execution id is allocated before claim and is not a start.
  if (grants.length > 0 && (bindings === null || bindings < 1)) return fail(runId, "dispatch_binding_missing");
  if ((bindings ?? 0) > 0 && grants.length === 0) return fail(runId, "dispatch_without_terminal_grant");
  const outcomes = await tableCount(db, "RuntimeExecutionOutcomeReceipt", run.id);
  if ((outcomes ?? 0) > 0) return fail(runId, "remote_start_evidence");
  if (await db.agentToolInvocation.count({ where: { runId: run.id } }) !== 0) return fail(runId, "remote_start_evidence");
  if (await db.agentArtifact.count({ where: { runId: run.id } }) !== 0) return fail(runId, "remote_start_evidence");

  if (await db.runtimeFundingDecision.findFirst({ where: { OR: [{ runId: run.id }, { jobId: job.id }, { billId: bill.id }] } })) return fail(runId, "funding_decision_present");
  if (await db.runtimeBillingCloseEvidence.findFirst({ where: { OR: [{ runId: run.id }, { jobId: job.id }, { billId: bill.id }] } })) return fail(runId, "close_evidence_present");
  if (await db.runtimeBillingCloseIntent.findFirst({ where: { OR: [{ runId: run.id }, { jobId: job.id }, { billId: bill.id }] } })) return fail(runId, "close_intent_present");
  if (await db.runtimePrestartFailureFence.findUnique({ where: { runId: run.id } })) return fail(runId, "prestart_fenced");
  if (await db.runtimeNeverStartedCancelProof.findUnique({ where: { runId: run.id } })) return fail(runId, "never_started_proof_present");

  if (phase === "settled") {
    if (job.status !== "cancelled" || !job.endedAt || job.workflowStage === "completed") return fail(runId, "job_not_terminal");
  } else if (job.status !== "running") {
    return fail(runId, "job_not_running");
  }
  return { ok: true, runId: run.id, jobId: job.id, billId: bill.id, userId: run.userId };
}

/** True only after this close has committed cancellation and the zero-usage proof still holds.
 * A probe failure keeps the normal broker meter required; it never authorizes a zero close. */
export async function isCommittedPristineUnknownUsageClose(db: UsageCloseDb, runId: string, now = Date.now()): Promise<boolean> {
  try {
    return (await assessPristineUnknownUsageClose(db, runId, now, "committed")).ok;
  } catch {
    return false;
  }
}
