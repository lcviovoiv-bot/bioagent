/**
 * Durable `HpcStore` over the existing `Job` table.
 *
 * `prisma/schema.prisma` is owned by another workstream, so this adapter adds no
 * table and no column. The additive tables that should eventually hold this data
 * are drafted in `prisma/migrations-draft/A10.prisma.snippet`; until that
 * migration is reviewed and applied, the mapping below is the contract:
 *
 *   Job.workflowStage = "hpc_job:<sessionId>"      ← exact, indexed
 *   Job.pipelineId    = <hpcToolId | nf-core name>
 *   Job.adapter       = <scheduler backend id>     ("mock", "docker-gpu", …)
 *   Job.status        = one of HPC_JOB_STATUSES (see `@/lib/hpc/status`)
 *   Job.workflowMetaJson = JSON manifest (see `HpcJobMeta` / `HpcPipelineMeta`)
 *   Job.logTail       = the last N KiB of the log (see LOG_TAIL_LIMIT)
 *   Job.agentId / agentLease* / bill / ledger: untouched.
 *
 * `workflowStage` carries the session id because it is the only column that is
 * both indexed with `userId` and free of other meanings. `agentId` looks tempting
 * and is wrong: the pull-based agent claim path selects on it, so reusing it here
 * would hand HPC rows to a claiming agent.
 *
 * Scope note, stated so review does not have to discover it: the unit suite does
 * not exercise the Prisma calls (no migrated database in CI). `jobRowToRecord` /
 * `pipelineRowToRecord` and their inverses are pure and are covered by
 * `tests/hpc/hpc-prisma-mapping.test.ts`.
 */

import type { PrismaClient } from "@prisma/client";
import type { HpcJobStatus } from "@/lib/hpc/status";
import type { HpcAccelerator } from "@/lib/hpc/tool-catalog";
import {
  type HpcJobRecord,
  type HpcPipelineDag,
  type HpcPipelineRecord,
  type HpcPipelineTask,
  type HpcStore,
  newJobId,
  newPipelineId,
} from "@/lib/hpc/store";

export const JOB_STAGE_PREFIX = "hpc_job:";
export const PIPELINE_STAGE_PREFIX = "hpc_pipeline:";

/** Existing `Job.logTail` is a `String` column; keep the tail bounded. */
export const LOG_TAIL_LIMIT = 64 * 1024;

export function jobStage(sessionId: string): string {
  return `${JOB_STAGE_PREFIX}${sessionId}`;
}

export function pipelineStage(sessionId: string): string {
  return `${PIPELINE_STAGE_PREFIX}${sessionId}`;
}

export function sessionIdFromStage(stage: string | null | undefined): string | null {
  if (!stage) return null;
  if (stage.startsWith(JOB_STAGE_PREFIX)) return stage.slice(JOB_STAGE_PREFIX.length) || null;
  if (stage.startsWith(PIPELINE_STAGE_PREFIX)) return stage.slice(PIPELINE_STAGE_PREFIX.length) || null;
  return null;
}

export type HpcJobMeta = {
  kind: "hpc_job";
  toolId: string;
  externalId: string;
  accelerator: HpcAccelerator;
  resultsPath: string;
  results: string[];
  seedPrompt: string;
  params: Record<string, unknown>;
  cancelRequestedAt: string | null;
};

export type HpcPipelineMeta = {
  kind: "hpc_pipeline";
  pipelineUrl: string;
  revision: string;
  externalId: string;
  workDir: string;
  resultsPath: string;
  dag: HpcPipelineDag | null;
  tasks: HpcPipelineTask[];
  reports: string[];
  /** Carried in the manifest because `Job` has no column for it (schema is read-only here). */
  cancelRequestedAt?: string | null;
};

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Columns this adapter writes. Typed loosely so a schema drift is a compile error here, once. */
export type JobRowLike = {
  id: string;
  userId: string;
  pipelineId: string;
  adapter: string;
  status: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  logTail: string;
  error: string;
  workflowStage: string;
  workflowMetaJson: string;
  createdAt: Date;
  startedAt: Date | null;
  endedAt: Date | null;
};

export function jobRowToRecord(row: JobRowLike): HpcJobRecord {
  const meta = safeParse<Partial<HpcJobMeta>>(row.workflowMetaJson, {});
  return {
    id: row.id,
    sessionId: sessionIdFromStage(row.workflowStage) ?? "",
    userId: row.userId,
    toolId: row.pipelineId,
    status: (row.status || "queued") as HpcJobStatus,
    adapter: row.adapter,
    externalId: meta.externalId ?? "",
    cpus: row.cpus,
    memMb: row.memMb,
    timeSec: row.timeSec,
    accelerator: meta.accelerator ?? "either",
    resultsPath: meta.resultsPath ?? "",
    results: Array.isArray(meta.results) ? meta.results : [],
    logText: row.logTail ?? "",
    error: row.error ?? "",
    seedPrompt: meta.seedPrompt ?? "",
    params: meta.params ?? {},
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    endedAt: iso(row.endedAt),
    cancelRequestedAt: meta.cancelRequestedAt ?? null,
  };
}

