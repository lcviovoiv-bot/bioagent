import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { digest } from "@/lib/agent/runtime/store";
import { executeApprovedPlan } from "./adapter";
import { assertRuntimeFunded, closeRuntimeBilling, reconcileRuntimeBilling } from "@/lib/agent/runtime/billing";

const LEASE_MS = 60_000;

export type WorkerOptions = { pollMs?: number; once?: boolean; signal?: AbortSignal };

class LeaseLostError extends Error {}
class CancellationRequestedError extends Error {}

/** Claim one approved run. Expired executions are quarantined, never replayed. */
export async function workOneAgentRun(): Promise<boolean> {
  await reconcileRuntimeBilling();
  const now = new Date();
  const candidate = await prisma.agentRun.findFirst({
    where: { OR: [
      { status: "queued", cancelRequestedAt: null },
      { status: "running", workerLeaseUntil: { lte: now } },
      { status: "cancelling", workerLeaseUntil: { lte: now } },
    ] },
    orderBy: { createdAt: "asc" },
  });
  if (!candidate) return false;
  if (candidate.status !== "queued") {
    // We cannot know whether a remote A1 process survived its caller's lease.
    // Keep the bill and concurrency reservation open for explicit reconciliation.
    const changed = await prisma.$transaction(async (tx) => {
      const quarantined = await tx.agentRun.updateMany({
        where: { id: candidate.id, status: candidate.status, workerLeaseUntil: { lte: now } },
        data: { status: "execution_unknown", errorCode: "execution_outcome_unknown", workerLeaseToken: null, workerLeaseUntil: null },
      });
      if (quarantined.count === 1) await appendEventTx(tx, candidate.id, "execution_outcome_unknown", { reason: "worker_lease_expired" });
      return quarantined.count;
    });
    return changed === 1;
  }

  const leaseToken = randomUUID();
  const claimed = await prisma.agentRun.updateMany({
    where: { id: candidate.id, status: "queued", cancelRequestedAt: null },
    data: { status: "running", workerLeaseToken: leaseToken, workerLeaseUntil: new Date(Date.now() + LEASE_MS), attempt: { increment: 1 }, startedAt: candidate.startedAt ?? now },
  });
  if (claimed.count !== 1) return false;
  try {
    await withLease(candidate.id, leaseToken, async (tx) => appendEventTx(tx, candidate.id, "worker_started", { attempt: candidate.attempt + 1 }));
  } catch (error) {
    if (error instanceof LeaseLostError) return false;
    if (error instanceof CancellationRequestedError) return finalizeCancelled(candidate.id, leaseToken);
    throw error;
  }

  const revision = candidate.approvedPlanRevisionId
    ? await prisma.agentPlanRevision.findFirst({ where: { id: candidate.approvedPlanRevisionId, runId: candidate.id, status: "approved" } })
    : null;
  if (!revision) return failPreStart(candidate.id, leaseToken, "approved_revision_missing");
  const project = await prisma.project.findFirst({ where: { id: candidate.projectId, userId: candidate.userId }, select: { id: true } });
  if (!project) return failPreStart(candidate.id, leaseToken, "project_ownership_changed");
  let plan: Record<string, unknown>;
  try { plan = JSON.parse(revision.planJson) as Record<string, unknown>; }
  catch { return failPreStart(candidate.id, leaseToken, "approved_plan_invalid"); }
  let budget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number };
  try { budget = JSON.parse(revision.budgetJson) as typeof budget; }
  catch { return failPreStart(candidate.id, leaseToken, "approved_budget_invalid"); }

  const controller = new AbortController();
  const beforeStart = await prisma.agentRun.findFirst({ where: { id: candidate.id }, select: { cancelRequestedAt: true, status: true, workerLeaseToken: true } });
  if (beforeStart?.workerLeaseToken !== leaseToken) return false;
  if (beforeStart.cancelRequestedAt || beforeStart.status === "cancelling") return finalizeCancelled(candidate.id, leaseToken);

  let activeInvocation: string | null = null;
  let invocationIndex = 0;
  let executionStarted = false;
  const heartbeat = setInterval(() => { void heartbeatRun(candidate.id, leaseToken, controller); }, 15_000);
  try {
    const billingJob = await assertRuntimeFunded(candidate.id);
    await withLease(candidate.id, leaseToken, async (tx) => {
      await tx.job.update({ where: { id: billingJob.id }, data: { status: "running", startedAt: candidate.startedAt ?? now } });
      await appendEventTx(tx, candidate.id, "worker_observation", { adapter: "configured-boundary-check", state: "starting" });
    });
    executionStarted = true;
    const result = await executeApprovedPlan({
      runId: candidate.id, inputHash: candidate.inputHash, revision: revision.revision,
      budget, plan, userId: candidate.userId, projectId: candidate.projectId, signal: controller.signal,
      onEvent: async (type, payload) => {
        await withLease(candidate.id, leaseToken, async (tx) => {
          if (type === "tool_start" && payload && typeof payload === "object") {
            const row = payload as { toolName?: string };
            const params = plan.params && typeof plan.params === "object" ? plan.params as Record<string, unknown> : {};
            const args = plan.biomniArgs ?? params.biomniArgs ?? {};
            const callId = `r${revision.revision}-tool${++invocationIndex}`;
            activeInvocation = callId;
            await tx.agentToolInvocation.create({ data: { id: randomUUID(), runId: candidate.id, callId, toolName: row.toolName || "unknown", argsDigest: digest(args), status: "started" } });
          }
          if (type === "tool_result" && activeInvocation) {
            await tx.agentToolInvocation.updateMany({ where: { runId: candidate.id, callId: activeInvocation, status: "started" }, data: { status: "completed", resultJson: JSON.stringify(payload), endedAt: new Date() } });
          }
          await appendEventTx(tx, candidate.id, type, payload);
        });
      },
    });

    const finalized = await finalizeExecution(candidate.id, leaseToken, candidate.userId, candidate.projectId, result);
    if (finalized === "lost") return false;
    await closeRuntimeBilling(candidate.id, finalized === "completed" ? "completed" : "cancelled");
    return true;
  } catch (error) {
    const current = await prisma.agentRun.findFirst({ where: { id: candidate.id }, select: { cancelRequestedAt: true, status: true, workerLeaseToken: true } });
    // A stale worker must have no authority over events, invocations, artifacts, or funds.
    if (current?.workerLeaseToken !== leaseToken) return false;
    if (current.cancelRequestedAt || current.status === "cancelling") {
      if (executionStarted && !isConfirmedPreExecutionFailure(error)) {
        await markExecutionUnknown(candidate.id, leaseToken);
        return true;
      }
      return finalizeCancelled(candidate.id, leaseToken);
    }
    if (executionStarted && error instanceof Error && error.message === "a1_execution_outcome_unknown") {
      await markExecutionUnknown(candidate.id, leaseToken);
      return true;
    }
    const code = error instanceof Error ? error.message.slice(0, 120) : "worker_execution_failed";
    if (error instanceof LeaseLostError || error instanceof CancellationRequestedError) return false;
    return failRun(candidate.id, leaseToken, code);
  } finally {
    clearInterval(heartbeat);
  }
}

