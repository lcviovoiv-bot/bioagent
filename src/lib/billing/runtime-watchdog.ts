import { assertGrantSchemaReady } from "@/lib/agent/runtime/a1-execution-grant-schema";
import { prismaGrantDatabase } from "@/lib/agent/runtime/a1-execution-grant-store";
import type { GrantDatabase } from "@/lib/agent/runtime/a1-execution-grant-store";

/** A runtime cancellation is an intent only; it never closes a bill. */
export async function runtimeWatchdogIntent(db: GrantDatabase, jobId: string, requestCancel: boolean): Promise<"ordinary"|"pending"|"blocked"> {
  return db.transaction(async tx => {
    // Take the writer lock before reading binding or grant state.
    if (await tx.execute("UPDATE Job SET id=id WHERE id=?",jobId) !== 1) return "blocked";
    const [job] = await tx.query<{id:string;userId:string;projectId:string;planId:string|null;adapter:string;externalId:string|null;workflowMetaJson:string}>("SELECT id,userId,projectId,planId,adapter,externalId,workflowMetaJson FROM Job WHERE id=?",jobId);
    const runs = await tx.query<{id:string;userId:string;projectId:string;planId:string|null}>("SELECT id,userId,projectId,planId FROM AgentRun WHERE billingJobId=?",jobId);
    // The Prisma model has a unique index, but reject drifted schemas too.
    if (!job || runs.length > 1 || typeof job.externalId !== "string") return "blocked";
    const run = runs[0];
    // Hints only make the decision more conservative; they never establish binding.
    let hinted = job.adapter === "agent-runtime" || job.externalId.startsWith("agent-runtime:");
    try { hinted ||= !!JSON.parse(job.workflowMetaJson || "{}").agentRuntimeRunId; } catch { return "blocked"; }
    if (!run && !hinted) return "ordinary";
    if (!run || job.adapter !== "agent-runtime" || job.externalId !== `agent-runtime:${run.id}` || run.userId !== job.userId || run.projectId !== job.projectId || run.planId !== job.planId) return "blocked";
    if (requestCancel) {
      const now=Date.now();
      await tx.execute(`UPDATE AgentRun SET cancelRequestedAt=COALESCE(cancelRequestedAt,?), status=CASE WHEN status IN ('completed','failed','cancelled','execution_unknown','funding_unknown') THEN status ELSE 'cancelling' END WHERE id=? AND billingJobId=?`,now,run.id,jobId);
      try { await assertGrantSchemaReady(tx); } catch { return "blocked"; }
      await tx.execute("UPDATE AgentExecutionGrant SET state='terminal',terminalReason='cancelled_before_claim' WHERE runId=? AND state='issued'",run.id);
      await tx.execute("UPDATE AgentExecutionGrant SET cancelPending=1 WHERE runId=? AND state IN ('claimed','unknown')",run.id);
    }
    return "pending";
  });
}
export function runtimeWatchdogDatabase(client: Parameters<typeof prismaGrantDatabase>[0]): GrantDatabase { return prismaGrantDatabase(client); }
