/** Pure rules for which jobs the SSH-path poller is allowed to refresh. */

import { effectiveAdapterName } from "@/lib/hpc/types";

export type SshPollCandidate = {
  id: string;
  adapter: string;
  status: string;
  externalId: string | null;
};

const OPEN = new Set(["queued", "running", "staging_out"]);

export function isSshPathPollCandidate(job: SshPollCandidate): boolean {
  return job.adapter === "tianhe-yh" && Boolean(job.externalId) && OPEN.has(job.status);
}

export function sshPollerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.BIOGENIUS_HPC_POLLER === "0") return false;
  if (env.BIOGENIUS_HPC_POLLER === "1") return true;
  if (env.NODE_ENV === "test") return false;
  return env.NODE_ENV === "production" && effectiveAdapterName(env) === "tianhe-yh";
}

export function sshPollIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.BIOGENIUS_HPC_POLL_MS || 60_000);
  if (!Number.isFinite(raw) || raw < 15_000) return 60_000;
  return raw;
}
