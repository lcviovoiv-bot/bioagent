import { readStuckFreezeRows } from "./release-stuck-freezes-reader.mjs";
import { ownsControlFreeze } from "@/lib/billing/freeze-ownership";
import { parseWorkflowMeta } from "@/lib/workflow/stages";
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
  reason: "control_authority" | "usage_authority" | "agent_runtime" | "agent_runtime_live" | "chat_plan_unclosed" | "still_open" | "not_local" | "leased" | "owner_mismatch";
};

export type StuckFreezePlan = {
  candidates: StuckFreezeCandidate[];
  skipped: SkippedFreeze[];
  totals: { users: number; frozenFen: number; chargeFen: number; releaseFen: number; pendingRuntimeBills: number };
};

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
  if (job.status !== "queued") return false;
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
  controlBillId: string;
  jobUserId: string;
  jobStarted: boolean;
  jobLeased: boolean;
  includeOrphaned: boolean;
  run?: { id: string; status: string; started: boolean; leased: boolean } | null;
}): { candidate?: StuckFreezeCandidate; skipped?: SkippedFreeze } {
  const base = { userId: input.userId, jobId: input.jobId, billId: input.billId, frozenFen: input.frozenFen };
  if (input.userId !== input.jobUserId) return { skipped: { ...base, reason: "owner_mismatch" } };
  if (ownsControlFreeze(input)) return { skipped: { ...base, reason: "control_authority" } };
  if (input.billingAuthority === "usage" || parseWorkflowMeta(input.workflowMetaJson)?.billingAuthority === "usage") {
    // Usage bills have no wallet freeze. The pristine-unknown close is a
    // separate ops script and must not be reached by releasing stuck freezes.
    return { skipped: { ...base, reason: "usage_authority" } };
  }
  if (input.billingAuthority !== "local") return { skipped: { ...base, reason: "not_local" } };
  if (input.jobLeased) return { skipped: { ...base, reason: "leased" } };
  if (input.run || isAgentRuntime(input)) {
    const run = input.run;
    if (!run) return { skipped: { ...base, reason: "agent_runtime" } };
    if (run.leased) return { skipped: { ...base, reason: "agent_runtime_live" } };
    const terminalRun = run.status === "completed" || run.status === "failed" || run.status === "cancelled";
    if (terminalRun) {
      const usage = recordedUsage(input);
      const mode: StuckFreezeMode = run.status === "completed" ? "settle" : "forfeit";
      const actualFen = mode === "settle" ? usage : 0;
      const chargeFen = Math.min(actualFen, input.frozenFen);
      return { candidate: walletCandidate(input, { mode, actualFen, chargeFen, closer: "runtime", runId: run.id, runStatus: run.status, orphaned: false }) };
    }
    const neverStarted = !run.started && run.status === "queued";
    if (!neverStarted) return { skipped: { ...base, reason: "agent_runtime_live" } };
    if (!input.includeOrphaned) return { skipped: { ...base, reason: "chat_plan_unclosed" } };
    return { candidate: walletCandidate(input, { mode: "forfeit", actualFen: 0, chargeFen: 0, closer: "never_started", runId: run.id, runStatus: run.status, orphaned: true }) };
  }

  const terminal = (TERMINAL_JOB_STATUSES as readonly string[]).includes(input.jobStatus);
  const orphaned = !terminal && input.includeOrphaned && !input.jobStarted && !input.externalId && isSkuOrphan({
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

type PlannerRow = Omit<Parameters<typeof classify>[0], "includeOrphaned" | "run"> & {
  runId: string | null;
  runStatus: string | null;
  runStarted: boolean;
  runLeased: boolean;
};

export async function planStuckFreezeRelease(options: { includeOrphaned?: boolean } = {}): Promise<StuckFreezePlan> {
  const rows = readStuckFreezeRows() as PlannerRow[];
  const candidates: StuckFreezeCandidate[] = [];
  const skipped: SkippedFreeze[] = [];
  for (const row of rows) {
    const outcome = classify({
      ...row,
      includeOrphaned: options.includeOrphaned === true,
      run: row.runId
        ? { id: row.runId, status: row.runStatus ?? "", started: row.runStarted, leased: row.runLeased }
        : null,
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
  const { prisma } = await import("@/lib/db");
  const { closeLocalJobBillInTx } = await import("@/lib/billing/plan-confirm-freeze");
  const { closeGrantSql, prepareJobRuntimeClose } = await import("@/lib/agent/runtime/runtime-billing-close-guard");
  const { prepareNeverStartedCancellation } = await import("@/lib/agent/runtime/runtime-never-started-cancel");
  const applied: ApplyResult["applied"] = [];
  const failed: ApplyResult["failed"] = [];
  for (const row of candidates) {
    try {
      const bill = await prisma.$transaction(async (tx) => {
        // Take the same SQLite write lock as the ordinary close path, before
        // reading authority, run state, lease and amount from one snapshot.
        await tx.$executeRaw`UPDATE TaskBill SET id=id WHERE id=${row.billId}`;
        const current = await tx.taskBill.findUniqueOrThrow({ where: { id: row.billId }, include: { job: true } });
        const job = current.job;
        if (current.jobId !== row.jobId || current.userId !== row.userId || job.userId !== current.userId
          || current.billingAuthority !== "local" || ownsControlFreeze({ ...current, workflowMetaJson: job.workflowMetaJson })
          || parseWorkflowMeta(job.workflowMetaJson)?.billingAuthority === "usage") {
          throw new Error("release_stuck_freezes_bill_not_local");
        }
        if (current.status === "settled" || current.status === "forfeit") return current;
        if (current.status !== "running" || current.frozenFen <= 0) throw new Error("freeze_bill_not_running");

        const run = await tx.agentRun.findUnique({ where: { billingJobId: job.id } });
        const fresh = classify({
          ...current,
          nickname: "",
          billId: current.id,
          jobStatus: job.status,
          jobUserId: job.userId,
          pipelineId: job.pipelineId,
          adapter: job.adapter,
          externalId: job.externalId,
          workflowMetaJson: job.workflowMetaJson,
          jobStarted: job.startedAt !== null,
          jobLeased: job.workerLeaseToken !== null || job.workerLeaseUntil !== null,
          includeOrphaned: row.orphaned,
          run: run ? {
            id: run.id, status: run.status, started: run.startedAt !== null,
            leased: run.workerLeaseToken !== null || run.workerLeaseUntil !== null,
          } : null,
        }).candidate;
        if (!fresh || fresh.jobStatus !== row.jobStatus || fresh.closer !== row.closer
          || fresh.orphaned !== row.orphaned || fresh.runId !== row.runId || fresh.runStatus !== row.runStatus
          || fresh.frozenFen !== row.frozenFen || fresh.actualFen !== row.actualFen) {
          throw new Error("freeze_candidate_changed");
        }
        const wallet = await tx.userWallet.findUniqueOrThrow({ where: { userId: current.userId } });
        if (wallet.frozenFen < current.frozenFen) throw new Error("freeze_wallet_balance_mismatch");

        if (fresh.closer !== "wallet") {
          if (!run || run.userId !== current.userId || run.projectId !== job.projectId || run.billingSettledAt) {
            throw new Error("freeze_runtime_owner_mismatch");
          }
          const sql = closeGrantSql(tx);
          if (fresh.closer === "never_started") {
            await prepareNeverStartedCancellation(sql, run.id, current.userId, Date.now());
          }
          const terminalStatus = fresh.closer === "never_started" ? "cancelled" : run.status;
          const intent = await prepareJobRuntimeClose(sql, job.id);
          if (!intent || intent.billId !== current.id || intent.authority !== "local") throw new Error("runtime_close_binding_required");
          const closed = await closeLocalJobBillInTx(tx, {
            billId: current.id, jobId: job.id, actualFen: intent.actualFen, mode: intent.mode, note: intent.reason, runtime: true,
          });
          const terminal = await tx.agentRun.findUniqueOrThrow({ where: { id: run.id } });
          await tx.job.update({ where: { id: job.id }, data: {
            status: terminalStatus, startedAt: terminal.startedAt, endedAt: terminal.endedAt ?? new Date(),
            workflowStage: terminalStatus === "completed" ? "completed" : "check", error: terminal.errorCode ?? "",
          } });
          await tx.agentRun.update({ where: { id: run.id }, data: { billingSettledAt: new Date() } });
          return closed;
        }
        if (fresh.orphaned) {
          await tx.job.update({ where: { id: job.id }, data: {
            status: "failed", endedAt: new Date(), error: "stuck_freeze_released:queued",
          } });
        }
        return closeLocalJobBillInTx(tx, {
          billId: current.id, jobId: job.id, actualFen: fresh.actualFen, mode: fresh.mode,
          note: fresh.mode === "settle" ? "终态任务补结算（按已记录用量）" : "终态任务解冻",
        });
      });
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