export function recordToJobMeta(record: HpcJobRecord): string {
  const meta: HpcJobMeta = {
    kind: "hpc_job",
    toolId: record.toolId,
    externalId: record.externalId,
    accelerator: record.accelerator,
    resultsPath: record.resultsPath,
    results: record.results,
    seedPrompt: record.seedPrompt,
    params: record.params,
    cancelRequestedAt: record.cancelRequestedAt,
  };
  return JSON.stringify(meta);
}

/**
 * Inverse of `jobRowToRecord` for the mutable subset. `projectId` is supplied by
 * the caller because the adapter resolves it once per user (see `ensureProjectId`).
 */
export function recordToJobCreate(record: HpcJobRecord, projectId: string) {
  return {
    id: record.id || newJobId(),
    userId: record.userId,
    projectId,
    pipelineId: record.toolId,
    adapter: record.adapter,
    externalId: record.externalId,
    status: record.status,
    cpus: record.cpus,
    memMb: record.memMb,
    timeSec: record.timeSec,
    logTail: record.logText.slice(-LOG_TAIL_LIMIT),
    error: record.error,
    workflowStage: jobStage(record.sessionId),
    workflowMetaJson: recordToJobMeta(record),
    startedAt: record.startedAt ? new Date(record.startedAt) : null,
    endedAt: record.endedAt ? new Date(record.endedAt) : null,
  };
}

export function recordToJobUpdate(record: HpcJobRecord) {
  return {
    adapter: record.adapter,
    externalId: record.externalId,
    status: record.status,
    cpus: record.cpus,
    memMb: record.memMb,
    timeSec: record.timeSec,
    logTail: record.logText.slice(-LOG_TAIL_LIMIT),
    error: record.error,
    workflowMetaJson: recordToJobMeta(record),
    startedAt: record.startedAt ? new Date(record.startedAt) : null,
    endedAt: record.endedAt ? new Date(record.endedAt) : null,
  };
}

export type PipelineRowLike = JobRowLike;

export function pipelineRowToRecord(row: PipelineRowLike): HpcPipelineRecord {
  const meta = safeParse<Partial<HpcPipelineMeta>>(row.workflowMetaJson, {});
  return {
    id: row.id,
    sessionId: sessionIdFromStage(row.workflowStage) ?? "",
    userId: row.userId,
    name: row.pipelineId,
    pipelineUrl: meta.pipelineUrl ?? "",
    revision: meta.revision ?? "",
    status: (row.status || "queued") as HpcJobStatus,
    adapter: row.adapter,
    externalId: meta.externalId ?? "",
    workDir: meta.workDir ?? "",
    resultsPath: meta.resultsPath ?? "",
    dag: meta.dag ?? null,
    tasks: Array.isArray(meta.tasks) ? meta.tasks : [],
    logText: row.logTail ?? "",
    reports: Array.isArray(meta.reports) ? meta.reports : [],
    error: row.error ?? "",
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    endedAt: iso(row.endedAt),
    cancelRequestedAt: meta.cancelRequestedAt ?? null,
  };
}

export function recordToPipelineMeta(record: HpcPipelineRecord): string {
  const meta: HpcPipelineMeta = {
    kind: "hpc_pipeline",
    pipelineUrl: record.pipelineUrl,
    revision: record.revision,
    externalId: record.externalId,
    workDir: record.workDir,
    resultsPath: record.resultsPath,
    dag: record.dag,
    tasks: record.tasks,
    reports: record.reports,
    cancelRequestedAt: record.cancelRequestedAt,
  };
  return JSON.stringify(meta);
}

export function recordToPipelineCreate(record: HpcPipelineRecord, projectId: string) {
  return {
    id: record.id || newPipelineId(),
    userId: record.userId,
    projectId,
    pipelineId: record.name,
    adapter: record.adapter,
    externalId: record.externalId,
    status: record.status,
    cpus: 1,
    memMb: 1024,
    timeSec: 0,
    logTail: record.logText.slice(-LOG_TAIL_LIMIT),
    error: record.error,
    workflowStage: pipelineStage(record.sessionId),
    workflowMetaJson: recordToPipelineMeta(record),
    startedAt: record.startedAt ? new Date(record.startedAt) : null,
    endedAt: record.endedAt ? new Date(record.endedAt) : null,
  };
}

export function recordToPipelineUpdate(record: HpcPipelineRecord) {
  return {
    adapter: record.adapter,
    status: record.status,
    logTail: record.logText.slice(-LOG_TAIL_LIMIT),
    error: record.error,
    workflowMetaJson: recordToPipelineMeta(record),
    startedAt: record.startedAt ? new Date(record.startedAt) : null,
    endedAt: record.endedAt ? new Date(record.endedAt) : null,
  };
}

type JobDelegate = {
  findMany(args: Record<string, unknown>): Promise<JobRowLike[]>;
  findFirst(args: Record<string, unknown>): Promise<JobRowLike | null>;
  create(args: Record<string, unknown>): Promise<JobRowLike>;
  update(args: Record<string, unknown>): Promise<JobRowLike>;
};

