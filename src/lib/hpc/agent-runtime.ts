import { prisma } from "@/lib/db";
import { closeRuntimeBilling } from "@/lib/agent/runtime/billing";
import type { HpcAdapter, JobStatus } from "./types";

export const agentRuntimeAdapter: HpcAdapter = {
  name: "agent-runtime",
  async submit() { throw new Error("runtime_requires_versioned_approval"); },
  async status(externalId) {
    if (!externalId.startsWith("agent-runtime:")) throw new Error("invalid_runtime_id");
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: externalId.slice("agent-runtime:".length) } });
    const status: JobStatus = ["completed", "failed", "cancelled"].includes(run.status) ? run.status as JobStatus : run.status === "running" || run.status === "cancelling" ? "running" : "queued";
    return { externalId, status, elapsedSec: run.startedAt ? Math.max(0, Math.ceil(((run.endedAt ?? new Date()).getTime() - run.startedAt.getTime()) / 1000)) : 0, logTail: run.errorCode ?? "" };
  },
  async cancel(externalId) {
    if (!externalId.startsWith("agent-runtime:")) throw new Error("invalid_runtime_id");
    const id = externalId.slice("agent-runtime:".length);
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id } });
    if (["completed", "failed", "cancelled"].includes(run.status)) return;
    const immediate = run.status === "queued" || run.status === "waiting_for_approval";
    const changed = await prisma.agentRun.updateMany({ where: { id, status: run.status }, data: { status: immediate ? "cancelled" : "cancelling", cancelRequestedAt: new Date(), ...(immediate ? { endedAt: new Date() } : {}) } });
    if (changed.count === 1 && immediate) await closeRuntimeBilling(id, "cancelled");
  },
};
