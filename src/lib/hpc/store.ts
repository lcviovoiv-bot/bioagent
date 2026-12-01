/**
 * Control-plane records and the storage seam for the HPC job / pipeline surface.
 *
 * Two resources, never one (INV-05 §1.3): `hpc-jobs` is per-tool
 * (`hpcToolId` granularity) and `hpc-pipelines` is a Nextflow DAG
 * (`pipeline_url` + `revision` granularity). They have different fields, different
 * status vocabulary and different output endpoints, so they get two record types
 * and two route trees.
 *
 * Why a seam instead of importing Prisma everywhere: `prisma/schema.prisma` is
 * owned by another workstream and is read-only here, so the durable tables are
 * drafted in `prisma/migrations-draft/A10.prisma.snippet` while the code runs on
 * the existing `Job` table (`prisma-store.ts`) or an in-process store (`memory`).
 * Route handlers and the scheduler talk to `HpcStore` only, which is also what
 * makes every contract test runnable without a database.
 */

import { randomUUID } from "node:crypto";
import type { HpcJobStatus } from "@/lib/hpc/status";
import type { HpcAccelerator } from "@/lib/hpc/tool-catalog";

export type HpcJobRecord = {
  id: string;
  /** Agent/session the job belongs to — the `[id]` path segment upstream uses. */
  sessionId: string;
  userId: string;
  /** Canonical `hpcToolId`. Never a display name. */
  toolId: string;
  status: HpcJobStatus;
  /** Execution backend that owns `externalId` (`mock`, `docker-gpu`, `k8s-gpu`, …). */
  adapter: string;
  externalId: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  accelerator: HpcAccelerator;
  /** Where the backend writes outputs. Always under `/mnt/results/`. */
  resultsPath: string;
  /** Paths harvested from the log tail / manifest, already normalised. */
  results: string[];
  logText: string;
  error: string;
  /** The seed prompt the user launched from (INV-05 §4.2 — the only "submission"). */
  seedPrompt: string;
  params: Record<string, unknown>;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  cancelRequestedAt: string | null;
};

export type PipelineTaskStatus = "pending" | "running" | "succeeded" | "failed" | "cancelled" | "skipped";

export type HpcPipelineTask = {
  id: string;
  /** Nextflow process name, e.g. `STAR_ALIGN`. */
  process: string;
  status: PipelineTaskStatus;
  exitCode: number | null;
  startedAt: string | null;
  endedAt: string | null;
  logText: string;
  /** Declared outputs of this process, normalised under `/mnt/results/`. */
  outputs: string[];
};

export type HpcPipelineDag = {
  nodes: { name: string; label: string }[];
  edges: [string, string][];
};

export type HpcPipelineRecord = {
  id: string;
  sessionId: string;
  userId: string;
  /** `nf-core/rnaseq` — the catalog `name`, not a free-form label. */
  name: string;
  pipelineUrl: string;
  revision: string;
  status: HpcJobStatus;
  adapter: string;
  externalId: string;
  workDir: string;
  resultsPath: string;
  dag: HpcPipelineDag | null;
  tasks: HpcPipelineTask[];
  logText: string;
  /** Report files (`multiqc_report.html` …), paths normalised under /mnt/results/. */
  reports: string[];
  error: string;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  cancelRequestedAt: string | null;
};

export type HpcStore = {
  listJobs(input: { sessionId: string; userId: string }): Promise<HpcJobRecord[]>;
  getJob(input: { sessionId: string; jobId: string }): Promise<HpcJobRecord | null>;
  createJob(record: HpcJobRecord): Promise<HpcJobRecord>;
  updateJob(jobId: string, patch: Partial<HpcJobRecord>): Promise<HpcJobRecord | null>;
  appendJobLog(jobId: string, chunk: string): Promise<void>;

  listPipelines(input: { sessionId: string; userId: string }): Promise<HpcPipelineRecord[]>;
  getPipeline(input: { sessionId: string; pipelineId: string }): Promise<HpcPipelineRecord | null>;
  createPipeline(record: HpcPipelineRecord): Promise<HpcPipelineRecord>;
  updatePipeline(
    pipelineId: string,
    patch: Partial<HpcPipelineRecord>,
  ): Promise<HpcPipelineRecord | null>;
  appendPipelineLog(pipelineId: string, chunk: string): Promise<void>;
  appendTaskLog(pipelineId: string, taskId: string, chunk: string): Promise<void>;
};

export const JOB_ID_PREFIX = "hpj_";
export const PIPELINE_ID_PREFIX = "hpl_";

/**
 * Wall-clock seconds for a record. Uses `endedAt - startedAt` when both exist
 * (a finished job's duration must not keep growing), otherwise now - startedAt,
 * otherwise 0. Never negative: clock skew between a backend and this process is
 * common enough that a -3s elapsed time has shown up in every job console we own.
 */
export function elapsedSec(record: {
  startedAt: string | null;
  endedAt: string | null;
  createdAt?: string;
}, now: number = Date.now()): number {
  const start = record.startedAt ?? null;
  if (!start) return 0;
  const startMs = Date.parse(start);
  if (!Number.isFinite(startMs)) return 0;
  const endMs = record.endedAt ? Date.parse(record.endedAt) : now;
  if (!Number.isFinite(endMs)) return 0;
  return Math.max(0, Math.round((endMs - startMs) / 1000));
}

export function newJobId(): string {
  return `${JOB_ID_PREFIX}${randomUUID()}`;
}

export function newPipelineId(): string {
  return `${PIPELINE_ID_PREFIX}${randomUUID()}`;
}

/**
 * In-memory store. Correct for dev, tests and the mock acceptance run; wrong for
 * production because a restart drops in-flight jobs. `resolveStoreMode()` never
 * picks it for production, and `getHpcStore()` logs once if it is asked to.
 */
