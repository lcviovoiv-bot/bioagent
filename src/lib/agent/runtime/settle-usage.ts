import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { closeOrganizationUsage } from "@/lib/organizations/usage";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { biomniCostLimits, biomniTurnLimitExceeded } from "@/lib/agent/runtime/biomni-cost-guard";
import { recordSubscriptionUsage } from "@/lib/billing/pro-subscription";
import type { WorkflowMeta } from "@/lib/workflow/stages";
import { brokerCostFen, modelCloseEventPayload, readBrokerSettlementMeter, requiresBrokerSettlementMeter, type BrokerSettlementMeter } from "./a1-model-close";
import { assessPristineUnknownUsageClose, isCommittedPristineUnknownUsageClose } from "./pristine-unknown-usage-eligibility";

/**
 * Biomni-gate usage settlement.
 *
 * The Biomni gate never freezes a wallet: there is no Go freeze, no
 * `WalletLedger` row and no `UserWallet.frozenFen`. Therefore terminal billing
 * must not run the frozen (`closeRuntimeBilling` -> wallet settle) path. This
 * module records the actual, already-measured usage as a local `TaskBill` and
 * releases the organization's admission window.
 *
 * Invariants:
 *  - the Prisma wallet is never read for money or written here;
 *  - `actualFen` is a non-negative safe integer, rejected otherwise;
 *  - one run settles at most once (`TaskBill` is the durable idempotency key);
 *  - without an `organizationId` the usage window is never touched.
 */

export type SettleRuntimeUsageInput = {
  runId: string;
  jobId: string;
  actualFen: number;
  organizationId?: string | null;
};

export type SettleRuntimeUsageResult = {
  taskBillId: string;
  actualFen: number;
  /** True when a previous call already persisted this settlement. */
  alreadySettled: boolean;
  /** True when a reserved organization admission window was closed. */
  organizationSettled: boolean;
};

export const SETTLEMENT_EVENT = "usage_settled";
/** One turn's measured cost exceeded the configured per-turn ceiling. */
export const USAGE_COST_LIMIT_EVENT = "usage_cost_limit_exceeded";

/** The billed usage authority. `local`/`control` imply a frozen wallet balance;
 * a Biomni usage bill has neither, so it is labelled explicitly. */
export const USAGE_BILLING_AUTHORITY = "usage";

function assertIdentity(value: unknown, code: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) throw new Error(code);
}

export function assertActualFen(actualFen: number): void {
  if (typeof actualFen !== "number" || !Number.isSafeInteger(actualFen) || actualFen < 0) {
    throw new Error("invalid_actual_usage");
  }
}

function measuredUsageFen(consumedJson: string, bill: { billingAuthority: string; tokenFen: number; computeFen: number } | null): number {
  let recorded: unknown;
  try {
    const consumed = JSON.parse(consumedJson) as { actualFen?: unknown } | null;
    recorded = consumed?.actualFen;
  } catch { /* A legacy run may have no usable meter snapshot. */ }
  if (typeof recorded === "number" && Number.isSafeInteger(recorded) && recorded >= 0) return recorded;
  if (bill?.billingAuthority !== USAGE_BILLING_AUTHORITY) return 0;
  assertActualFen(bill.tokenFen);
  assertActualFen(bill.computeFen);
  return bill.tokenFen + bill.computeFen;
}

/**
 * Settle actual Biomni usage for one terminal run.
 *
 * Ordering: the `TaskBill` and its run event commit in one transaction, then
 * the organization window closes, then `AgentRun.billingSettledAt` is stamped.
 * A retry with the same amount converges a window close that failed after the
 * bill committed; a different amount is a conflict, never a second charge.
 */
export async function settleRuntimeUsage(input: SettleRuntimeUsageInput): Promise<SettleRuntimeUsageResult> {
  assertActualFen(input.actualFen);
  return settleUsage(input);
}

