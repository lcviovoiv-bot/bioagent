import { prisma } from "@/lib/db";
import { forfeitBill, forfeitBillInTx, settleBill } from "@/lib/billing/wallet";
import { walletAuthority } from "@/lib/control/wallet-authority";

/**
 * Release Prisma-wallet freezes that nothing else will close.
 *
 * `syncJob` → `finalizeTerminalJob` → `closeJobBill` → `settleBill` already
 * settles an orchestration job once something polls it. Rows stay frozen when
 * that poll never happens, or when a chat plan froze through
 * `confirmA1ChatPlan` (lock itself does not freeze) and the runtime close
 * never ran. `lockChatPlan` does not move the wallet.
 *
 *   completed non-runtime job → settleBill. Charge is min(recorded usage,
 *     frozen). Recorded usage is computeFen + tokenFen. No pipeline price is
 *     invented.
 *   other terminal non-runtime jobs → forfeitBill with actual 0.
 *   terminal agent-runtime run → `closeRuntimeBilling` (the close protocol).
 *     This helper does not call settleBill on those bills: the protocol
 *     rejects a raw settle that has no close evidence.
 *   queued chat-plan freeze that never started → only with --include-orphaned,
 *     via the same never-started cancel the agent-run cancel route uses.
 *     Stop the worker first. A leased or running run is left alone.
 *
 * Control-plane bills and Biomni usage bills (frozenFen 0) are skipped.
 * Dry-run only reads. Apply is idempotent for bills that reach settled/forfeit.
 */

export const TERMINAL_JOB_STATUSES = [
  "completed",
  "failed",
  "cancelled",
  "paused_forfeit",
  "abandoned",
] as const;

export type StuckFreezeMode = "settle" | "forfeit";
export type StuckFreezeCloser = "wallet" | "runtime" | "never_started";

export type StuckFreezeCandidate = {
  userId: string;
  nickname: string;
  jobId: string;
  jobStatus: string;
  pipelineId: string;
  adapter: string;
  billId: string;
  frozenFen: number;
  recordedUsageFen: number;
  actualFen: number;
  mode: StuckFreezeMode;
  closer: StuckFreezeCloser;
  runId?: string;
  runStatus?: string;
  /** Runtime settlement is calculated from close evidence during apply. */
  chargeFen: number | null;
  releaseFen: number | null;
  orphaned: boolean;
};

export type SkippedFreeze = {
  userId: string;
  jobId: string;
  billId: string;
  frozenFen: number;
  reason: "control_authority" | "usage_authority" | "agent_runtime" | "agent_runtime_live" | "chat_plan_unclosed" | "still_open" | "not_local";
};

export type StuckFreezePlan = {
  candidates: StuckFreezeCandidate[];
  skipped: SkippedFreeze[];
  totals: { users: number; frozenFen: number; chargeFen: number; releaseFen: number; pendingRuntimeBills: number };
};

const OPEN_STATUSES = new Set([
  "queued",
  "planning",
  "confirming",
  "orchestrating",
  "running",
  "staging_out",
  "needs_review",
]);

function recordedUsage(bill: { computeFen: number; tokenFen: number }): number {
  const compute = Number.isSafeInteger(bill.computeFen) && bill.computeFen > 0 ? bill.computeFen : 0;
  const token = Number.isSafeInteger(bill.tokenFen) && bill.tokenFen > 0 ? bill.tokenFen : 0;
  return compute + token;
}

function isAgentRuntime(job: { adapter: string; externalId: string; workflowMetaJson: string }): boolean {
  if (job.adapter === "agent-runtime") return true;
  if (job.externalId.startsWith("agent-runtime:")) return true;
  try {
    const meta = JSON.parse(job.workflowMetaJson || "{}") as { agentRuntimeRunId?: unknown };
    return typeof meta.agentRuntimeRunId === "string" && meta.agentRuntimeRunId.length > 0;
  } catch {
    return false;
  }
}

function isSkuOrphan(job: { status: string; adapter: string; pipelineId: string; workflowMetaJson: string }): boolean {
  if (!OPEN_STATUSES.has(job.status)) return false;
  if (job.adapter === "biogenius" || job.pipelineId === "biogenius-v1") return true;
  try {
    const meta = JSON.parse(job.workflowMetaJson || "{}") as { orchestration?: unknown };
    return meta.orchestration === true;
  } catch {
    return false;
  }
}

