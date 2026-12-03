import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ArtifactOrigin } from "@/lib/agent/runtime/artifact";

const URI_PREFIX = "biomni-artifact://sha256/";
const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const SHA_RE = /^[a-f0-9]{64}$/;

export type StagedArtifactManifest = {
  runId: string;
  ownerUserId: string;
  projectId: string;
  name: string;
  uri: string;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
  origin: ArtifactOrigin;
};

export type StageRunArtifactInput = {
  runId: string;
  ownerUserId: string;
  projectId: string;
  name: string;
  mediaType: string;
  bytes: Uint8Array;
  origin: ArtifactOrigin;
};

export class ArtifactStorageError extends Error {
  constructor(public readonly code: "invalid_artifact" | "storage_unavailable" | "integrity_mismatch" | "artifact_missing") {
    super(code);
    this.name = "ArtifactStorageError";
  }
}

function storageRoot(): string {
  const configured = process.env.BIOMNI_ARTIFACT_ROOT || join(process.cwd(), ".data", "agent-artifacts");
  if (!isAbsolute(configured)) throw new ArtifactStorageError("storage_unavailable");
  return resolve(configured);
}

function validName(name: string): string {
  // Keep the archive's 180 UTF-16-unit budget without splitting a surrogate
  // pair; malformed input must also pass Prisma's UTF-8 registration boundary.
  const safe = basename(name.toWellFormed().trim()).replace(/[\u0000-\u001f\u007f/\\]/g, "_").replace(/[. ]+$/g, "")
    .slice(0, 180).replace(/[\uD800-\uDBFF]$/, "");
  if (!safe || safe === "." || safe === "..") throw new ArtifactStorageError("invalid_artifact");
  return safe;
}

function validMediaType(mediaType: string): string {
  const normalized = mediaType.trim().toLowerCase();
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?:\s*;\s*[a-z0-9!#$&^_.+-]+=[a-z0-9!#$&^_.+-]+)*$/.test(normalized)) {
    throw new ArtifactStorageError("invalid_artifact");
  }
  return normalized;
}

async function ensureRoot(): Promise<string> {
  const root = storageRoot();
  try { await mkdir(root, { recursive: true, mode: 0o700 }); } catch { throw new ArtifactStorageError("storage_unavailable"); }
  try {
    const stat = await lstat(root);
    const canonical = await realpath(root);
    if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(canonical, root)) throw new ArtifactStorageError("storage_unavailable");
    return canonical;
  } catch (error) {
    if (error instanceof ArtifactStorageError) throw error;
    throw new ArtifactStorageError("storage_unavailable");
  }
}

/**
 * Windows: `realpath` returns the directory name as it is stored on disk, while a
 * caller that built the path from `process.cwd()` may hold a different case for
 * the same directory (`E:\workbuddy` vs `E:\WorkBuddy`). The filesystem treats
 * them as one directory, so the symlink/escape guards must too — otherwise every
 * write fails with `storage_unavailable` on a machine whose drive letter or
 * folder name differs only by case.
 */
const foldCase = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);

function samePath(a: string, b: string): boolean {
  return foldCase(a) === foldCase(b);
}

function insideRoot(root: string, candidate: string): boolean {
  const rel = relative(foldCase(root), foldCase(candidate));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

async function ensureRunDirectory(root: string, runId: string): Promise<string> {
  if (!ID_RE.test(runId)) throw new ArtifactStorageError("invalid_artifact");
  const dir = join(root, runId);
  try { await mkdir(dir, { recursive: false, mode: 0o700 }); } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "EEXIST")) {
      // A missing root/run directory is a normal first-stage case.
      try { await mkdir(dir, { recursive: true, mode: 0o700 }); } catch { throw new ArtifactStorageError("storage_unavailable"); }
    }
  }
  try {
    const stat = await lstat(dir);
    const canonical = await realpath(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink() || !insideRoot(root, canonical) || !samePath(canonical, dir)) {
      throw new ArtifactStorageError("storage_unavailable");
    }
    return dir;
  } catch (error) {
    if (error instanceof ArtifactStorageError) throw error;
    throw new ArtifactStorageError("storage_unavailable");
  }
}

