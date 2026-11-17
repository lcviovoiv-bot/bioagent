import { prisma } from "@/lib/db";
import type { ResolvedPlanSpec } from "@/lib/hpc/jobs";

/**
 * A run, shaped as the plan card the workbench already renders.
 *
 * The card contract (`{ id, pipelineId, status, cpus, … , paramsJson }`) predates
 * runs: it described an `AnalysisPlan` row. After the plan layer was removed the
 * *run* is the thing the user reviews, so the same contract is projected from the
 * run's sealed revision 1 — the card's `id` is the run id, and the client
 * approves it through `POST /api/agent-runs/{id}/plans/1/approve`.
 */
export type RunCardRow = {
  id: string;
  pipelineId: string;
  status: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  sampleCount: number;
  estimateFen: number;
  paramsJson: string;
};

/** Run states mapped onto the plan-card vocabulary (draft → confirmed). */
export function cardStatusForRun(runStatus: string): string {
  if (runStatus === "waiting_for_approval") return "draft";
  if (runStatus === "queued" || runStatus === "running" || runStatus === "completed") return "confirmed";
  return runStatus;
}

/** Card row straight from the spec the run was just sealed with — no re-read. */
export function runCardRowFromSpec(runId: string, spec: ResolvedPlanSpec, status = "draft"): RunCardRow {
  return {
    id: runId,
    pipelineId: spec.pipelineId,
    status,
    cpus: spec.cpus,
    memMb: spec.memMb,
    timeSec: spec.timeSec,
    sampleCount: spec.sampleCount,
    estimateFen: spec.estimateFen,
    paramsJson: JSON.stringify(spec.params),
  };
}

type RunSnapshot = {
  pipelineId?: unknown;
  params?: unknown;
  cpus?: unknown;
  memMb?: unknown;
  timeSec?: unknown;
  sampleCount?: unknown;
  estimateFen?: unknown;
};

/**
 * Card row from a persisted run + its revision 1 snapshot.
 *
 * Returns null when the run has no usable snapshot: a card that cannot describe
 * its own inputs must not be offered for approval.
 */
export async function runCardRowFromRun(run: { id: string; status: string }): Promise<RunCardRow | null> {
  const revision = await prisma.agentPlanRevision.findUnique({
    where: { runId_revision: { runId: run.id, revision: 1 } },
    select: { planJson: true },
  });
  if (!revision) return null;
  let snapshot: RunSnapshot;
  try {
    snapshot = JSON.parse(revision.planJson) as RunSnapshot;
  } catch {
    return null;
  }
  if (typeof snapshot.pipelineId !== "string") return null;
  const num = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
  return {
    id: run.id,
    pipelineId: snapshot.pipelineId,
    status: cardStatusForRun(run.status),
    cpus: num(snapshot.cpus, 1),
    memMb: num(snapshot.memMb, 1024),
    timeSec: num(snapshot.timeSec, 600),
    sampleCount: num(snapshot.sampleCount, 1),
    estimateFen: num(snapshot.estimateFen, 0),
    paramsJson: JSON.stringify(snapshot.params && typeof snapshot.params === "object" ? snapshot.params : {}),
  };
}
