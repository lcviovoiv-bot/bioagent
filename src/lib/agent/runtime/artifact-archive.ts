/**
 * Batch artifact archive — WB-ARTIFACT-04 (WB-ZIP-08 hardening).
 *
 * Builds a ZIP of several run artifacts the caller owns, verifying each item's
 * run/owner/project scope and its real on-disk bytes + SHA-256 before packaging.
 * The archive is an export convenience, not a claim of complete offline
 * scientific reproducibility.
 *
 * Resource budget (WB-ZIP-08): the ZIP *metadata* is just as attackable as the
 * payload. A single-file byte cap is not an archive budget, so every dimension
 * is bounded and rejected **before** any allocation or byte read:
 *   - entry count (`MAX_ARCHIVE_ARTIFACTS`),
 *   - entry / recorded-name length (`MAX_ENTRY_NAME_CHARS`,
 *     `MAX_ARTIFACT_NAME_CHARS`, `MAX_ARTIFACT_ID_CHARS`) which in turn bounds
 *     the ZIP central directory and any extra-field/comment growth,
 *   - aggregate uncompressed payload (`MAX_ARCHIVE_BYTES`),
 *   - aggregate metadata + manifest (`MAX_ARCHIVE_METADATA_BYTES`),
 *   - total compressed ZIP output (`MAX_ARCHIVE_ZIP_BYTES`),
 *   - read concurrency is serialized (`MAX_ARCHIVE_READ_CONCURRENCY === 1`).
 */
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { getOwnedArtifact } from "@/lib/agent/runtime/artifact";
import { ArtifactStorageError, resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";

/** Maximum number of distinct artifact ids per archive request. */
export const MAX_ARCHIVE_ARTIFACTS = 20;
/** Maximum total uncompressed payload bytes per archive (50 MiB). */
export const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
/** Maximum total ZIP output bytes: payload + entries + central directory + manifest. */
export const MAX_ARCHIVE_ZIP_BYTES = MAX_ARCHIVE_BYTES + 2 * 1024 * 1024;
/** Maximum metadata budget (entry names + recorded names + manifest) per archive. */
export const MAX_ARCHIVE_METADATA_BYTES = 256 * 1024;
/** Server-side recorded display-name cap, aligned with `artifact-storage.validName`. */
export const MAX_ARTIFACT_NAME_CHARS = 180;
/** Artifact id cap (Prisma cuid is ~25 chars; an upper bound keeps entry names sane). */
export const MAX_ARTIFACT_ID_CHARS = 128;
/** Flat ZIP entry name cap; keeps the central directory and extra fields bounded. */
export const MAX_ENTRY_NAME_CHARS = 240;
/** Payload reads are strictly serialized inside a single archive build. */
export const MAX_ARCHIVE_READ_CONCURRENCY = 1;
/**
 * Maximum UTF-8 byte length of a single `mediaType` string recorded into the
 * manifest. A well-formed media type is short (`text/plain`, `application/pdf`
 * …), but the DB row is attacker-influenceable and `manifestEntry` embeds it
 * verbatim. A per-field byte cap keeps the aggregate manifest budget honest.
 */
export const MAX_MEDIA_TYPE_BYTES = 200;

export const ARCHIVE_MANIFEST_ENTRY = "manifest.json";
export const ARCHIVE_MANIFEST_SCHEMA = "biogenius-artifact-archive-v1";

const ID_RE = /^[A-Za-z0-9_-]+$/;
/** Fixed-size portion of a ZIP central directory entry (header + fixed fields). */
const CENTRAL_DIR_ENTRY_OVERHEAD = 46;
/** Per-entry manifest JSON overhead (field keys, punctuation, whitespace). */
const MANIFEST_ENTRY_PER_ENTRY_OVERHEAD = 256;
/** Conservative reserved budget for the manifest envelope (schema, runId, …). */
const MANIFEST_ENVELOPE_BUDGET = 512;

/** Failure modes, each mapped to an HTTP status by the route. */
export type ArchiveErrorCode =
  | "bad_request"
  | "too_many"
  | "too_large"
  | "not_found"
  | "integrity"
  | "storage_unavailable"
  | "busy"
  | "client_disconnect";

export class ArchiveError extends Error {
  constructor(public readonly code: ArchiveErrorCode, message?: string) {
    super(message ?? code);
    this.name = "ArchiveError";
  }
}

export type ParseArchiveIdsResult =
  | { ok: true; ids: string[] }
  | { ok: false; reason: "missing" | "empty" | "duplicate" | "too_many" };

/**
 * Parse and validate the `ids` query value. Never throws — a violation returns
 * `{ ok: false, reason }` so the route can map it to a 400/413.
 */
export function parseArchiveIds(raw: string | null): ParseArchiveIdsResult {
  if (raw === null || raw.trim() === "") return { ok: false, reason: raw === null ? "missing" : "empty" };
  const value = raw.trim();
  const ids = value.split(",").map((id) => id.trim());
  if (ids.some((id) => id === "")) return { ok: false, reason: "empty" };
  if (new Set(ids).size !== ids.length) return { ok: false, reason: "duplicate" };
  if (ids.length > MAX_ARCHIVE_ARTIFACTS) return { ok: false, reason: "too_many" };
  return { ok: true, ids };
}

/**
 * Reject unsafe recorded names before any byte is read: Zip Slip traversal
 * (`..`), absolute paths (`/…` or `\…`), drive letters (`C:…`), control
 * characters and over-long names. A relative path separator in the middle is
 * allowed — it is flattened to its basename in `uniqueEntryName`, never
 * preserved as a path.
 */
function assertSafeDisplayName(name: string): void {
  const value = String(name ?? "");
  if (!value || value.trim() === "") throw new ArchiveError("bad_request");
  if (value.length > MAX_ARTIFACT_NAME_CHARS) throw new ArchiveError("bad_request");
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new ArchiveError("bad_request");
  if (/^[\\/]/.test(value)) throw new ArchiveError("bad_request");
  if (/^[A-Za-z]:/.test(value)) throw new ArchiveError("bad_request");
  if (value.split(/[\\/]/).some((seg) => seg === "..")) throw new ArchiveError("bad_request");
}

/** Artifact ids must look like the cuid-style ids Prisma produces; reject junk. */
function assertValidArtifactId(artifactId: string): void {
  if (!artifactId || artifactId.length > MAX_ARTIFACT_ID_CHARS || !ID_RE.test(artifactId)) {
    throw new ArchiveError("bad_request");
  }
}

/** UTF-8 byte length of a string, never a JS `string.length` character count. */
function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

/**
 * Reject an unsafe `mediaType` before any payload byte is read. The DB row is
 * attacker-influenceable, so the manifest must not trust it: it has to be a
 * non-empty string whose UTF-8 byte length fits `MAX_MEDIA_TYPE_BYTES`. The
 * byte cap (not a character cap) is what keeps the aggregate manifest budget
 * sound for multi-byte Unicode input.
 */
function assertSafeMediaType(mediaType: unknown): string {
  if (typeof mediaType !== "string") throw new ArchiveError("bad_request");
  const value = mediaType.trim();
  if (!value) throw new ArchiveError("bad_request");
  if (utf8ByteLength(value) > MAX_MEDIA_TYPE_BYTES) throw new ArchiveError("too_large");
  return value;
}

/**
 * Produce a flat, path-less entry name for an artifact, de-duplicating against
 * the already-used names by appending a short counter. The result is hard-clamped
 * to `MAX_ENTRY_NAME_CHARS` so the ZIP filename field and central directory stay
 * bounded regardless of the recorded id/name.
 */
function uniqueEntryName(artifactId: string, name: string, used: Set<string>): string {
  const leaf = name.split(/[\\/]/).pop() ?? name;
  const sanitized = leaf.replace(/[\u0000-\u001f\u007f/\\]/g, "_").replace(/[. ]+$/g, "").trim();
  const base = sanitized || "artifact";
  const prefix = `artifact-${artifactId}-`;
  // Reserve room for the dedupe counter suffix (`-999…`) without exceeding the cap.
  const baseBudget = Math.max(1, MAX_ENTRY_NAME_CHARS - prefix.length - 12);
  // Keep the existing UTF-16 budget without leaving an unpaired surrogate in
  // the ZIP name (the UTF-8 ZIP encoder would silently replace that code unit).
  const clipped = base.toWellFormed().slice(0, baseBudget).replace(/[\uD800-\uDBFF]$/, "");
  let candidate = `${prefix}${clipped}`;
  let n = 2;
  while (used.has(candidate)) {
    const suffix = `-${n}`;
    candidate = `${prefix}${clipped.slice(0, Math.max(1, baseBudget - suffix.length)).replace(/[\uD800-\uDBFF]$/, "")}${suffix}`;
    n += 1;
  }
  if (candidate.length > MAX_ENTRY_NAME_CHARS) throw new ArchiveError("too_large");
  used.add(candidate);
  return candidate;
}

export type ArchiveEntryPlan = {
  artifactId: string;
  safeEntry: string;
  name: string;
  bytes: Buffer;
  sizeBytes: number;
  sha256: string;
  mediaType: string;
};

export type ArchiveBuildResult = {
  zipBytes: Uint8Array;
  entries: ArchiveEntryPlan[];
  totalBytes: number;
};

type ManifestEntry = {
  artifactId: string;
  name: string;
  entry: string;
  bytes: number;
  sha256: string;
  mediaType: string;
};

function manifestEntry(entries: ArchiveEntryPlan[], runId: string, totalBytes: number, generatedAt: Date): string {
  const body = {
    schema: ARCHIVE_MANIFEST_SCHEMA,
    runId,
    generatedAt: generatedAt.toISOString(),
    artifactCount: entries.length,
    totalBytes,
    entries: entries.map((e): ManifestEntry => ({
      artifactId: e.artifactId,
      name: e.name,
      entry: e.safeEntry,
      bytes: e.sizeBytes,
      sha256: e.sha256,
      mediaType: e.mediaType,
    })),
  };
  return JSON.stringify(body, null, 2);
}

function checkSignal(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new ArchiveError("client_disconnect");
}

async function awaitConnected<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    const value = await operation;
    checkSignal(signal);
    return value;
  } catch (error) {
    checkSignal(signal);
    throw error;
  }
}

