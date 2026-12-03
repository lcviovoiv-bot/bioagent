/**
 * Publish a finished run's artifacts into the results dock (W2).
 *
 * `AgentArtifact` + `.data/agent-artifacts` is the immutable, hash-verified copy
 * the worker keeps; it is not what the researcher browses. The dock reads
 * `ProjectFile` rows under `out/<conversationId>/`, so a run that only wrote
 * `AgentArtifact` finished "successfully" with nothing in 结果区.
 *
 * This module is the bridge: bytes are read back through
 * `resolveRunArtifactBytes` (which re-hashes on every read), then registered via
 * `registerPublishedFile` (idempotent on `projectId + relPath`). A single bad
 * artifact is collected into `failed` and never aborts the rest — and never
 * fails the run, because the compute already succeeded.
 */

import { basename } from "node:path";

import { ArtifactStorageError, resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";
import { publishedRelPath, registerPublishedFile } from "@/lib/files-publish";

export type RunArtifactForPublish = {
  /** `AgentArtifact.id`, when known — becomes `ProjectFile.sourceRef`. */
  id?: string;
  name: string;
  uri: string;
  mediaType?: string | null;
  sizeBytes?: number | bigint | null;
  sha256: string;
};

export type ArtifactPublishFailure = { name: string; code: string };

export type ArtifactPublishResult = {
  /** Names newly written as a `ProjectFile` row, or rewritten with new bytes. */
  published: string[];
  /** Names already published with identical bytes — re-running changes nothing. */
  skipped: string[];
  /** Names that could not be published, with the reason. Never fatal. */
  failed: ArtifactPublishFailure[];
};

export type PublishRunArtifactsInput = {
  runId: string;
  userId: string;
  projectId: string;
  /**
   * Conversation the run belongs to; the dock filters on `out/<conversationId>/`.
   * A run started outside chat falls back to its own id, so the path shape (and
   * therefore the filter) stays the same.
   */
  conversationId?: string | null;
  artifacts: ReadonlyArray<RunArtifactForPublish>;
};

/** Keep the published name a single path segment; the store already sanitized it once. */
function safeName(name: string, fallback: string): string {
  const base = basename(String(name ?? "").replace(/\\/g, "/")).trim();
  const safe = base.replace(/[\u0000-\u001f\u007f/\\]/g, "_").replace(/^[.]+/, "").slice(0, 180);
  return safe || fallback;
}

function failureCode(error: unknown): string {
  if (error instanceof ArtifactStorageError) return error.code;
  const message = error instanceof Error ? error.message : "";
  if (/^published_file_sha_mismatch$/.test(message)) return "artifact_integrity_check_failed";
  return "artifact_publish_failed";
}

/**
 * Publish every artifact of one run. Never throws: a failure is reported in the
 * returned `failed` list so the caller can record `artifact_publish_failed`
 * without turning a completed run into a failed one.
 */
export async function publishRunArtifacts(input: PublishRunArtifactsInput): Promise<ArtifactPublishResult> {
  const result: ArtifactPublishResult = { published: [], skipped: [], failed: [] };
  const conversationId = input.conversationId || input.runId;

  for (const [index, artifact] of (input.artifacts ?? []).entries()) {
    const name = safeName(artifact?.name, `artifact-${index + 1}`);
    try {
      const bytes = await resolveRunArtifactBytes({
        runId: input.runId,
        uri: artifact.uri,
        sha256: artifact.sha256,
        sizeBytes: artifact.sizeBytes ?? 0,
      });
      const file = await registerPublishedFile({
        userId: input.userId,
        projectId: input.projectId,
        relPath: publishedRelPath({ userId: input.userId, projectId: input.projectId, conversationId, name }),
        name,
        mime: artifact.mediaType?.trim() || "application/octet-stream",
        bytes,
        sha256: artifact.sha256,
        sourceRef: artifact.id ? `agent-artifact:${artifact.id}` : `agent-run:${input.runId}`,
        uploadMethod: "agent",
      });
      if (file.status === "unchanged") result.skipped.push(name);
      else result.published.push(name);
    } catch (error) {
      result.failed.push({ name, code: failureCode(error) });
    }
  }

  return result;
}
