export type JobStatus =
  | "queued"
  | "running"
  | "staging_out"
  | "needs_review"
  | "completed"
  | "failed"
  | "paused_forfeit"
  | "cancelled";

export type AdapterName = "mock" | "local" | "tianhe-yh" | "tianhe-stub" | "hpc-agent" | "biogenius" | "agent-runtime";

export const ADAPTER_NAMES: readonly AdapterName[] = [
  "mock",
  "local",
  "tianhe-yh",
  "tianhe-stub",
  "hpc-agent",
  "biogenius",
];

/**
 * Adapter used when `HPC_ADAPTER` is unset: production submits cluster work to
 * Tianhe by default instead of silently running (or refusing) it in-process;
 * dev/test keep the local in-process runner. Per-SKU overrides in
 * `resolveApproveAdapter` still pin `requiresTianhe:"local"` SKUs to the local
 * runner, so light SKUs are never dragged onto yhbatch.
 */
export function defaultAdapterName(env: NodeJS.ProcessEnv = process.env): AdapterName {
  return env.NODE_ENV === "production" ? "tianhe-yh" : "local";
}

/**
 * Effective adapter: an explicit `HPC_ADAPTER` wins (unknown values fall back
 * to local, matching the old lenient behavior); unset uses the
 * environment-appropriate default.
 */
export function effectiveAdapterName(env: NodeJS.ProcessEnv = process.env): AdapterName {
  const explicit = (env.HPC_ADAPTER || "").trim();
  if (!explicit) return defaultAdapterName(env);
  return (ADAPTER_NAMES as readonly string[]).includes(explicit) ? (explicit as AdapterName) : "local";
}

export type SubmitRequest = {
  jobId: string;
  pipelineId: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  workDir: string;
  params: Record<string, unknown>;
  userId?: string;
  projectId?: string;
  queue?: string;
};

export type AdapterStatus = {
  externalId: string;
  status: JobStatus;
  elapsedSec: number;
  logTail: string;
};

export type StageRequest = {
  userId: string;
  jobId: string;
  projectId: string;
  pipelineId: string;
  workDir: string;
};

export interface HpcAdapter {
  name: AdapterName;
  submit(req: SubmitRequest): Promise<{ externalId: string; commandDigest?: string }>;
  status(externalId: string): Promise<AdapterStatus>;
  cancel(externalId: string): Promise<void>;
  stageIn?(req: StageRequest): Promise<void>;
  stageOut?(req: StageRequest): Promise<void>;
}