export function createPrismaHpcStore(client?: PrismaClient): HpcStore {
  // Resolved on first use so importing this module never constructs a client.
  let cached: { prisma: PrismaClient; jobs: JobDelegate } | null = null;

  async function db(): Promise<{ prisma: PrismaClient; jobs: JobDelegate }> {
    if (cached) return cached;
    const prisma = client ?? (await import("@/lib/db")).prisma;
    const jobs = (prisma as unknown as { job: JobDelegate }).job;
    cached = { prisma, jobs };
    return cached;
  }

  /**
   * `Job.projectId` is a required FK. Reuse the user's default project so HPC work
   * lands in the same place as the rest of their jobs instead of creating a
   * throwaway project per submission.
   */
  async function ensureProjectId(userId: string): Promise<string> {
    const { prisma } = await db();
    const p = prisma as unknown as {
      project: {
        findFirst(args: Record<string, unknown>): Promise<{ id: string } | null>;
        create(args: Record<string, unknown>): Promise<{ id: string }>;
      };
    };
    const existing = await p.project.findFirst({ where: { userId }, select: { id: true } });
    if (existing) return existing.id;
    const created = await p.project.create({
      data: { userId, name: "默认项目" },
      select: { id: true },
    });
    return created.id;
  }

  async function readJob(sessionId: string, jobId: string): Promise<JobRowLike | null> {
    const { jobs } = await db();
    return jobs.findFirst({ where: { id: jobId, workflowStage: jobStage(sessionId) } });
  }

  async function readPipeline(sessionId: string, pipelineId: string): Promise<JobRowLike | null> {
    const { jobs } = await db();
    return jobs.findFirst({ where: { id: pipelineId, workflowStage: pipelineStage(sessionId) } });
  }

  return {
    async listJobs({ sessionId, userId }) {
      const { jobs } = await db();
      const rows = await jobs.findMany({
        where: { userId, workflowStage: jobStage(sessionId) },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      return rows.map(jobRowToRecord);
    },

    async getJob({ sessionId, jobId }) {
      const row = await readJob(sessionId, jobId);
      return row ? jobRowToRecord(row) : null;
    },

    async createJob(record) {
      const { jobs } = await db();
      const projectId = await ensureProjectId(record.userId);
      const row = await jobs.create({ data: recordToJobCreate(record, projectId) });
      return jobRowToRecord(row);
    },

    async updateJob(jobId, patch) {
      const { jobs } = await db();
      const row = await jobs.findFirst({ where: { id: jobId } });
      if (!row) return null;
      const next = { ...jobRowToRecord(row), ...patch, id: row.id };
      const updated = await jobs.update({ where: { id: jobId }, data: recordToJobUpdate(next) });
      return jobRowToRecord(updated);
    },

    async appendJobLog(jobId, chunk) {
      if (!chunk) return;
      const { jobs } = await db();
      const row = await jobs.findFirst({ where: { id: jobId } });
      if (!row) return;
      await jobs.update({
        where: { id: jobId },
        data: { logTail: (row.logTail + chunk).slice(-LOG_TAIL_LIMIT) },
      });
    },

    async listPipelines({ sessionId, userId }) {
      const { jobs } = await db();
      const rows = await jobs.findMany({
        where: { userId, workflowStage: pipelineStage(sessionId) },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      return rows.map(pipelineRowToRecord);
    },

    async getPipeline({ sessionId, pipelineId }) {
      const row = await readPipeline(sessionId, pipelineId);
      return row ? pipelineRowToRecord(row) : null;
    },

    async createPipeline(record) {
      const { jobs } = await db();
      const projectId = await ensureProjectId(record.userId);
      const row = await jobs.create({ data: recordToPipelineCreate(record, projectId) });
      return pipelineRowToRecord(row);
    },

    async updatePipeline(pipelineId, patch) {
      const { jobs } = await db();
      const row = await jobs.findFirst({ where: { id: pipelineId } });
      if (!row) return null;
      const next = { ...pipelineRowToRecord(row), ...patch, id: row.id };
      const updated = await jobs.update({
        where: { id: pipelineId },
        data: recordToPipelineUpdate(next),
      });
      return pipelineRowToRecord(updated);
    },

    async appendPipelineLog(pipelineId, chunk) {
      if (!chunk) return;
      const { jobs } = await db();
      const row = await jobs.findFirst({ where: { id: pipelineId } });
      if (!row) return;
      await jobs.update({
        where: { id: pipelineId },
        data: { logTail: (row.logTail + chunk).slice(-LOG_TAIL_LIMIT) },
      });
    },

    async appendTaskLog(pipelineId, taskId, chunk) {
      if (!chunk) return;
      const { jobs } = await db();
      const row = await jobs.findFirst({ where: { id: pipelineId } });
      if (!row) return;
      const record = pipelineRowToRecord(row);
      const tasks = record.tasks.map((task) =>
        task.id === taskId ? { ...task, logText: task.logText + chunk } : task,
      );
      await jobs.update({
        where: { id: pipelineId },
        data: recordToPipelineUpdate({ ...record, tasks }),
      });
    },
  };
}
