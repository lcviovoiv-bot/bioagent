import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { parseWorkflowMeta } from "@/lib/workflow/stages";
import { closeRuntimeBilling } from "./billing";
import {
  assessPristineUnknownUsageClose,
  PRISTINE_UNKNOWN_USAGE_CANCEL_REASON,
  type UsageCloseVerdict,
} from "./pristine-unknown-usage-eligibility";

export type PlannedUsageClose = UsageCloseVerdict & { alreadySettled?: boolean };
export type AppliedUsageClose = PlannedUsageClose;

/**
 * Ops close for Biomni usage runs that stayed `execution_unknown` with pristine
 * provenance. Dry-run is the caller's default. This does not mark provenance
 * started, does not complete a falseCompletionGuard run, and does not move a wallet.
 */
export async function planPristineUnknownUsageCloses(now = Date.now()): Promise<PlannedUsageClose[]> {
  const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT id FROM AgentRun WHERE billingSettledAt IS NULL AND status='execution_unknown'
     UNION
     SELECT e.runId AS id FROM AgentRunEvent e JOIN AgentRun r ON r.id=e.runId
     WHERE e.type='cancelled' AND e.payloadJson LIKE ? AND r.billingSettledAt IS NULL
     ORDER BY id ASC`,
    `%"reason":"${PRISTINE_UNKNOWN_USAGE_CANCEL_REASON}"%`,
  );
  const seen = new Set<string>();
  const planned: PlannedUsageClose[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    planned.push(await planOne(row.id, now));
  }
  return planned;
}

async function planOne(runId: string, now: number): Promise<PlannedUsageClose> {
  const run = await prisma.agentRun.findUnique({ where: { id: runId }, select: { status: true, billingSettledAt: true } });
  if (!run) return { ok: false, runId, reason: "run_missing" };
  if (run.billingSettledAt || run.status === "cancelled") {
    const settled = await assessPristineUnknownUsageClose(prisma, runId, now, "settled");
    if (settled.ok) return { ok: true, runId: settled.runId, jobId: settled.jobId, billId: settled.billId, userId: settled.userId, alreadySettled: true };
    if (run.status === "cancelled" && !run.billingSettledAt) return assessPristineUnknownUsageClose(prisma, runId, now, "committed");
    return settled;
  }
  return assessPristineUnknownUsageClose(prisma, runId, now, "open");
}

export async function applyPristineUnknownUsageClose(runId: string, now = Date.now()): Promise<AppliedUsageClose> {
  if (a1GateMode() !== "biomni") return { ok: false, runId, reason: "runtime_usage_billing_requires_biomni_gate" };
  const run = await prisma.agentRun.findUnique({ where: { id: runId }, select: { status: true, billingSettledAt: true } });
  if (!run) return { ok: false, runId, reason: "run_missing" };
  if (run.billingSettledAt) {
    await ensureCancelledJob(runId);
    const settled = await assessPristineUnknownUsageClose(prisma, runId, now, "settled");
    if (!settled.ok) return settled;
    return { ok: true, runId: settled.runId, jobId: settled.jobId, billId: settled.billId, userId: settled.userId, alreadySettled: true };
  }
  let rollback: { eventId: string; endedAt: Date } | null = null;
  if (run.status === "execution_unknown") {
    const committed = await commitCancellation(runId, now);
    if (!committed.ok) return { ok: false, runId, reason: committed.reason };
    rollback = committed;
  } else if (run.status === "cancelled") {
    const committed = await assessPristineUnknownUsageClose(prisma, runId, now, "committed");
    if (!committed.ok) return committed;
  } else {
    return { ok: false, runId, reason: "not_execution_unknown" };
  }
  try {
    await closeRuntimeBilling(runId, "cancelled");
  } catch (error) {
    const current = await prisma.agentRun.findUnique({ where: { id: runId }, select: { billingSettledAt: true } });
    if (rollback && !current?.billingSettledAt) await rollbackCancellation(runId, rollback.eventId, rollback.endedAt);
    return { ok: false, runId, reason: error instanceof Error ? error.message : "close_failed" };
  }
  await ensureCancelledJob(runId);
  const settled = await assessPristineUnknownUsageClose(prisma, runId, now, "settled");
  if (!settled.ok) return settled;
  return { ok: true, runId: settled.runId, jobId: settled.jobId, billId: settled.billId, userId: settled.userId, alreadySettled: false };
}

async function commitCancellation(runId: string, now: number): Promise<{ ok: true; eventId: string; endedAt: Date } | { ok: false; reason: string }> {
  try {
    return await prisma.$transaction(async (tx) => {
      if (await tx.$executeRawUnsafe("UPDATE AgentRun SET id=id WHERE id=?", runId) !== 1) return { ok: false, reason: "run_missing" };
      const verdict = await assessPristineUnknownUsageClose(tx, runId, now, "open");
      if (!verdict.ok) return { ok: false, runId, reason: verdict.reason };
      const endedAt = new Date(now);
      const changed = await tx.agentRun.updateMany({
        where: {
          id: runId,
          status: "execution_unknown",
          billingSettledAt: null,
          endedAt: null,
          workerLeaseToken: null,
          workerLeaseUntil: null,
          cancelRequestedAt: { not: null },
        },
        data: { status: "cancelled", endedAt },
      });
      if (changed.count !== 1) return { ok: false, reason: "close_race" };
      const last = await tx.agentRunEvent.findFirst({ where: { runId }, orderBy: { seq: "desc" }, select: { seq: true } });
      const event = await tx.agentRunEvent.create({
        data: {
          id: randomUUID(),
          runId,
          seq: (last?.seq ?? 0) + 1,
          type: "cancelled",
          payloadJson: JSON.stringify({ reason: PRISTINE_UNKNOWN_USAGE_CANCEL_REASON, provenance: "pristine", actualFen: 0 }),
        },
      });
      const marker = await tx.runtimeExecutionProvenance.findUnique({ where: { runId } });
      if (marker?.state !== "pristine") throw new Error("provenance_not_pristine");
      return { ok: true, eventId: event.id, endedAt };
    });
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "close_failed" };
  }
}

async function rollbackCancellation(runId: string, eventId: string, endedAt: Date): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const run = await tx.agentRun.findUnique({ where: { id: runId } });
    if (!run || run.billingSettledAt || run.status !== "cancelled") return;
    const job = run.billingJobId ? await tx.job.findUnique({ where: { id: run.billingJobId }, include: { bill: true } }) : null;
    if (job?.bill && job.bill.status !== "running") return;
    const changed = await tx.agentRun.updateMany({
      where: { id: runId, status: "cancelled", billingSettledAt: null, endedAt },
      data: { status: "execution_unknown", endedAt: null },
    });
    if (changed.count === 1) await tx.agentRunEvent.delete({ where: { id: eventId } });
  });
}

async function ensureCancelledJob(runId: string): Promise<void> {
  const run = await prisma.agentRun.findUnique({ where: { id: runId } });
  if (!run?.billingJobId || run.status !== "cancelled" || !run.billingSettledAt || !run.endedAt) return;
  const job = await prisma.job.findUnique({ where: { id: run.billingJobId }, include: { bill: true } });
  if (!job?.bill || job.bill.status !== "settled" || job.bill.actualFen !== 0) return;
  if (parseWorkflowMeta(job.workflowMetaJson).falseCompletionGuard !== "blocked") return;
  if (job.status === "cancelled" && job.endedAt && job.workflowStage !== "completed") return;
  await prisma.job.update({
    where: { id: job.id },
    data: { status: "cancelled", startedAt: run.startedAt, endedAt: run.endedAt, workflowStage: "check", error: run.errorCode ?? "" },
  });
}