/**
 * True only when the committed pristine-unknown proof holds under the writer
 * lock. The pinned worker can settle the same row through the older
 * `settleRuntimeUsage` path; a proof read outside that lock can miss and must
 * not be treated as a reason to ask the broker. A thrown probe returns false
 * so it cannot authorize a local zero close.
 */
async function provenCommittedPristineClose(run: { id: string; status: string } | null, billStatus: string | undefined): Promise<boolean> {
  if (!run || run.status !== "cancelled" || billStatus === "settled") return false;
  // One retry covers the pinned worker holding the writer lock. A second
  // failure stays a refusal: it must not price the run at zero.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        if (await tx.$executeRawUnsafe("UPDATE AgentRun SET id=id WHERE id=?", run.id) !== 1) return false;
        return (await assessPristineUnknownUsageClose(tx, run.id, Date.now(), "committed")).ok;
      });
    } catch {
      if (attempt === 1) return false;
    }
  }
  return false;
}

/** Read the run snapshot and usage bill inside the same transaction that closes them. */
export async function settleMeasuredRuntimeUsage(input: Omit<SettleRuntimeUsageInput, "actualFen">): Promise<SettleRuntimeUsageResult> {
  assertIdentity(input.runId, "invalid_settlement_binding");
  assertIdentity(input.jobId, "invalid_settlement_binding");
  const [run, job] = await Promise.all([
    prisma.agentRun.findUnique({ where: { id: input.runId } }),
    prisma.job.findUnique({ where: { id: input.jobId }, include: { bill: true } }),
  ]);
  let brokerMeter: BrokerSettlementMeter | undefined;
  // A committed pristine-unknown cancel has no claim and a zero local meter.
  // Do not ask the broker to price a run that never started, and do not treat
  // that skip as permission to complete any other usage run.
  const unstartedCancel = await provenCommittedPristineClose(run, job?.bill?.status);
  if (!unstartedCancel && run && job && job.bill?.status !== "settled" && await requiresBrokerSettlementMeter(prisma, run, job.workflowMetaJson)) {
    // The worker may have committed the bill while this proof was in flight.
    // Closing the broker for an already-settled row throws and rolls the
    // cancel back; the locked replay below is the settlement.
    const fresh = await prisma.taskBill.findUnique({ where: { jobId: job.id }, select: { status: true } });
    if (fresh?.status !== "settled") {
      if (run.billingJobId !== job.id || run.userId !== job.userId || run.projectId !== job.projectId ||
        !["completed", "failed", "cancelled"].includes(run.status)) throw new Error("settlement_binding_invalid");
      assertUsageJobFunding(job.workflowMetaJson);
      if (job.bill?.billingAuthority !== USAGE_BILLING_AUTHORITY) throw new Error("settlement_bill_not_open");
      assertUsageBillFunding(job.bill, run.userId);
      brokerMeter = await readBrokerSettlementMeter(run.id, run.approvedPlanRevisionId);
    }
  }
  return settleUsage(input, brokerMeter);
}

function assertUsageBillFunding(
  bill: { userId: string; frozenFen: number; controlBillId: string; billingAuthority: string; status: string },
  userId: string,
) {
  if (bill.userId !== userId) throw new Error("settlement_binding_invalid");
  // A running bill may predate usage funding, but a replay must belong to usage.
  if (bill.frozenFen !== 0 || bill.controlBillId !== "" || bill.billingAuthority === "control" ||
    (bill.status === "settled" && bill.billingAuthority !== USAGE_BILLING_AUTHORITY) ||
    (bill.status !== "running" && bill.status !== "settled")) throw new Error("settlement_bill_not_open");
}

function assertUsageJobFunding(workflowMetaJson: string) {
  let meta: WorkflowMeta;
  try { meta = JSON.parse(workflowMetaJson || "{}"); }
  catch { throw new Error("settlement_bill_not_open"); }
  if (!meta || typeof meta !== "object" || Array.isArray(meta) ||
    (meta.billingAuthority !== undefined && meta.billingAuthority !== USAGE_BILLING_AUTHORITY) ||
    meta.controlBilled === true || (meta.controlBillId !== undefined && meta.controlBillId !== "")) {
    throw new Error("settlement_bill_not_open");
  }
}

