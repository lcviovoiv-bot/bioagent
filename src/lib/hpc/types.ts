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
