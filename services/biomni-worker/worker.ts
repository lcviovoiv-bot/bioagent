import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { appendRunEvent, digest } from "@/lib/agent/runtime/store";
import { executeApprovedPlan } from "./adapter";
import { assertRuntimeFunded, closeRuntimeBilling } from "@/lib/agent/runtime/billing";

const LEASE_MS = 60_000;

export type WorkerOptions = { pollMs?: number; once?: boolean; signal?: AbortSignal };

/** Claim one approved run, recover expired leases, and execute through the adapter boundary. */
export async function workOneAgentRun(): Promise<boolean> {
  const now = new Date();
  const candidate = await prisma.agentRun.findFirst({
    where: { cancelRequestedAt: null, OR: [{ status: "queued" }, { status: "running", workerLeaseUntil: { lte: now } }] },
    orderBy: { createdAt: "asc" },
  });
  if (!candidate) return false;
  const leaseToken = randomUUID();
  const recovered = candidate.status === "running";
  const claimed = await prisma.agentRun.updateMany({
    where: recovered
      ? { id: candidate.id, status: "running", workerLeaseUntil: { lte: now }, cancelRequestedAt: null }
      : { id: candidate.id, status: "queued", cancelRequestedAt: null },
    data: { status: "running", workerLeaseToken: leaseToken, workerLeaseUntil: new Date(Date.now() + LEASE_MS), attempt: { increment: 1 }, startedAt: candidate.startedAt ?? now },
  });
  if (claimed.count !== 1) return false;
  await appendRunEvent(candidate.id, recovered ? "worker_recovered" : "worker_started", { attempt: candidate.attempt + 1 });

  const revision = candidate.approvedPlanRevisionId
    ? await prisma.agentPlanRevision.findFirst({ where: { id: candidate.approvedPlanRevisionId, runId: candidate.id, status: "approved" } })
    : null;
  if (!revision) return failRun(candidate.id, leaseToken, "approved_revision_missing");
  const project = await prisma.project.findFirst({ where: { id: candidate.projectId, userId: candidate.userId }, select: { id: true } });
  if (!project) return failRun(candidate.id, leaseToken, "project_ownership_changed");
  let plan: Record<string, unknown>;
  try { plan = JSON.parse(revision.planJson) as Record<string, unknown>; }
  catch { return failRun(candidate.id, leaseToken, "approved_plan_invalid"); }
  let budget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number };
  try { budget = JSON.parse(revision.budgetJson) as typeof budget; }
  catch { return failRun(candidate.id, leaseToken, "approved_budget_invalid"); }

  const controller = new AbortController();
  const beforeStart = await prisma.agentRun.findFirst({ where: { id: candidate.id }, select: { cancelRequestedAt: true, status: true, workerLeaseToken: true } });
  if (beforeStart?.cancelRequestedAt || beforeStart?.status === "cancelling") {
    await prisma.agentRun.updateMany({ where: { id: candidate.id, workerLeaseToken: leaseToken }, data: { status: "cancelled", endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } });
    await appendRunEvent(candidate.id, "cancelled", { reason: "user_request" });
    return true;
  }
  if (beforeStart?.workerLeaseToken !== leaseToken) return false;
  let activeInvocation: string | null = null;
  const heartbeat = setInterval(() => { void heartbeatRun(candidate.id, leaseToken, controller); }, 15_000);
  try {
    const billingJob = await assertRuntimeFunded(candidate.id);
    await prisma.job.update({ where: { id: billingJob.id }, data: { status: "running", startedAt: candidate.startedAt ?? now } });
    await appendRunEvent(candidate.id, "worker_observation", { adapter: "configured-boundary-check", state: "starting" });
    const result = await executeApprovedPlan({
      runId: candidate.id, inputHash: candidate.inputHash, revision: revision.revision,
      budget, plan, userId: candidate.userId, projectId: candidate.projectId, signal: controller.signal,
      onEvent: async (type, payload) => {
        if (type === "tool_start" && payload && typeof payload === "object") {
          const row = payload as { toolName?: string };
          const params = plan.params && typeof plan.params === "object" ? plan.params as Record<string, unknown> : {};
          const args = plan.biomniArgs ?? params.biomniArgs ?? {};
          const callId = `r${revision.revision}-tool1`;
          activeInvocation = callId;
          await prisma.agentToolInvocation.create({ data: { id: randomUUID(), runId: candidate.id, callId, toolName: row.toolName || "unknown", argsDigest: digest(args), status: "started" } });
        }
        if (type === "tool_result" && activeInvocation) {
          await prisma.agentToolInvocation.updateMany({ where: { runId: candidate.id, callId: activeInvocation, status: "started" }, data: { status: "completed", resultJson: JSON.stringify(payload), endedAt: new Date() } });
        }
        await appendRunEvent(candidate.id, type, payload);
      },
    });
    const live = await prisma.agentRun.findFirst({ where: { id: candidate.id }, select: { cancelRequestedAt: true, status: true, workerLeaseToken: true } });
    if (live?.cancelRequestedAt || live?.status === "cancelling" || live?.workerLeaseToken !== leaseToken) {
      await prisma.agentRun.updateMany({ where: { id: candidate.id, workerLeaseToken: leaseToken }, data: { status: "cancelled", endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } });
      await prisma.agentToolInvocation.updateMany({ where: { runId: candidate.id, status: "started" }, data: { status: "cancelled", errorCode: "cancelled", endedAt: new Date() } });
      await appendRunEvent(candidate.id, "cancelled", { reason: "user_request" });
      await closeRuntimeBilling(candidate.id, "cancelled");
      return true;
    }
    for (const artifact of result.artifacts ?? []) {
      await prisma.agentArtifact.create({ data: { id: randomUUID(), runId: candidate.id, ownerUserId: candidate.userId, projectId: candidate.projectId, name: artifact.name, uri: artifact.uri, mediaType: artifact.mediaType || "application/octet-stream", sizeBytes: BigInt(artifact.sizeBytes ?? 0), sha256: artifact.sha256, metadataJson: JSON.stringify(artifact.metadata ?? {}) } });
      await appendRunEvent(candidate.id, "artifact", { name: artifact.name, mediaType: artifact.mediaType, sizeBytes: artifact.sizeBytes, sha256: artifact.sha256 });
    }
    const changed = await prisma.agentRun.updateMany({ where: { id: candidate.id, workerLeaseToken: leaseToken, status: "running" }, data: { status: "completed", endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } });
    if (changed.count === 1) await appendRunEvent(candidate.id, "completed", { text: result.text });
    if (changed.count === 1) await closeRuntimeBilling(candidate.id, "completed");
    return true;
  } catch (error) {
    const current = await prisma.agentRun.findFirst({ where: { id: candidate.id }, select: { cancelRequestedAt: true, status: true } });
    if (current?.cancelRequestedAt || current?.status === "cancelling") {
      await prisma.agentToolInvocation.updateMany({ where: { runId: candidate.id, status: "started" }, data: { status: "cancelled", errorCode: "cancelled", endedAt: new Date() } });
      await prisma.agentRun.updateMany({ where: { id: candidate.id, workerLeaseToken: leaseToken }, data: { status: "cancelled", endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } });
      await appendRunEvent(candidate.id, "cancelled", { reason: "user_request" });
      await closeRuntimeBilling(candidate.id, "cancelled");
      return true;
    }
    const code = error instanceof Error ? error.message.slice(0, 120) : "worker_execution_failed";
    await prisma.agentToolInvocation.updateMany({ where: { runId: candidate.id, status: "started" }, data: { status: "failed", errorCode: code, endedAt: new Date() } });
    return failRun(candidate.id, leaseToken, code);
  } finally {
    clearInterval(heartbeat);
  }
}

async function heartbeatRun(runId: string, leaseToken: string, controller: AbortController) {
  const result = await prisma.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: "running", cancelRequestedAt: null }, data: { workerLeaseUntil: new Date(Date.now() + LEASE_MS) } }).catch(() => ({ count: 0 }));
  if (!result.count) controller.abort();
}

async function failRun(runId: string, leaseToken: string, errorCode: string): Promise<boolean> {
  const changed = await prisma.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken }, data: { status: "failed", errorCode, endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } });
  if (changed.count === 1) await appendRunEvent(runId, "failed", { errorCode });
  if (changed.count === 1) await closeRuntimeBilling(runId, "failed");
  return changed.count === 1;
}

export async function runAgentWorker(options: WorkerOptions = {}) {
  const pollMs = Math.max(250, options.pollMs ?? 1000);
  do {
    const worked = await workOneAgentRun();
    if (options.once) return worked;
    if (!worked) await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, pollMs);
      options.signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  } while (!options.signal?.aborted);
  return false;
}