function walletCandidate(input: {
  userId: string;
  nickname: string;
  jobId: string;
  jobStatus: string;
  pipelineId: string;
  adapter: string;
  billId: string;
  frozenFen: number;
  computeFen: number;
  tokenFen: number;
}, extra: {
  mode: StuckFreezeMode;
  actualFen: number;
  chargeFen: number;
  closer: StuckFreezeCloser;
  runId?: string;
  runStatus?: string;
  orphaned: boolean;
}): StuckFreezeCandidate {
  return {
    userId: input.userId,
    nickname: input.nickname,
    jobId: input.jobId,
    jobStatus: input.jobStatus,
    pipelineId: input.pipelineId,
    adapter: input.adapter,
    billId: input.billId,
    frozenFen: input.frozenFen,
    recordedUsageFen: recordedUsage(input),
    actualFen: extra.actualFen,
    mode: extra.mode,
    closer: extra.closer,
    runId: extra.runId,
    runStatus: extra.runStatus,
    chargeFen: extra.closer === "runtime" ? null : extra.chargeFen,
    releaseFen: extra.closer === "runtime" ? null : input.frozenFen - extra.chargeFen,
    orphaned: extra.orphaned,
  };
}

function classify(input: {
  userId: string;
  nickname: string;
  jobId: string;
  jobStatus: string;
  pipelineId: string;
  adapter: string;
  externalId: string;
  workflowMetaJson: string;
  billId: string;
  frozenFen: number;
  computeFen: number;
  tokenFen: number;
  billingAuthority: string;
  includeOrphaned: boolean;
  run?: { id: string; status: string; startedAt: Date | null; workerLeaseToken: string | null } | null;
}): { candidate?: StuckFreezeCandidate; skipped?: SkippedFreeze } {
  const base = { userId: input.userId, jobId: input.jobId, billId: input.billId, frozenFen: input.frozenFen };
  if (input.billingAuthority === "control") return { skipped: { ...base, reason: "control_authority" } };
  if (input.billingAuthority === "usage") return { skipped: { ...base, reason: "usage_authority" } };
  if (input.billingAuthority !== "local" && input.billingAuthority !== "") {
    return { skipped: { ...base, reason: "not_local" } };
  }
  if (isAgentRuntime(input)) {
    const run = input.run;
    if (!run) return { skipped: { ...base, reason: "agent_runtime" } };
    const terminalRun = run.status === "completed" || run.status === "failed" || run.status === "cancelled";
    if (terminalRun) {
      const usage = recordedUsage(input);
      const mode: StuckFreezeMode = run.status === "completed" ? "settle" : "forfeit";
      const actualFen = mode === "settle" ? usage : 0;
      const chargeFen = Math.min(actualFen, input.frozenFen);
      return { candidate: walletCandidate(input, { mode, actualFen, chargeFen, closer: "runtime", runId: run.id, runStatus: run.status, orphaned: false }) };
    }
    const neverStarted = run.startedAt === null && !run.workerLeaseToken && ["queued", "approving", "waiting_for_approval"].includes(run.status);
    if (!neverStarted) return { skipped: { ...base, reason: "agent_runtime_live" } };
    if (!input.includeOrphaned) return { skipped: { ...base, reason: "chat_plan_unclosed" } };
    return { candidate: walletCandidate(input, { mode: "forfeit", actualFen: 0, chargeFen: 0, closer: "never_started", runId: run.id, runStatus: run.status, orphaned: true }) };
  }

  const terminal = (TERMINAL_JOB_STATUSES as readonly string[]).includes(input.jobStatus);
  const orphaned = !terminal && input.includeOrphaned && isSkuOrphan({
    status: input.jobStatus,
    adapter: input.adapter,
    pipelineId: input.pipelineId,
    workflowMetaJson: input.workflowMetaJson,
  });
  if (!terminal && !orphaned) return { skipped: { ...base, reason: "still_open" } };

  const usage = recordedUsage(input);
  // Completed jobs keep the usage that was actually written. Every other
  // terminal (and an orphaned SKU job) releases the freeze in full.
  const mode: StuckFreezeMode = input.jobStatus === "completed" && !orphaned ? "settle" : "forfeit";
  const actualFen = mode === "settle" ? usage : 0;
  const chargeFen = Math.min(actualFen, input.frozenFen);
  return { candidate: walletCandidate(input, { mode, actualFen, chargeFen, closer: "wallet", orphaned }) };
}

