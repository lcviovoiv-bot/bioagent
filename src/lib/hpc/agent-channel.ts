import { createHash } from "crypto";
import { appendFile, mkdir } from "fs/promises";
import { dirname, join } from "path";

/**
 * BioGenius outbound HPC-agent channel: protocol constants and the append-only
 * structured event trail for the pull agent (deploy/hpc-agent/biogenius_hpc_agent.py).
 *
 * Deliberately schema-free: agent metadata that the rest of the app must read
 * survives in Job.workflowMetaJson (round-trip safe through parse/serialize),
 * and everything else is recorded here as NDJSON so no migration is required.
 */

export type AgentExecutionMode = "live" | "dry_run";

/** Default strict bound for direct base64 artifact uploads (agent mirrors it). */
export const DIRECT_UPLOAD_DEFAULT_BYTES = 8 * 1024 * 1024;

/**
 * Strict bounded size for direct artifact uploads. Anything larger must be
 * published to shared/object storage and sent as a reference, never as base64
 * through the control plane. Env-overridable on both sides.
 */
export function directUploadLimitBytes(): number {
  const raw = process.env.BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES?.trim();
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DIRECT_UPLOAD_DEFAULT_BYTES;
}

/** Normalize the agent's machine-readable dry-run markers (dryRun/executionMode). */
export function executionModeOf(dryRun: unknown, executionMode?: unknown): AgentExecutionMode {
  if (executionMode === "dry_run") return "dry_run";
  if (dryRun === true || dryRun === "true" || dryRun === 1 || dryRun === "1") return "dry_run";
  return "live";
}

/** Short token hash so raw lease tokens never reach the event trail. */
export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

/**
 * Verified artifact-delivery envelope persisted in Job.agentArtifactsJson.
 * The status route refuses `completed` unless a verified (manifest-first)
 * envelope is present, so a failed/partial upload can never become a
 * billable completion.
 */
export type ArtifactEnvelope = {
  manifestComplete: boolean;
  manifest: Array<Record<string, unknown>>;
  written?: string[];
  referenced?: string[];
  failed?: Array<{ path: string; reason: string }>;
};

export function parseArtifactEnvelope(json: string): ArtifactEnvelope | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<ArtifactEnvelope>;
    if (typeof parsed === "object" && parsed !== null && Array.isArray(parsed.manifest)) {
      return parsed as ArtifactEnvelope;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Merge a new envelope (or a bare callback `artifacts` list) into the job's
 * stored JSON. A verified envelope is authoritative: later metadata-only
 * manifest lists (status callbacks) must never downgrade it. Kept under the
 * 2 MB column budget like the original artifact storage.
 */
export function withVerifiedEnvelope(existing: string, incoming: ArtifactEnvelope | null): string {
  const prior = parseArtifactEnvelope(existing);
  if (prior?.manifestComplete === true && Array.isArray(prior.manifest) && prior.manifest.length > 0) {
    return existing;
  }
  return JSON.stringify(incoming ?? { manifest: [] }).slice(0, 2_000_000);
}

export type AgentEvent = {
  /** Stamped automatically by logAgentEvent when the caller omits it. */
  ts?: string;
  event: "claim" | "status" | "upload" | "cancel" | "lease" | "error";
  agentId?: string;
  jobId?: string;
  status?: string;
  mode?: AgentExecutionMode;
  externalId?: string;
  elapsedSec?: number;
  leaseTokenHash?: string;
  detail?: Record<string, unknown>;
};

export function agentEventLogPath(): string {
  return process.env.BIOGENIUS_AGENT_EVENT_LOG || join(process.cwd(), "data", "hpc-agent-events.ndjson");
}

/** Append one NDJSON event to the agent structured log trail. Never throws. */
export async function logAgentEvent(event: AgentEvent): Promise<void> {
  const line = JSON.stringify({ ...event, ts: event.ts || new Date().toISOString() });
  const path = agentEventLogPath();
  try {
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, line + "\n", "utf8");
  } catch (error) {
    // The agent channel must never fail user actions just because the audit
    // trail is unavailable; surface to the server log instead.
    console.error("[agent-channel] audit write failed", error);
  }
}