/** Write immutable bytes to the controlled local store; the caller persists the returned manifest in its DB transaction. */
export async function stageRunArtifact(input: StageRunArtifactInput): Promise<StagedArtifactManifest> {
  if (!input || !ID_RE.test(input.runId) || !input.ownerUserId || !input.projectId || input.origin?.runId !== input.runId) {
    throw new ArtifactStorageError("invalid_artifact");
  }
  if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength > MAX_ARTIFACT_BYTES) throw new ArtifactStorageError("invalid_artifact");
  const name = validName(input.name);
  const mediaType = validMediaType(input.mediaType);
  const bytes = Buffer.from(input.bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const root = await ensureRoot();
  const dir = await ensureRunDirectory(root, input.runId);
  const target = join(dir, sha256);
  try {
    const handle = await open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o400);
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    try { await (await import("node:fs/promises")).chmod(target, 0o400); } catch { /* exclusive creation and integrity checks remain authoritative */ }
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "EEXIST")) {
      throw new ArtifactStorageError("storage_unavailable");
    }
    // Content-addressed path already exists: accept only identical regular file bytes.
    const existing = await readVerified(input.runId, `${URI_PREFIX}${sha256}`, sha256, bytes.byteLength);
    if (!existing.equals(bytes)) throw new ArtifactStorageError("integrity_mismatch");
  }
  return {
    runId: input.runId,
    ownerUserId: input.ownerUserId,
    projectId: input.projectId,
    name,
    uri: `${URI_PREFIX}${sha256}`,
    mediaType,
    sizeBytes: bytes.byteLength,
    sha256,
    origin: input.origin,
  };
}

/** Resolve a manifest URI only inside its run's local directory and verify the actual bytes on every read. */
export async function resolveRunArtifactBytes(input: { runId: string; uri: string; sha256: string; sizeBytes: number | bigint }): Promise<Buffer> {
  if (!ID_RE.test(input.runId) || !SHA_RE.test(input.sha256) || input.uri !== `${URI_PREFIX}${input.sha256}`) {
    throw new ArtifactStorageError("invalid_artifact");
  }
  const expectedSize = Number(input.sizeBytes);
  if (!Number.isSafeInteger(expectedSize) || expectedSize < 0 || expectedSize > MAX_ARTIFACT_BYTES) throw new ArtifactStorageError("invalid_artifact");
  return readVerified(input.runId, input.uri, input.sha256, expectedSize);
}

async function readVerified(runId: string, uri: string, sha256: string, sizeBytes: number): Promise<Buffer> {
  if (uri !== `${URI_PREFIX}${sha256}`) throw new ArtifactStorageError("invalid_artifact");
  const root = await ensureRoot();
  const dir = join(root, runId);
  const target = join(dir, sha256);
  if (!insideRoot(root, target)) throw new ArtifactStorageError("invalid_artifact");
  let handle;
  try {
    const dirStat = await lstat(dir);
    const canonicalDir = await realpath(dir);
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink() || canonicalDir !== dir || !insideRoot(root, canonicalDir)) {
      throw new ArtifactStorageError("invalid_artifact");
    }
    const fileStat = await lstat(target);
    if (!fileStat.isFile() || fileStat.isSymbolicLink()) throw new ArtifactStorageError("invalid_artifact");
    const canonicalTarget = await realpath(target);
    if (canonicalTarget !== target || !insideRoot(root, canonicalTarget)) throw new ArtifactStorageError("invalid_artifact");
    handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const openedStat = await handle.stat();
    if (!openedStat.isFile() || openedStat.size !== sizeBytes) throw new ArtifactStorageError("integrity_mismatch");
    const buffer = Buffer.alloc(sizeBytes + 1);
    let count = 0;
    while (count < buffer.length) {
      const read = await handle.read(buffer, count, buffer.length - count, null);
      if (!read.bytesRead) break;
      count += read.bytesRead;
    }
    const bytes = buffer.subarray(0, count);
    if (bytes.byteLength !== sizeBytes || createHash("sha256").update(bytes).digest("hex") !== sha256) {
      throw new ArtifactStorageError("integrity_mismatch");
    }
    return bytes;
  } catch (error) {
    if (error instanceof ArtifactStorageError) throw error;
    if (error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ArtifactStorageError("artifact_missing");
    }
    throw new ArtifactStorageError("storage_unavailable");
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
