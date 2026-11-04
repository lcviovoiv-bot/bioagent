import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { closeRuntimeBilling } from "./billing";
import { settleRuntimeUsage } from "./settle-usage";

type TerminalStatus = "completed" | "failed" | "cancelled";
const SAFE_REASONS = new Set([
  "close_evidence_missing", "close_schema_not_ready", "execution_active_or_unknown",
  "runtime_control_close_adapter_required", "runtime_control_funding_outcome_unknown",
]);

/** Actual usage is measured upstream and persisted on the run; an absent meter
 * is zero, never an invented estimate. */
function actualFenOf(consumedJson: string | null): number {
  try {
    const parsed = JSON.parse(consumedJson || "{}") as { actualFen?: unknown };
    const value = parsed && typeof parsed === "object" ? parsed.actualFen : undefined;
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
}

function organizationIdOf(workflowMetaJson: string | null): string | undefined {
  try {
    const parsed = JSON.parse(workflowMetaJson || "{}") as { organizationId?: unknown };
    return typeof parsed?.organizationId === "string" && parsed.organizationId ? parsed.organizationId : undefined;
  } catch {
    return undefined;
  }
}

/** Biomni gate: no wallet freeze, so settle the local bill and organization
 * window instead of the frozen wallet close. Retried calls are idempotent. */
async function settleBiomniTerminal(runId: string, status: TerminalStatus): Promise<void> {
  const run = await prisma.agentRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== status) return;
  const jobId = run.billingJobId ?? `ar_${runId}`;
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) return;
  await settleRuntimeUsage({
    runId, jobId,
    actualFen: actualFenOf(run.consumedJson),
    organizationId: organizationIdOf(job.workflowMetaJson),
  });
}

/** Only after the caller has committed execution's terminal state. This does not
 * report financial success: the durable terminal row remains the retry outbox. */
export async function attemptTerminalBillingClose(runId: string, status: TerminalStatus): Promise<void> {
  try {
    if (a1GateMode() === "biomni") {
      await settleBiomniTerminal(runId, status);
      return;
    }
    await closeRuntimeBilling(runId, status);
  } catch (error) {
    const reason = error instanceof Error && SAFE_REASONS.has(error.message)
      ? error.message : "settlement_unconfirmed";
    try {
      await prisma.$transaction(async tx => {
        // Serialize with settlement and other observers. Never reset settledAt:
        // the financial transaction or another reconciler may have succeeded.
        const changed = await tx.$executeRawUnsafe(
          "UPDATE AgentRun SET id=id WHERE id=? AND status=? AND billingSettledAt IS NULL",
          runId, status,
        );
        if (changed !== 1) return;
        if (await tx.agentRunEvent.findFirst({ where: { runId, type: "billing_close_pending" }, select: { id: true } })) return;
        const last = await tx.agentRunEvent.findFirst({ where: { runId }, orderBy: { seq: "desc" }, select: { seq: true } });
        await tx.agentRunEvent.create({ data: {
          id: randomUUID(), runId, seq: (last?.seq ?? 0) + 1, type: "billing_close_pending",
          payloadJson: JSON.stringify({ reason, retry: "terminal_billing_reconciler" }),
        } });
      });
    } catch {
      // Observability failure must not terminate the worker after execution
      // committed. The existing unsettled terminal row still drives recovery.
    }
  }
}