function isConfirmedPreExecutionFailure(error: unknown) {
  return error instanceof Error && ["a1_adapter_unconfigured", "a1_adapter_requires_https", "tool_not_runnable_in_process"].includes(error.message);
}

async function withLease<T>(runId: string, leaseToken: string, action: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.agentRun.findFirst({ where: { id: runId }, select: { workerLeaseToken: true, status: true, cancelRequestedAt: true } });
    if (current?.workerLeaseToken !== leaseToken) throw new LeaseLostError("worker_lease_lost");
    if (current.status !== "running" || current.cancelRequestedAt) throw new CancellationRequestedError("worker_cancellation_requested");
    return action(tx);
  });
}

async function appendEventTx(tx: Prisma.TransactionClient, runId: string, type: string, payload: unknown) {
  const last = await tx.agentRunEvent.findFirst({ where: { runId }, orderBy: { seq: "desc" }, select: { seq: true } });
  return tx.agentRunEvent.create({ data: { id: randomUUID(), runId, seq: (last?.seq ?? 0) + 1, type, payloadJson: JSON.stringify(payload ?? {}) } });
}

async function heartbeatRun(runId: string, leaseToken: string, controller: AbortController) {
  const result = await prisma.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: "running", cancelRequestedAt: null }, data: { workerLeaseUntil: new Date(Date.now() + LEASE_MS) } }).catch(() => ({ count: 0 }));
  if (!result.count) controller.abort();
}

