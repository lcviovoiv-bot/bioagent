import { prisma } from "@/lib/db";
import { forfeitBill, settleBill } from "@/lib/billing/wallet";
import { walletAuthority } from "@/lib/control/wallet-authority";

/**
 * Release Prisma-wallet freezes left behind by the SKU orchestration track.
 *
 * That track marked Job rows completed or failed without settleBill / forfeitBill,
 * so UserWallet.frozenFen stayed incremented. Cancel was the only path that
 * released the hold. This module closes those bills with the same primitives:
 *
 *   completed → settleBill. Charge is min(recorded usage, frozen); the rest
 *               returns to available. Recorded usage is computeFen + tokenFen.
 *               A pipeline price is not invented: the orchestration path never
 *               wrote one.
 *   failed, cancelled, paused_forfeit, abandoned → forfeitBill with actual 0,
 *               which returns the whole freeze.
 *
 * Bills the Go control plane owns (`billingAuthority=control`) and Biomni usage
 * bills (`usage`, frozenFen 0) are skipped. Agent-runtime bills are skipped too:
 * their close protocol is not this ledger helper.
 *
 * Dry-run only reads. Apply is idempotent: a bill already settled or forfeited
 * is not selected again, and settleBill / forfeitBill no-op if a retry races.
 */

export const TERMINAL_JOB_STATUSES = [
  "completed",
  "failed",
  "cancelled",
  "paused_forfeit",
  "abandoned",
] as const;

export type StuckFreezeMode = "settle" | "forfeit";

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
  /** What settle/forfeit will keep. min(actual, frozen). */
  chargeFen: number;
  /** What returns to availableFen. */
  releaseFen: number;
  orphaned: boolean;
};

export type SkippedFreeze = {
  userId: string;
  jobId: string;
  billId: string;
  frozenFen: number;
  reason: "control_authority" | "usage_authority" | "agent_runtime" | "still_open" | "not_local";
};

export type StuckFreezePlan = {
  candidates: StuckFreezeCandidate[];
  skipped: SkippedFreeze[];
  totals: { users: number; frozenFen: number; chargeFen: number; releaseFen: number };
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
}): { candidate?: StuckFreezeCandidate; skipped?: SkippedFreeze } {
  const base = { userId: input.userId, jobId: input.jobId, billId: input.billId, frozenFen: input.frozenFen };
  if (input.billingAuthority === "control") return { skipped: { ...base, reason: "control_authority" } };
  if (input.billingAuthority === "usage") return { skipped: { ...base, reason: "usage_authority" } };
  if (input.billingAuthority !== "local" && input.billingAuthority !== "") {
    return { skipped: { ...base, reason: "not_local" } };
  }
  if (isAgentRuntime(input)) return { skipped: { ...base, reason: "agent_runtime" } };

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
  return {
    candidate: {
      userId: input.userId,
      nickname: input.nickname,
      jobId: input.jobId,
      jobStatus: input.jobStatus,
      pipelineId: input.pipelineId,
      adapter: input.adapter,
      billId: input.billId,
      frozenFen: input.frozenFen,
      recordedUsageFen: usage,
      actualFen,
      mode,
      chargeFen,
      releaseFen: input.frozenFen - chargeFen,
      orphaned,
    },
  };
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
      chargeFen: candidates.reduce((sum, row) => sum + row.chargeFen, 0),
      releaseFen: candidates.reduce((sum, row) => sum + row.releaseFen, 0),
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
      const note = row.orphaned
        ? "SKU 轨道已停用，解冻遗留冻结"
        : row.mode === "settle"
          ? "终态任务补结算（按已记录用量）"
          : "终态任务解冻";
      if (row.mode === "forfeit") {
        await forfeitBill({ billId: row.billId, actualFen: row.actualFen, note });
      } else {
        await settleBill({ billId: row.billId, actualFen: row.actualFen, note });
      }
      if (row.orphaned) {
        await prisma.job.updateMany({
          where: { id: row.jobId, status: { notIn: [...TERMINAL_JOB_STATUSES] } },
          data: {
            status: "failed",
            endedAt: new Date(),
            error: row.jobStatus ? `stuck_freeze_released:${row.jobStatus}` : "stuck_freeze_released",
          },
        });
      }
      applied.push({
        jobId: row.jobId,
        billId: row.billId,
        mode: row.mode,
        chargeFen: row.chargeFen,
        releaseFen: row.releaseFen,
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
