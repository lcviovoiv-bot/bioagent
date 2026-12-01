/**
 * Wire shapes for the job surface.
 *
 * Honesty note that governs every field below: INV-05 §3.3 records that the
 * **upstream job JSON structure is unknown** — there is no zod schema for a job,
 * no field names, no `gpu_type`/`est_runtime`/`cost` anywhere (those are proven
 * negatives, not "exists but unseen", §1.8). So this is OUR contract, and it says
 * so. What is aligned 1:1 is what the evidence actually pins down:
 *
 *   • the resource is scoped to a session (`/agent/{id}/hpc-jobs`);
 *   • `hpcToolId` is the identity of the work (canonical catalogue id, §4.1);
 *   • results are string paths under `/mnt/results/`, not an `outputs[]` (§1.6);
 *   • the list endpoint returns a **bare array** and returns an empty array rather
 *     than an error when it cannot read (§1.3);
 *   • quota defaults and the two account booleans are exactly `1 / 1 / 16` plus
 *     `gpu_access` / `hpc_pipeline_access` (§1.7).
 *
 * Field names are snake_case to sit next to the two upstream names we do know.
 */

import { getHpcTool } from "@/lib/hpc/tool-catalog";
import { resultsPathFor } from "@/lib/hpc/paths";
import { elapsedSec, type HpcJobRecord } from "@/lib/hpc/store";
import type { HpcJobStatus } from "@/lib/hpc/status";

export type HpcJobDto = {
  job_id: string;
  session_id: string;
  hpc_tool_id: string;
  /** Display only; a client must key on `hpc_tool_id`. */
  tool_name: string;
  status: HpcJobStatus;
  accelerator: string;
  adapter: string;
  external_id: string;
  cpus: number;
  memory_gb: number;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  elapsed_sec: number;
  results_path: string;
  results: string[];
  error: string;
  cancel_requested_at: string | null;
  /** Seed prompt the job was launched from — the only "submission body" (§4.2). */
  seed_prompt: string;
};

export function toJobDto(record: HpcJobRecord): HpcJobDto {
  const tool = getHpcTool(record.toolId);
  return {
    job_id: record.id,
    session_id: record.sessionId,
    hpc_tool_id: tool?.id ?? record.toolId,
    tool_name: tool?.displayName ?? record.toolId,
    status: record.status,
    accelerator: record.accelerator,
    adapter: record.adapter,
    external_id: record.externalId,
    cpus: record.cpus,
    memory_gb: Math.round((record.memMb / 1024) * 10) / 10,
    created_at: record.createdAt,
    started_at: record.startedAt,
    ended_at: record.endedAt,
    elapsed_sec: elapsedSec(record),
    results_path: record.resultsPath || resultsPathFor(record.id),
    results: record.results,
    error: record.error,
    cancel_requested_at: record.cancelRequestedAt,
    seed_prompt: record.seedPrompt,
  };
}

export type HpcJobLogsDto = {
  job_id: string;
  session_id: string;
  status: HpcJobStatus;
  tail: number;
  log: string;
  /** Harvested from the log for convenience; the canonical list is `job.results`. */
  results: string[];
  results_path: string;
};

export function sortJobs(records: HpcJobRecord[]): HpcJobRecord[] {
  return [...records].sort((a, b) => {
    // Active work first, then newest first — a console should not bury a running
    // job under twenty finished ones.
    const aActive = a.status === "running" || a.status === "queued" || a.status === "paused";
    const bActive = b.status === "running" || b.status === "queued" || b.status === "paused";
    if (aActive !== bActive) return aActive ? -1 : 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export type HpcJobCounters = {
  queued: number;
  running: number;
  paused: number;
  succeeded: number;
  failed: number;
  cancelled: number;
};

export function countJobs(records: HpcJobRecord[]): HpcJobCounters {
  const counters: HpcJobCounters = {
    queued: 0,
    running: 0,
    paused: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const record of records) counters[record.status] += 1;
  return counters;
}