async function finalizeExecution(runId: string, leaseToken: string, userId: string, projectId: string, result: { text: string; artifacts?: Array<{ name: string; uri: string; mediaType?: string; sizeBytes?: number; sha256: string; metadata?: unknown }> }): Promise<"completed" | "cancelled" | "lost"> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.agentRun.findFirst({ where: { id: runId }, select: { workerLeaseToken: true, status: true, cancelRequestedAt: true } });
    if (current?.workerLeaseToken !== leaseToken) return "lost";
    const cancelled = Boolean(current.cancelRequestedAt) || current.status === "cancelling";
    const status = cancelled ? "cancelled" : "completed";
    const changed = await tx.agentRun.updateMany({
      where: { id: runId, workerLeaseToken: leaseToken, status: current.status, ...(cancelled ? {} : { cancelRequestedAt: null }) },
      data: { status, endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null },
    });
    if (changed.count !== 1) return "lost";
    if (cancelled) {
      await tx.agentToolInvocation.updateMany({ where: { runId, status: "started" }, data: { status: "cancelled", errorCode: "cancelled", endedAt: new Date() } });
      await appendEventTx(tx, runId, "cancelled", { reason: "user_request" });
      return "cancelled";
    }
    for (const artifact of result.artifacts ?? []) {
      await tx.agentArtifact.create({ data: { id: randomUUID(), runId, ownerUserId: userId, projectId, name: artifact.name, uri: artifact.uri, mediaType: artifact.mediaType || "application/octet-stream", sizeBytes: BigInt(artifact.sizeBytes ?? 0), sha256: artifact.sha256, metadataJson: JSON.stringify(artifact.metadata ?? {}) } });
      await appendEventTx(tx, runId, "artifact", { name: artifact.name, mediaType: artifact.mediaType, sizeBytes: artifact.sizeBytes, sha256: artifact.sha256 });
    }
    await appendEventTx(tx, runId, "completed", { text: result.text });
    return "completed";
  });
}

async function finalizeCancelled(runId: string, leaseToken: string): Promise<boolean> {
  const changed = await prisma.$transaction(async (tx) => {
    const result = await tx.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: { in: ["running", "cancelling"] } }, data: { status: "cancelled", endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } });
    if (result.count !== 1) return 0;
    await tx.agentToolInvocation.updateMany({ where: { runId, status: "started" }, data: { status: "cancelled", errorCode: "cancelled", endedAt: new Date() } });
    await appendEventTx(tx, runId, "cancelled", { reason: "user_request" });
    return result.count;
  });
  if (changed === 1) await closeRuntimeBilling(runId, "cancelled");
  return changed === 1;
}

async function markExecutionUnknown(runId: string, leaseToken: string) {
  await prisma.$transaction(async (tx) => {
    const changed = await tx.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: { in: ["running", "cancelling"] } }, data: { status: "execution_unknown", errorCode: "execution_outcome_unknown", workerLeaseToken: null, workerLeaseUntil: null } });
    if (changed.count === 1) await appendEventTx(tx, runId, "execution_outcome_unknown", { reason: "cancellation_not_confirmed" });
  });
}

async function failRun(runId: string, leaseToken: string, errorCode: string): Promise<boolean> {
  const changed = await prisma.$transaction(async (tx) => {
    const result = await tx.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: "running", cancelRequestedAt: null }, data: { status: "failed", errorCode, endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } });
    if (result.count !== 1) return 0;
    await tx.agentToolInvocation.updateMany({ where: { runId, status: "started" }, data: { status: "failed", errorCode, endedAt: new Date() } });
    await appendEventTx(tx, runId, "failed", { errorCode });
    return result.count;
  });
  if (changed === 1) await closeRuntimeBilling(runId, "failed");
  return changed === 1;
}

async function failPreStart(runId: string, leaseToken: string, errorCode: string) {
  const current = await prisma.agentRun.findFirst({ where: { id: runId }, select: { workerLeaseToken: true, cancelRequestedAt: true, status: true } });
  if (current?.workerLeaseToken !== leaseToken) return false;
  if (current.cancelRequestedAt || current.status === "cancelling") return finalizeCancelled(runId, leaseToken);
  return failRun(runId, leaseToken, errorCode);
}

export async function runAgentWorker(options: WorkerOptions = {}) {
  const pollMs = Math.max(250, options.pollMs ?? 1000);
  do {
    const worked = await workOneAgentRun();
    if (options.once) return worked;
    if (!worked) await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, pollMs);
      const onAbort = () => { clearTimeout(timer); resolve(); };
      options.signal?.addEventListener("abort", onAbort, { once: true });
      if (options.signal?.aborted) onAbort();
      if (options.signal) timer.unref?.();
    });
  } while (!options.signal?.aborted);
  return false;
}