/**
 * Resolve, verify and package the owned artifacts into a ZIP plus a manifest.
 *
 * Two phases keep the budget promise honest: phase 1 resolves only *metadata*
 * (scope + name + declared size) and rejects any violation **before a single
 * payload byte is allocated or read**; phase 2 then reads and re-hashes bytes
 * serially. Every item is scope-checked and byte/hash-verified; the first
 * violation aborts the whole archive.
 */
const archiveState = globalThis as typeof globalThis & { __artifactArchiveActive?: boolean };

export async function buildArtifactArchive(
  userId: string,
  runId: string,
  ids: string[],
  signal?: AbortSignal,
): Promise<ArchiveBuildResult> {
  checkSignal(signal);
  // A single active archive per process bounds concurrent payload and worker
  // allocations. Other server processes each have their own independent slot.
  if (archiveState.__artifactArchiveActive) throw new ArchiveError("busy");
  archiveState.__artifactArchiveActive = true;
  try {
    return await buildArtifactArchiveInSlot(userId, runId, ids, signal);
  } finally {
    archiveState.__artifactArchiveActive = false;
  }
}

async function buildArtifactArchiveInSlot(
  userId: string,
  runId: string,
  ids: string[],
  signal?: AbortSignal,
): Promise<ArchiveBuildResult> {
  checkSignal(signal);

  // Phase 1 — metadata-only budget gate (no payload bytes read).
  type OwnedArtifactRow = NonNullable<Awaited<ReturnType<typeof getOwnedArtifact>>>;
  const usedNames = new Set<string>();
  const plans: Array<{ artifact: OwnedArtifactRow; declaredSize: number; safeEntry: string; mediaType: string }> = [];
  let totalBytes = 0;
  let metadataBytes = 0;

  for (const artifactId of ids) {
    checkSignal(signal);
    assertValidArtifactId(artifactId);

    // Owner + project + run scoping through the owned run; null is a unified
    // "not found" for cross-owner, cross-project, cross-run and missing rows.
    const artifact = await awaitConnected(getOwnedArtifact(userId, runId, artifactId), signal);
    if (!artifact) throw new ArchiveError("not_found");

    assertSafeDisplayName(artifact.name);
    // Validate the manifest's `mediaType` field now — before any byte read — so
    // an unbounded type cannot silently blow past the manifest budget.
    const mediaType = assertSafeMediaType(artifact.mediaType);

    const declaredSize = Number(artifact.sizeBytes);
    if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) throw new ArchiveError("bad_request");
    const nextTotal = totalBytes + declaredSize;
    if (!Number.isSafeInteger(nextTotal) || nextTotal > MAX_ARCHIVE_BYTES) {
      // Reject before reading this (or any later) artifact's bytes.
      throw new ArchiveError("too_large");
    }
    totalBytes = nextTotal;

    const safeEntry = uniqueEntryName(artifactId, artifact.name, usedNames);
    // Budget the *UTF-8 bytes* of every dynamic field the manifest will embed —
    // recorded name, flat entry name and mediaType — plus fixed entry overhead.
    // Counting characters instead of bytes would let multi-byte Unicode slip
    // past the manifest budget.
    metadataBytes +=
      utf8ByteLength(safeEntry) +
      utf8ByteLength(artifact.name) +
      utf8ByteLength(mediaType) +
      CENTRAL_DIR_ENTRY_OVERHEAD +
      MANIFEST_ENTRY_PER_ENTRY_OVERHEAD;
    if (metadataBytes + MANIFEST_ENVELOPE_BUDGET > MAX_ARCHIVE_METADATA_BYTES) {
      throw new ArchiveError("too_large");
    }

    plans.push({ artifact, declaredSize, safeEntry, mediaType });
  }

  // Phase 2 — serialized, verified byte reads (`MAX_ARCHIVE_READ_CONCURRENCY === 1`).
  const entries: ArchiveEntryPlan[] = [];
  for (const plan of plans) {
    checkSignal(signal);
    let bytes: Buffer;
    try {
      bytes = await resolveRunArtifactBytes({
        runId: plan.artifact.runId,
        uri: plan.artifact.uri,
        sha256: plan.artifact.sha256,
        sizeBytes: plan.artifact.sizeBytes,
      });
    } catch (error) {
      checkSignal(signal);
      if (error instanceof ArtifactStorageError) {
        throw new ArchiveError(
          error.code === "integrity_mismatch"
            ? "integrity"
            : error.code === "artifact_missing"
              ? "not_found"
              : "storage_unavailable",
        );
      }
      throw new ArchiveError("storage_unavailable");
    }
    checkSignal(signal);

    // Defense in depth: real bytes must match the recorded size and hash. The
    // storage layer already re-hashes; we re-check size here and re-hash again
    // during post-generation verification — never trust metadata alone.
    if (bytes.byteLength !== plan.declaredSize) throw new ArchiveError("integrity");

    entries.push({
      artifactId: plan.artifact.id,
      safeEntry: plan.safeEntry,
      name: plan.artifact.name,
      bytes,
      sizeBytes: bytes.byteLength,
      sha256: String(plan.artifact.sha256 ?? "").toLowerCase(),
      mediaType: plan.mediaType,
    });
  }

  checkSignal(signal);

  const manifest = manifestEntry(entries, runId, totalBytes, new Date());
  const zipBytes = await generateAndVerifyArchive(entries, manifest, totalBytes, signal);
  checkSignal(signal);
  return { zipBytes, entries, totalBytes };
}