export class MemoryHpcStore implements HpcStore {
  private jobs = new Map<string, HpcJobRecord>();
  private pipelines = new Map<string, HpcPipelineRecord>();

  async listJobs(input: { sessionId: string; userId: string }): Promise<HpcJobRecord[]> {
    return [...this.jobs.values()]
      .filter((j) => j.sessionId === input.sessionId && j.userId === input.userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getJob(input: { sessionId: string; jobId: string }): Promise<HpcJobRecord | null> {
    const job = this.jobs.get(input.jobId);
    return job && job.sessionId === input.sessionId ? { ...job } : null;
  }

  async createJob(record: HpcJobRecord): Promise<HpcJobRecord> {
    this.jobs.set(record.id, { ...record });
    return { ...record };
  }

  async updateJob(jobId: string, patch: Partial<HpcJobRecord>): Promise<HpcJobRecord | null> {
    const current = this.jobs.get(jobId);
    if (!current) return null;
    const next = { ...current, ...patch, id: current.id };
    this.jobs.set(jobId, next);
    return { ...next };
  }

  async appendJobLog(jobId: string, chunk: string): Promise<void> {
    const current = this.jobs.get(jobId);
    if (!current || !chunk) return;
    this.jobs.set(jobId, { ...current, logText: current.logText + chunk });
  }

  async listPipelines(input: { sessionId: string; userId: string }): Promise<HpcPipelineRecord[]> {
    return [...this.pipelines.values()]
      .filter((p) => p.sessionId === input.sessionId && p.userId === input.userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getPipeline(input: {
    sessionId: string;
    pipelineId: string;
  }): Promise<HpcPipelineRecord | null> {
    const pipeline = this.pipelines.get(input.pipelineId);
    return pipeline && pipeline.sessionId === input.sessionId ? { ...pipeline } : null;
  }

  async createPipeline(record: HpcPipelineRecord): Promise<HpcPipelineRecord> {
    this.pipelines.set(record.id, { ...record });
    return { ...record };
  }

  async updatePipeline(
    pipelineId: string,
    patch: Partial<HpcPipelineRecord>,
  ): Promise<HpcPipelineRecord | null> {
    const current = this.pipelines.get(pipelineId);
    if (!current) return null;
    const next = { ...current, ...patch, id: current.id };
    this.pipelines.set(pipelineId, next);
    return { ...next };
  }

  async appendPipelineLog(pipelineId: string, chunk: string): Promise<void> {
    const current = this.pipelines.get(pipelineId);
    if (!current || !chunk) return;
    this.pipelines.set(pipelineId, { ...current, logText: current.logText + chunk });
  }

  async appendTaskLog(pipelineId: string, taskId: string, chunk: string): Promise<void> {
    const current = this.pipelines.get(pipelineId);
    if (!current || !chunk) return;
    const tasks = current.tasks.map((task) =>
      task.id === taskId ? { ...task, logText: task.logText + chunk } : task,
    );
    this.pipelines.set(pipelineId, { ...current, tasks });
  }
}

export type HpcStoreMode = "memory" | "prisma";

/**
 * `HPC_SCHEDULER_STORE` wins. Otherwise: production with a database is `prisma`
 * (durable), everything else is `memory` (fast, disposable). The default is
 * deliberately not "prisma always": a unit test that forgets the env var must not
 * open a database connection.
 */
export function resolveStoreMode(env: NodeJS.ProcessEnv = process.env): HpcStoreMode {
  const explicit = (env.HPC_SCHEDULER_STORE || "").trim().toLowerCase();
  if (explicit === "memory" || explicit === "prisma") return explicit;
  if (env.NODE_ENV === "production" && (env.DATABASE_URL || "").trim()) return "prisma";
  return "memory";
}

const globalForHpcStore = globalThis as unknown as {
  __bioagentHpcStore?: HpcStore;
  __bioagentHpcStoreLoading?: Promise<HpcStore>;
};

let warnedAboutMemory = false;

function likelyMemoryStore(env: NodeJS.ProcessEnv): HpcStore {
  if (!warnedAboutMemory && env.NODE_ENV === "production") {
    warnedAboutMemory = true;
    console.warn(
      "[hpc] HPC_SCHEDULER_STORE resolved to memory in production — jobs are lost on restart. Set HPC_SCHEDULER_STORE=prisma.",
    );
  }
  return new MemoryHpcStore();
}

/**
 * Process-wide store. Tests replace it with `setHpcStore(new MemoryHpcStore())`.
 *
 * Async because the Prisma adapter is imported on demand: a test run or a
 * CPU-only deploy must never open a database connection just by importing a
 * route module.
 */
export async function getHpcStore(env: NodeJS.ProcessEnv = process.env): Promise<HpcStore> {
  if (globalForHpcStore.__bioagentHpcStore) return globalForHpcStore.__bioagentHpcStore;
  if (resolveStoreMode(env) === "memory") {
    globalForHpcStore.__bioagentHpcStore = likelyMemoryStore(env);
    return globalForHpcStore.__bioagentHpcStore;
  }
  if (!globalForHpcStore.__bioagentHpcStoreLoading) {
    globalForHpcStore.__bioagentHpcStoreLoading = import("@/lib/hpc/prisma-store").then(
      ({ createPrismaHpcStore }) => createPrismaHpcStore(),
    );
  }
  globalForHpcStore.__bioagentHpcStore = await globalForHpcStore.__bioagentHpcStoreLoading;
  return globalForHpcStore.__bioagentHpcStore;
}

export function setHpcStore(store: HpcStore | undefined): void {
  globalForHpcStore.__bioagentHpcStore = store;
  if (!store) globalForHpcStore.__bioagentHpcStoreLoading = undefined;
}
