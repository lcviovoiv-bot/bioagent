/**
 * Scheduler contracts.
 *
 * INV-05 §4.7 is the design constraint for this whole directory: upstream has no
 * HPC submit/scheduling implementation (`hpc` = 0 hits across the upstream tree,
 * LAYER-A-DIFF §3.5), so none of it can be inherited — and the 66 tools are mostly
 * standard command-line programs whose algorithms must NOT be reimplemented. So the
 * boundary drawn here is exactly the five things §4.7 says to build ourselves:
 *
 *   提交 (submit) · 排队 (queue) · 状态机 (state) · 产物回收 (results) · 配额 (quota)
 *
 * Everything above that line (images, flags, reference data) is somebody else's
 * program; a `ToolContainer` only describes how to launch it.
 */

import type { HpcAccelerator } from "../../../src/lib/hpc/tool-catalog";
import type { HpcJobStatus } from "../../../src/lib/hpc/status";

/** Mirrors `src/lib/capabilities/runtime.ts#HPC_BACKENDS`; a test asserts equality. */
export const BACKEND_IDS = [
  "mock",
  "docker-gpu",
  "k8s-gpu",
  "modal",
  "elastic-cloud-gpu",
] as const;

export type BackendId = (typeof BACKEND_IDS)[number];

/** A single tool invocation, as handed to a backend. */
export type JobSpec = {
  jobId: string;
  /** Canonical `hpcToolId`. */
  toolId: string;
  /** Already resolved argv: image entrypoint + user parameters. */
  argv: string[];
  cpus: number;
  memMb: number;
  gpuCount: number;
  accelerator: HpcAccelerator;
  /** Scratch dir, outside the sandbox roots. */
  workDir: string;
  /** Where outputs must land — always under `/mnt/results/`. */
  resultsPath: string;
  timeSec: number;
  env?: Record<string, string>;
};

/** Every backend reports the same three facts; nothing more is portable. */
export type BackendStatus = {
  state: HpcJobStatus;
  exitCode: number | null;
  /** Log tail the backend can give us without an extra call, if any. */
  log?: string;
  /** Output paths the backend declares, unnormalised. */
  outputs?: string[];
};

/** Container run description — what would be launched, before launching it. */
export type RunDescription = {
  kind: "docker" | "kubectl" | "modal" | "http" | "in-process";
  /** Human-readable one-liner or manifest, for logs and the acceptance report. */
  payload: string;
  image?: string;
};

/**
 * Shell seam. Injected so every backend is testable without Docker, kubectl or a
 * network, and so no backend can quietly shell out during a unit test.
 */
export type ExecFn = (
  argv: string[],
  options?: { timeoutMs?: number; input?: string },
) => Promise<{ code: number; stdout: string; stderr: string }>;

export type FetchFn = typeof fetch;

export type BackendDeps = {
  exec?: ExecFn;
  fetch?: FetchFn;
  now?: () => number;
};

export interface ExecutionBackend {
  readonly id: BackendId;
  /** True when this deployment has what the backend needs (endpoint, token, host). */
  configured(): boolean;
  /**
   * Launch the work. Returns once the backend has accepted it — never waits for
   * completion: a submit that blocks for two hours is a submit that gets killed by
   * a proxy timeout and leaves an orphaned GPU run behind.
   */
  submit(spec: JobSpec): Promise<{ externalId: string }>;
  status(externalId: string): Promise<BackendStatus>;
  cancel(externalId: string): Promise<void>;
  /** The run description, for dry-run output and the acceptance report. */
  describe(spec: JobSpec): RunDescription;
  health(): Promise<{ ok: boolean; gpuDevices: number | null; detail?: string }>;
}

/** Declarative launch recipe for one tool. Data, not code. */
export type ToolContainer = {
  toolId: string;
  image: string;
  /** Default entrypoint inside the image; parameters are appended. */
  entrypoint: string[];
  gpuCount: number;
  cpus: number;
  memMb: number;
  timeSec: number;
  /** Where the tool writes, relative to the run's outdir. */
  outputs: string[];
  /** Inputs the tool cannot start without. Used by admission and by the seed prompt. */
  requiredInputs: string[];
  notes?: string;
};

export class SchedulerError extends Error {
  constructor(
    public code: string,
    message: string,
    public httpStatus = 400,
  ) {
    super(message);
    this.name = "SchedulerError";
  }
}

export function assertResultsPath(path: string): string {
  if (!path.startsWith("/mnt/results/") || path.split("/").includes("..")) {
    throw new SchedulerError("invalid_results_path", `产物路径必须在 /mnt/results/ 下：${path}`);
  }
  return path;
}