export async function planStuckFreezeRelease(options: { includeOrphaned?: boolean } = {}): Promise<StuckFreezePlan> {
  const includeOrphaned = options.includeOrphaned === true;
  const bills = await prisma.taskBill.findMany({
    where: { status: "running", frozenFen: { gt: 0 } },
    include: {
      job: true,
      user: { select: { id: true, nickname: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  const runs = bills.length
    ? await prisma.agentRun.findMany({
        where: { billingJobId: { in: bills.map((bill) => bill.jobId) } },
        select: { id: true, billingJobId: true, status: true, startedAt: true, workerLeaseToken: true },
      })
    : [];
  const runByJob = new Map(runs.filter((run) => run.billingJobId).map((run) => [run.billingJobId as string, run]));
  const candidates: StuckFreezeCandidate[] = [];
  const skipped: SkippedFreeze[] = [];
  for (const bill of bills) {
    const outcome = classify({
      userId: bill.userId,
      nickname: bill.user.nickname,
      jobId: bill.jobId,
      jobStatus: bill.job.status,
      pipelineId: bill.job.pipelineId,
      adapter: bill.job.adapter,
      externalId: bill.job.externalId,
      workflowMetaJson: bill.job.workflowMetaJson,
      billId: bill.id,
      frozenFen: bill.frozenFen,
      computeFen: bill.computeFen,
      tokenFen: bill.tokenFen,
      billingAuthority: bill.billingAuthority,
      includeOrphaned,
      run: runByJob.get(bill.jobId) ?? null,
    });
    if (outcome.candidate) candidates.push(outcome.candidate);
    if (outcome.skipped) skipped.push(outcome.skipped);
  }
  const users = new Set(candidates.map((row) => row.userId));
  return {
    candidates,
    skipped,
    totals: {
      users: users.size,
      frozenFen: candidates.reduce((sum, row) => sum + row.frozenFen, 0),
      chargeFen: candidates.reduce((sum, row) => sum + (row.chargeFen ?? 0), 0),
      releaseFen: candidates.reduce((sum, row) => sum + (row.releaseFen ?? 0), 0),
      pendingRuntimeBills: candidates.filter((row) => row.chargeFen === null).length,
    },
  };
}

export function assertReleaseLedgerWritable(): void {
  if (walletAuthority() === "control") {
    throw new Error(
      "release_stuck_freezes_refuses_control_ledger: this script moves the Prisma SQLite wallet only. Set BIOGENIUS_CONTROL_PROXY=0 and BIOGENIUS_LOCAL_WALLET=1 for the one-shot. It does not call the Go ledger.",
    );
  }
}

export type ApplyResult = {
  applied: Array<{ jobId: string; billId: string; mode: StuckFreezeMode; chargeFen: number; releaseFen: number }>;
  failed: Array<{ jobId: string; billId: string; error: string }>;
};

export async function applyStuckFreezeRelease(candidates: StuckFreezeCandidate[]): Promise<ApplyResult> {
  assertReleaseLedgerWritable();
  const applied: ApplyResult["applied"] = [];
  const failed: ApplyResult["failed"] = [];
  for (const row of candidates) {
    try {
      if (row.closer === "runtime") {
        if (!row.runId || (row.runStatus !== "completed" && row.runStatus !== "failed" && row.runStatus !== "cancelled")) {
          throw new Error("runtime_close_status_missing");
        }
        const { closeRuntimeBilling } = await import("@/lib/agent/runtime/billing");
        await closeRuntimeBilling(row.runId, row.runStatus);
      } else if (row.closer === "never_started") {
        if (!row.runId) throw new Error("never_started_run_missing");
        const { prepareNeverStartedCancellation } = await import("@/lib/agent/runtime/runtime-never-started-cancel");
        const { closeGrantSql } = await import("@/lib/agent/runtime/runtime-billing-close-guard");
        const { closeRuntimeBilling } = await import("@/lib/agent/runtime/billing");
        await prisma.$transaction((tx) => prepareNeverStartedCancellation(closeGrantSql(tx), row.runId!, row.userId, Date.now()));
        await closeRuntimeBilling(row.runId, "cancelled");
      } else if (row.orphaned) {
        await prisma.$transaction(async (tx) => {
          const updated = await tx.job.updateMany({
            where: { id: row.jobId, status: row.jobStatus },
            data: { status: "failed", endedAt: new Date(), error: `stuck_freeze_released:${row.jobStatus}` },
          });
          if (updated.count !== 1) throw new Error("freeze_job_status_changed");
          await forfeitBillInTx(tx, { billId: row.billId, actualFen: 0, note: "SKU 轨道已停用，解冻遗留冻结" });
        });
      } else {
        const note = row.mode === "settle" ? "终态任务补结算（按已记录用量）" : "终态任务解冻";
        const close = row.mode === "forfeit" ? forfeitBill : settleBill;
        await close({ billId: row.billId, actualFen: row.actualFen, note });
      }
      const bill = await prisma.taskBill.findUniqueOrThrow({ where: { id: row.billId } });
      if (bill.status !== "settled" && bill.status !== "forfeit") throw new Error("freeze_bill_still_open");
      applied.push({
        jobId: row.jobId,
        billId: row.billId,
        mode: bill.status === "settled" ? "settle" : "forfeit",
        chargeFen: bill.actualFen,
        releaseFen: bill.frozenFen - bill.actualFen,
      });
    } catch (error) {
      failed.push({
        jobId: row.jobId,
        billId: row.billId,
        error: error instanceof Error ? error.message : "release_failed",
      });
    }
  }
  return { applied, failed };
}