// The worker owns both compression and verification, so disconnect and timeout
// can stop either stage. No transfer list is used for input: callers retain
// entries[].bytes. At most one worker and 50 MiB input per process are admitted;
// cloned buffers and ZIP/decompression output consume additional bounded memory.
const ARCHIVE_WORKER_DEADLINE_MS = 120_000;
/** Start the archive worker without propagating server credentials or preloads. */
export function createArchiveWorker(workerData: unknown, workerPath = join(process.cwd(), "src/lib/agent/runtime/artifact-archive-worker.cjs")): Worker {
  const nodeEnv = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test" ? process.env.NODE_ENV : "production";
  return new Worker(workerPath, {
    workerData,
    env: { NODE_ENV: nodeEnv },
    execArgv: [],
  });
}
async function generateAndVerifyArchive(
  entries: ArchiveEntryPlan[], manifest: string, totalBytes: number, signal?: AbortSignal,
): Promise<Uint8Array> {
  checkSignal(signal);
  let worker: Worker;
  try {
    worker = createArchiveWorker({ entries, manifest, manifestEntry: ARCHIVE_MANIFEST_ENTRY, totalBytes, maxZipBytes: MAX_ARCHIVE_ZIP_BYTES });
  } catch {
    checkSignal(signal);
    throw new ArchiveError("storage_unavailable");
  }
  let result: { ok: boolean; zipBytes?: Uint8Array; code?: string } | undefined;
  let failed = false;
  let timedOut = false;
  let termination: Promise<number | undefined> | undefined;
  const stop = () => { termination ??= worker.terminate().catch(() => { failed = true; return undefined; }); };
  const onAbort = () => { stop(); };
  worker.on("message", (message) => {
    if (message?.stage === "generate" || message?.stage === "load" || message?.stage === "verify-entry") {
      if (signal?.aborted || timedOut) { stop(); return; }
      try { worker.postMessage("continue"); } catch { failed = true; stop(); }
    } else {
      result = message;
    }
  });
  worker.on("error", () => { failed = true; });
  const exited = new Promise<number>((resolve) => worker.once("exit", resolve));
  signal?.addEventListener("abort", onAbort, { once: true });
  const deadline = setTimeout(() => { timedOut = true; stop(); }, ARCHIVE_WORKER_DEADLINE_MS);
  if (signal?.aborted) stop();
  try {
    const code = await exited;
    if (termination) await termination;
    checkSignal(signal);
    if (timedOut || failed || code !== 0 || !result) throw new ArchiveError("storage_unavailable");
    if (!result.ok) {
      const errorCode = result.code === "too_large" || result.code === "integrity" ? result.code : "storage_unavailable";
      throw new ArchiveError(errorCode);
    }
    if (!(result.zipBytes instanceof Uint8Array) || result.zipBytes.byteLength > MAX_ARCHIVE_ZIP_BYTES) {
      throw new ArchiveError("storage_unavailable");
    }
    checkSignal(signal);
    return result.zipBytes;
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener("abort", onAbort);
  }
}
