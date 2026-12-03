/**
 * Shared fixtures for the HPC contract tests.
 *
 * Not a `*.test.ts` file: the runner globs test files explicitly, so this module is
 * imported rather than executed. Everything here is a plain object factory — no
 * store is created at import time, so a test that forgets `setHpcStore()` fails on
 * its own assertions instead of on an import-time side effect.
 */

import type { HpcRouteContext } from "../../src/lib/hpc/handlers/common";
import {
  newJobId,
  newPipelineId,
  type HpcJobRecord,
  type HpcPipelineRecord,
  type HpcPipelineTask,
} from "../../src/lib/hpc/store";

/** A job row with evidence-shaped defaults; override only what the test is about. */
export function jobRecord(overrides: Partial<HpcJobRecord> = {}): HpcJobRecord {
  const id = overrides.id ?? newJobId();
  return {
    id,
    sessionId: "sess_1",
    userId: "user_1",
    toolId: "boltz-2",
    status: "queued",
    adapter: "mock",
    externalId: "",
    cpus: 1,
    memMb: 16 * 1024,
    timeSec: 3600,
    accelerator: "gpu",
    resultsPath: `/mnt/results/${id}/`,
    results: [],
    logText: "",
    error: "",
    seedPrompt: "",
    params: {},
    createdAt: "2026-12-01T00:00:00.000Z",
    startedAt: null,
    endedAt: null,
    cancelRequestedAt: null,
    ...overrides,
  };
}

export function pipelineTask(overrides: Partial<HpcPipelineTask> = {}): HpcPipelineTask {
  return {
    id: overrides.id ?? "task_1",
    process: overrides.process ?? "STAR_ALIGN",
    status: overrides.status ?? "succeeded",
    exitCode: overrides.exitCode ?? 0,
    startedAt: overrides.startedAt ?? "2026-12-01T00:01:00.000Z",
    endedAt: overrides.endedAt ?? "2026-12-01T00:09:00.000Z",
    logText: overrides.logText ?? "",
    outputs: overrides.outputs ?? [],
    ...overrides,
  };
}

export function pipelineRecord(overrides: Partial<HpcPipelineRecord> = {}): HpcPipelineRecord {
  const id = overrides.id ?? newPipelineId();
  return {
    id,
    sessionId: "sess_1",
    userId: "user_1",
    name: "rnaseq",
    pipelineUrl: "https://github.com/nf-core/rnaseq",
    revision: "3.14.0",
    status: "queued",
    adapter: "mock",
    externalId: "",
    workDir: `/mnt/project-files/hpc-pipelines/${id}`,
    resultsPath: `/mnt/results/${id}/`,
    dag: null,
    tasks: [],
    logText: "",
    reports: [],
    error: "",
    createdAt: "2026-12-01T00:00:00.000Z",
    startedAt: null,
    endedAt: null,
    cancelRequestedAt: null,
    ...overrides,
  };
}

/**
 * Route context. `env` is a real object, never `process.env`: the entitlement
 * resolver reads `NODE_ENV` from it, and a test that asserted "gpu_access is
 * granted" must not flip when the machine's environment changes.
 */
export function routeCtx(overrides: Partial<HpcRouteContext> = {}): HpcRouteContext {
  const req = overrides.req ?? new Request("http://localhost/api/test");
  return {
    userId: "user_1",
    sessionId: "sess_1",
    env: { NODE_ENV: "test" } as NodeJS.ProcessEnv,
    ...overrides,
    req,
  };
}

/** Context whose request carries a query string (`?tail=`, `?process=`, `?path=`). */
export function routeCtxWithQuery(
  query: string,
  overrides: Partial<HpcRouteContext> = {},
): HpcRouteContext {
  return routeCtx({ ...overrides, req: new Request(`http://localhost/api/test${query}`) });
}

export async function jsonBody<T = any>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/** ISO timestamps `n` seconds apart, so ordering assertions are not clock-flaky. */
export function isoAt(secondsFromEpoch: number): string {
  return new Date(Date.UTC(2026, 11, 1, 0, 0, secondsFromEpoch)).toISOString();
}