async function settleUsage(
  input: Omit<SettleRuntimeUsageInput, "actualFen"> & { actualFen?: number },
  brokerMeter?: BrokerSettlementMeter,
): Promise<SettleRuntimeUsageResult> {
  assertIdentity(input.runId, "invalid_settlement_binding");
  assertIdentity(input.jobId, "invalid_settlement_binding");
  if (input.organizationId !== undefined && input.organizationId !== null) {
    assertIdentity(input.organizationId, "invalid_organization_id");
  }
  const organizationId = input.organizationId ?? undefined;

  const persisted = await prisma.$transaction(async (tx) => {
    // Take SQLite's writer lock before reading, so concurrent settlements of the
    // same run serialize instead of racing the UNIQUE(jobId) insert.
    const locked = await tx.$executeRawUnsafe("UPDATE AgentRun SET id=id WHERE id=?", input.runId);
    if (locked !== 1) throw new Error("settlement_run_not_found");
    const run = await tx.agentRun.findUnique({ where: { id: input.runId } });
    if (!run) throw new Error("settlement_run_not_found");
    const job = await tx.job.findUnique({ where: { id: input.jobId } });
    if (!job) throw new Error("settlement_job_not_found");
    if (job.userId !== run.userId || job.projectId !== run.projectId) throw new Error("settlement_binding_invalid");
    if (run.billingJobId !== null && run.billingJobId !== input.jobId) throw new Error("settlement_binding_invalid");

    assertUsageJobFunding(job.workflowMetaJson);
    const existing = await tx.taskBill.findUnique({ where: { jobId: input.jobId } });
    if (existing) assertUsageBillFunding(existing, run.userId);
    const unstartedZero = existing?.status !== "settled" && await isCommittedPristineUnknownUsageClose(tx, run.id);
    let brokerActualFen: number | undefined;
    if (!unstartedZero && existing?.status !== "settled" && (brokerMeter || await requiresBrokerSettlementMeter(tx, run, job.workflowMetaJson))) {
      if (!brokerMeter || run.approvedPlanRevisionId !== brokerMeter.revisionId ||
        run.billingJobId !== job.id || !["completed", "failed", "cancelled"].includes(run.status)) {
        throw new Error("model_meter_required");
      }
      if (existing?.billingAuthority !== USAGE_BILLING_AUTHORITY) throw new Error("settlement_bill_not_open");
      const { computeFen } = existing;
      assertActualFen(computeFen);
      // The broker replaces the legacy model component. Compute is a separate meter.
      brokerActualFen = brokerCostFen(brokerMeter.usage.committedCostMicrofen) + computeFen;
    }
    if (unstartedZero && measuredUsageFen(run.consumedJson, existing) !== 0) throw new Error("pristine_unknown_usage_not_zero");
    if (unstartedZero && input.actualFen !== undefined && input.actualFen !== 0) throw new Error("pristine_unknown_usage_not_zero");
    const actualFen = unstartedZero
      ? 0
      : input.actualFen ?? (existing?.status === "settled"
        ? existing.actualFen
        : brokerActualFen ?? measuredUsageFen(run.consumedJson, existing));
    assertActualFen(actualFen);
    let taskBillId: string;
    if (existing) {
      if (existing.status === "settled") {
        if (existing.actualFen !== actualFen) throw new Error("settlement_amount_conflict");
        return { taskBillId: existing.id, actualFen, alreadySettled: true as const };
      }
      await tx.taskBill.update({
        where: { id: existing.id },
        data: { actualFen, status: "settled", billingAuthority: USAGE_BILLING_AUTHORITY },
      });
      taskBillId = existing.id;
    } else {
      const created = await tx.taskBill.create({
        data: {
          userId: run.userId,
          jobId: input.jobId,
          estimateFen: 0,
          frozenFen: 0,
          computeFen: 0,
          tokenFen: 0,
          actualFen,
          status: "settled",
          billingAuthority: USAGE_BILLING_AUTHORITY,
        },
      });
      taskBillId = created.id;
    }
    const last = await tx.agentRunEvent.findFirst({ where: { runId: run.id }, orderBy: { seq: "desc" }, select: { seq: true } });
    let seq = last?.seq ?? 0;
    if (brokerMeter) {
      await tx.agentRunEvent.create({ data: {
        id: randomUUID(), runId: run.id, seq: ++seq, type: "model_ledger_closed",
        payloadJson: JSON.stringify({
          ...modelCloseEventPayload(run.status, brokerMeter.revision, { ok: true }, { ok: true, usage: brokerMeter.usage }),
          settlementComputeFen: existing?.computeFen ?? 0,
        }),
      } });
    }
    await tx.agentRunEvent.create({ data: {
      id: randomUUID(), runId: run.id, seq: ++seq, type: SETTLEMENT_EVENT,
      payloadJson: JSON.stringify({ jobId: input.jobId, taskBillId, actualFen, organizationId: organizationId ?? null }),
    } });
    // The turn already ran, so an over-cap amount cannot be refused any more;
    // record it so the next turn's session ceiling sees it and operators can
    // reconcile. The measured amount itself is never rewritten.
    if (a1GateMode() === "biomni" && biomniTurnLimitExceeded(actualFen)) {
      await tx.agentRunEvent.create({ data: {
        id: randomUUID(), runId: run.id, seq: ++seq, type: USAGE_COST_LIMIT_EVENT,
        payloadJson: JSON.stringify({ actualFen, turnLimitFen: biomniCostLimits().turnLimitFen }),
      } });
    }
    // Biomni-style subscription meter: every settled run contributes its
    // measured LLM + compute fen-equivalent to today's plan usage. Independent
    // of the wallet and idempotent per job id. Metering is observability here:
    // a meter outage must not roll back a money settlement that already ran.
    try {
      await recordSubscriptionUsage({
        userId: run.userId,
        kind: "run",
        refId: input.jobId,
        fenEquivalent: actualFen,
      }, tx);
    } catch (error) {
      console.error("[subscription-usage] run meter failed", input.jobId, error);
    }
    return { taskBillId, actualFen, alreadySettled: false as const };
  });
  const { actualFen } = persisted;

  if (!organizationId) {
    // No admission window to release; the durable bill alone completes the
    // settlement.
    await markRunSettled(input.runId);
    return { ...persisted, organizationSettled: false };
  }

  // A provided organization must own this job's admission reservation. Closing a
  // foreign reservation from a caller-supplied id would move another tenant's
  // window, so mismatch fails closed instead of guessing.
  const reservation = await prisma.organizationUsageReservation.findUnique({ where: { jobId: input.jobId } });
  if (reservation && reservation.organizationId !== organizationId) throw new Error("settlement_organization_mismatch");

  // This job has no wallet freeze, so no runtime close intent/evidence can ever
  // exist. `allowUnfundedRuntimeClose` skips only that frozen-path gate; the
  // window CAS below is the same one the frozen path uses.
  const closed = await closeOrganizationUsage(input.jobId, actualFen, prisma, { allowUnfundedRuntimeClose: true });
  // Only claim the run is settled after every side effect committed. A failed
  // window close therefore stays observable as an unsettled terminal row
  // instead of being masked by an already-set billingSettledAt.
  await markRunSettled(input.runId);
  return { ...persisted, organizationSettled: closed?.status === "closed" };
}

function markRunSettled(runId: string) {
  return prisma.agentRun.updateMany({ where: { id: runId, billingSettledAt: null }, data: { billingSettledAt: new Date() } });
}
