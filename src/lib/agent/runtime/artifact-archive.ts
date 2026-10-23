/**
 * Batch artifact archive — WB-ARTIFACT-04.
 *
 * Builds a ZIP of several run artifacts the caller owns, verifying each item's
 * run/owner/project scope and its real on-disk bytes + SHA-256 before packaging.
 * The archive is an export convenience, not a claim of complete offline
 * scientific reproducibility.
 */
import { createHash } from "node:crypto";
import JSZip from "jszip";
import { getOwnedArtifact } from "@/lib/agent/runtime/artifact";
import { ArtifactStorageError, resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";

/** Maximum number of distinct artifact ids per archive request. */
export const MAX_ARCHIVE_ARTIFACTS = 20;
/** Maximum total uncompressed bytes per archive (50 MiB). */
export const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;

export const ARCHIVE_MANIFEST_ENTRY = "manifest.json";
export const ARCHIVE_MANIFEST_SCHEMA = "biogenius-artifact-archive-v1";

/** Failure modes, each mapped to an HTTP status by the route. */
export type ArchiveErrorCode =
  | "bad_request"
  | "too_many"
  | "too_large"
  | "not_found"
  | "integrity"
  | "storage_unavailable";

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
 * Reject unsafe recorded names: Zip Slip traversal (`..`), absolute paths
 * (`/…` or `\…`), drive letters (`C:…`) and control characters must never
 * become an entry name. A relative path separator in the middle (e.g.
 * `nested/folder/result.txt`) is allowed — it is flattened to its basename in
 * `uniqueEntryName`, never preserved as a path.
 */
function assertSafeDisplayName(name: string): void {
  const value = String(name ?? "");
  if (!value || value.trim() === "") throw new ArchiveError("bad_request");
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new ArchiveError("bad_request");
  // Absolute path, drive letter, or any `..` traversal segment → reject.
  if (/^[\\/]/.test(value)) throw new ArchiveError("bad_request");
  if (/^[A-Za-z]:/.test(value)) throw new ArchiveError("bad_request");
  if (value.split(/[\\/]/).some((seg) => seg === "..")) throw new ArchiveError("bad_request");
}

/**
 * Produce a flat, path-less entry name for an artifact, de-duplicating against
 * the already-used names by appending a short counter. Any path separators in
 * the original name are collapsed (basename only).
 */
function uniqueEntryName(artifactId: string, name: string, used: Set<string>): string {
  const leaf = name.split(/[\\/]/).pop() ?? name;
  const sanitized = leaf.replace(/[\u0000-\u001f\u007f/\\]/g, "_").replace(/[. ]+$/g, "").trim();
  const base = (sanitized || "artifact").slice(0, 120);
  let candidate = `artifact-${artifactId}-${base}`;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `artifact-${artifactId}-${base}-${n}`;
    n += 1;
  }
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

/**
 * Resolve, verify and package the owned artifacts into a ZIP plus a manifest.
 * Every item is scope-checked and byte/hash-verified before any entry is
 * accepted; the first violation aborts the whole archive.
 */
export async function buildArtifactArchive(
  userId: string,
  runId: string,
  ids: string[],
): Promise<ArchiveBuildResult> {
  const entries: ArchiveEntryPlan[] = [];
  const usedNames = new Set<string>();
  let totalBytes = 0;

  for (const artifactId of ids) {
    // Owner + project scoping through the owned run; null is a unified "not
    // found" for both cross-owner access and genuinely missing rows.
    const artifact = await getOwnedArtifact(userId, runId, artifactId);
    if (!artifact) throw new ArchiveError("not_found");

    assertSafeDisplayName(artifact.name);

    // Pre-load budget check: fail fast (413) before reading any payload. The
    // recorded size is a BigInt in Prisma; convert to a safe Number and guard
    // against overflow while accumulating.
    const declaredSize = Number(artifact.sizeBytes);
    if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) throw new ArchiveError("bad_request");
    const nextTotal = totalBytes + declaredSize;
    if (!Number.isSafeInteger(nextTotal) || nextTotal > MAX_ARCHIVE_BYTES) {
      throw new ArchiveError("too_large");
    }
    totalBytes = nextTotal;

    // Re-read and re-hash the real bytes on every request.
    let bytes: Buffer;
    try {
      bytes = await resolveRunArtifactBytes({
        runId: artifact.runId,
        uri: artifact.uri,
        sha256: artifact.sha256,
        sizeBytes: artifact.sizeBytes,
      });
    } catch (error) {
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

    // Defense in depth: the resolved bytes must match the recorded size.
    if (bytes.byteLength !== declaredSize) throw new ArchiveError("integrity");

    const safeEntry = uniqueEntryName(artifactId, artifact.name, usedNames);
    entries.push({
      artifactId,
      safeEntry,
      name: artifact.name,
      bytes,
      sizeBytes: bytes.byteLength,
      sha256: String(artifact.sha256 ?? "").toLowerCase(),
      mediaType: artifact.mediaType,
    });
  }

  const zip = new JSZip();
  for (const entry of entries) {
    // Flat, path-less entries only: no folders, no traversal.
    zip.file(entry.safeEntry, entry.bytes, { binary: true, date: new Date(0) });
  }
  zip.file(ARCHIVE_MANIFEST_ENTRY, manifestEntry(entries, runId, totalBytes, new Date()), { binary: true, date: new Date(0) });

  const zipBytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });

  // Post-generation verification: reload the archive and confirm the entry
  // count and the uncompressed byte total match what we wrote.
  await verifyArchive(zipBytes, entries, totalBytes);

  return { zipBytes, entries, totalBytes };
}

async function verifyArchive(zipBytes: Uint8Array, entries: ArchiveEntryPlan[], expectedTotal: number): Promise<void> {
  let reloaded: JSZip;
  try {
    reloaded = await JSZip.loadAsync(zipBytes);
  } catch {
    throw new ArchiveError("storage_unavailable");
  }
  const files = Object.keys(reloaded.files).filter((path) => !reloaded.files[path].dir);
  if (files.length !== entries.length + 1) throw new ArchiveError("storage_unavailable");

  let actualTotal = 0;
  for (const entry of entries) {
    const obj = reloaded.file(entry.safeEntry);
    if (!obj || obj.dir) throw new ArchiveError("storage_unavailable");
    const content = await obj.async("uint8array");
    if (content.byteLength !== entry.sizeBytes) throw new ArchiveError("integrity");
    if (createHash("sha256").update(content).digest("hex") !== entry.sha256) throw new ArchiveError("integrity");
    actualTotal += content.byteLength;
  }
  const manifestObj = reloaded.file(ARCHIVE_MANIFEST_ENTRY);
  if (!manifestObj || manifestObj.dir) throw new ArchiveError("storage_unavailable");
  const manifestBytes = await manifestObj.async("uint8array");
  actualTotal += manifestBytes.byteLength;

  if (!Number.isSafeInteger(actualTotal) || actualTotal !== expectedTotal + manifestBytes.byteLength) {
    throw new ArchiveError("integrity");
  }
}
