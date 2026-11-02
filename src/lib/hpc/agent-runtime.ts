import {closeNoFundsQuota} from "@/lib/agent/runtime/runtime-no-funds-quota-close";
import { prepareNeverStartedCancellation } from "@/lib/agent/runtime/runtime-never-started-cancel";
import { closeGrantSql } from "@/lib/agent/runtime/runtime-billing-close-guard";
import { prisma } from "@/lib/db";
import { closeRuntimeBilling } from "@/lib/agent/runtime/billing";
import { appendRunEvent, RUN_TERMINAL } from "@/lib/agent/runtime/store";
import type { HpcAdapter, JobStatus } from "./types";

export const agentRuntimeAdapter: HpcAdapter = {
  name: "agent-runtime",
  async submit() { throw new Error("runtime_requires_versioned_approval"); },
  async status(externalId) {
    if (!externalId.startsWith("agent-runtime:")) throw new Error("invalid_runtime_id");
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: externalId.slice("agent-runtime:".length) } });
    const status: JobStatus = ["completed", "failed", "cancelled"].includes(run.status)
      ? run.status as JobStatus
      : ["running", "cancelling", "execution_unknown", "funding_unknown"].includes(run.status) ? "running" : "queued";
    return { externalId, status, elapsedSec: run.startedAt ? Math.max(0, Math.ceil(((run.endedAt ?? new Date()).getTime() - run.startedAt.getTime()) / 1000)) : 0, logTail: run.errorCode ?? "" };
  },
  async cancel(externalId) {
    if (!externalId.startsWith("agent-runtime:")) throw new Error("invalid_runtime_id");
    const id = externalId.slice("agent-runtime:".length);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const run = await prisma.agentRun.findUniqueOrThrow({ where: { id } });
      if (RUN_TERMINAL.has(run.status)) return;
      if (["queued","approving","cancelling"].includes(run.status)) {
        try { await prisma.$transaction(tx => closeNoFundsQuota(tx,id,run.userId,Date.now())); return; }
        catch { /* Preserve the existing pending/normal cancellation path. */ }
      }
      if (run.status === "queued") {
        try { await prisma.$transaction(tx => prepareNeverStartedCancellation(closeGrantSql(tx),id,run.userId,Date.now())); }
        catch (error) {
          const code=error instanceof Error && /^never_started_[a-z_]+$/.test(error.message) ? error.message : "never_started_unconfirmed";
          const pending=await prisma.agentRun.updateMany({where:{id,status:"queued",cancelRequestedAt:run.cancelRequestedAt},data:{cancelRequestedAt:run.cancelRequestedAt ?? new Date(),errorCode:code}});
          if(!pending.count) continue;
          return;
        }
        try { await closeRuntimeBilling(id,"cancelled"); } catch { /* durable intent is retried later */ }
        return;
      }
      const immediate = run.status === "waiting_for_approval";
      const outcomeUnknown = run.status === "execution_unknown" || run.status === "funding_unknown";
      const now = new Date();
      const changed = await prisma.agentRun.updateMany({
        where: { id, status: run.status, cancelRequestedAt: run.cancelRequestedAt, workerLeaseToken: run.workerLeaseToken },
        data: {
          status: immediate ? "cancelled" : outcomeUnknown ? run.status : "cancelling",
          cancelRequestedAt: run.cancelRequestedAt ?? now,
          // Preserve the active lease while execution is stopping. The owner
          // must observe cancellation and close the bill after it exits.
          ...(immediate ? { endedAt: now, workerLeaseToken: null, workerLeaseUntil: null } : {}),
        },
      });
      if (changed.count !== 1) continue;
      await appendRunEvent(id, "cancel_requested", { immediate, source: "hpc_adapter" });
      if (immediate) {
        await appendRunEvent(id, "cancelled", { reason: "user_request", source: "hpc_adapter" });
        await prisma.agentPlanRevision.updateMany({ where: { runId: id, status: "awaiting_approval" }, data: { status: "cancelled" } });
        await closeRuntimeBilling(id, "cancelled");
      }
      return;
    }
    throw new Error("runtime_cancel_race_retry");
  },
};
