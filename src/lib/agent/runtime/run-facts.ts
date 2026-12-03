import { prisma } from "@/lib/db";

/**
 * Facts a job inherits from the run that funds it, read from the run's sealed
 * revision 1. Before the plan layer was dropped these lived on `Job.plan`; now
 * the sealed snapshot is the only place they exist.
 *
 * A job with no run behind it (control-billed bookkeeping, historical rows)
 * yields null, and callers keep the historical defaults.
 */
export type FrozenRunFacts = {
  runId: string;
  params: Record<string, unknown>;
  sampleCount: number;
};

function parseFacts(planJson: string, runId: string): FrozenRunFacts {
  const snapshot = JSON.parse(planJson) as { params?: unknown; sampleCount?: unknown };
  const params = snapshot.params && typeof snapshot.params === "object" && !Array.isArray(snapshot.params)
    ? snapshot.params as Record<string, unknown>
    : {};
  const sampleCount = typeof snapshot.sampleCount === "number" && Number.isSafeInteger(snapshot.sampleCount) && snapshot.sampleCount > 0
    ? snapshot.sampleCount
    : 1;
  return { runId, params, sampleCount };
}

/** One job at a time; two reads. */
export async function frozenRunFactsForJob(jobId: string): Promise<FrozenRunFacts | null> {
  const run = await prisma.agentRun.findFirst({ where: { billingJobId: jobId }, select: { id: true } });
  if (!run) return null;
  const revision = await prisma.agentPlanRevision.findUnique({
    where: { runId_revision: { runId: run.id, revision: 1 } },
    select: { planJson: true },
  });
  if (!revision) return null;
  try {
    return parseFacts(revision.planJson, run.id);
  } catch {
    return null;
  }
}

/** A page of jobs in two queries, keyed by job id. */
export async function frozenRunFactsForJobs(jobIds: string[]): Promise<Map<string, FrozenRunFacts>> {
  const facts = new Map<string, FrozenRunFacts>();
  if (!jobIds.length) return facts;
  const runs = await prisma.agentRun.findMany({
    where: { billingJobId: { in: jobIds } },
    select: { id: true, billingJobId: true },
  });
  if (!runs.length) return facts;
  const revisions = await prisma.agentPlanRevision.findMany({
    where: { runId: { in: runs.map((run) => run.id) }, revision: 1 },
    select: { runId: true, planJson: true },
  });
  const byRun = new Map(revisions.map((revision) => [revision.runId, revision.planJson]));
  for (const run of runs) {
    const planJson = run.billingJobId ? byRun.get(run.id) : undefined;
    if (!run.billingJobId || !planJson) continue;
    try {
      facts.set(run.billingJobId, parseFacts(planJson, run.id));
    } catch { /* an unreadable snapshot leaves the defaults in charge */ }
  }
  return facts;
}
