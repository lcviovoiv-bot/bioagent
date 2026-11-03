/**
 * Unified read model for the three execution surfaces.
 *
 * Today the product exposes the same lifecycle through three route groups
 * (`/api/jobs`, `/api/agent-runs`, `/api/agents`) and two Prisma models
 * (`Job`, `AgentRun`). `docs/backend/AUDIT-20261103.md` calls this out as the
 * first redundancy to collapse; the plan is a single `/api/runs` resource.
 *
 * This module is the pure core of that resource: it takes already-loaded rows
 * and produces one sorted, de-duplicated list plus counters. It deliberately
 * knows nothing about Prisma, auth or HTTP, so the mapping can be unit tested
 * without a database and reused by any transport.
 *
 * Unknown status strings are surfaced as `unknown` instead of being coerced
 * into a neighbour, so a new status can never be silently reported as
 * "completed" or "failed".
 */

export type RunKind = "job" | "agent-run";

export type UnifiedStatus =
  | "queued"
  | "planning"
  | "waiting_approval"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "paused_forfeit"
  | "unknown";

export interface JobLike {
  id: string;
  userId: string;
  projectId: string;
  planId?: string | null;
  pipelineId: string;
  adapter: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface AgentRunLike {
  id: string;
  userId: string;
  projectId: string;
  planId?: string | null;
  status: string;
  engineVersion: string;
  billingJobId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UnifiedRun {
  id: string;
  kind: RunKind;
  status: UnifiedStatus;
  rawStatus: string;
  projectId: string;
  planId: string | null;
  /** Present for jobs; agent runs report the pipeline through their plan. */
  pipelineId: string | null;
  /** Present for jobs; agent runs report the engine version instead. */
  adapter: string | null;
  engineVersion: string | null;
  /** Set on an agent run that is billed through the legacy job row. */
  billingJobId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const JOB_STATUS: Record<string, UnifiedStatus> = {
  queued: "queued",
  planning: "planning",
  running: "running",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  paused_forfeit: "paused_forfeit",
};

const AGENT_RUN_STATUS: Record<string, UnifiedStatus> = {
  queued: "queued",
  planning: "planning",
  waiting_for_approval: "waiting_approval",
  waiting_approval: "waiting_approval",
  running: "running",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  canceled: "cancelled",
};

export function normalizeJobStatus(raw: string): UnifiedStatus {
  return JOB_STATUS[raw] ?? "unknown";
}

export function normalizeAgentRunStatus(raw: string): UnifiedStatus {
  return AGENT_RUN_STATUS[raw] ?? "unknown";
}

export function toUnifiedJob(job: JobLike): UnifiedRun {
  return {
    id: job.id,
    kind: "job",
    status: normalizeJobStatus(job.status),
    rawStatus: job.status,
    projectId: job.projectId,
    planId: job.planId ?? null,
    pipelineId: job.pipelineId,
    adapter: job.adapter,
    engineVersion: null,
    billingJobId: null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

export function toUnifiedAgentRun(run: AgentRunLike): UnifiedRun {
  return {
    id: run.id,
    kind: "agent-run",
    status: normalizeAgentRunStatus(run.status),
    rawStatus: run.status,
    projectId: run.projectId,
    planId: run.planId ?? null,
    pipelineId: null,
    adapter: null,
    engineVersion: run.engineVersion,
    billingJobId: run.billingJobId ?? null,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}

/**
 * Merges both surfaces into one list ordered by creation time (newest first)
 * with `id` as the tie-breaker so the order is stable across calls.
 *
 * An agent run and its billing job are two rows for one lifecycle. The pair is
 * kept, but the link is preserved in `billingJobId` so the caller can collapse
 * it when rendering.
 */
export function mergeRuns(jobs: JobLike[], runs: AgentRunLike[]): UnifiedRun[] {
  const merged = [...jobs.map(toUnifiedJob), ...runs.map(toUnifiedAgentRun)];
  const seen = new Set<string>();
  const unique = merged.filter((run) => {
    const key = `${run.kind}:${run.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  unique.sort((a, b) => {
    const delta = b.createdAt.getTime() - a.createdAt.getTime();
    if (delta !== 0) return delta;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return unique;
}

export interface RunSummary {
  total: number;
  byStatus: Record<UnifiedStatus, number>;
  byKind: Record<RunKind, number>;
  /** Newest run per status, useful for "what is stuck right now" panels. */
  oldestActive: UnifiedRun | null;
}

const ACTIVE: UnifiedStatus[] = ["queued", "planning", "waiting_approval", "running"];

export function summarizeRuns(runs: UnifiedRun[]): RunSummary {
  const byStatus: Record<UnifiedStatus, number> = {
    queued: 0,
    planning: 0,
    waiting_approval: 0,
    running: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    paused_forfeit: 0,
    unknown: 0,
  };
  const byKind: Record<RunKind, number> = { job: 0, "agent-run": 0 };
  let oldestActive: UnifiedRun | null = null;

  for (const run of runs) {
    byStatus[run.status] += 1;
    byKind[run.kind] += 1;
    if (ACTIVE.includes(run.status)) {
      if (!oldestActive || run.createdAt.getTime() < oldestActive.createdAt.getTime()) oldestActive = run;
    }
  }

  return { total: runs.length, byStatus, byKind, oldestActive };
}
