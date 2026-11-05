import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { prisma } from "@/lib/db";
import { blobRoot } from "@/lib/files";

/**
 * WB5S — approved input staging to the isolated A1 project-private directory.
 *
 * A routed Biomni tool drafts an A1 plan; the user binds real project files
 * (params.inputFileIds) and the approval snapshot's `inputHash` pins those ids
 * and their SHA-256. This module is the execution-time contract that turns the
 * ids back into REAL bytes and refuses to run when the bytes cannot be proven
 * to match the approved content:
 *
 *   1. server-side scope binding — every id resolves to a ProjectFile owned by
 *      the approving owner/project; missing, cross-owner and duplicate ids are
 *      refused (fail-closed, never silently dropped);
 *   2. real-byte verification — the source blob is opened O_NOFOLLOW, its size
 *      and SHA-256 are re-derived and compared to the approved record
 *      ("read before" the stage);
 *   3. symlink / hardlink substitution rejection — symlinks below the
 *      server-owned blob root, a link count > 1, or a realpath mismatch
 *      refuse the stage;
 *   4. budget — total staged bytes and file count are bounded;
 *   5. optional local staging + "read after" — when a staging root is supplied,
 *      the verified bytes are written into `<root>/<runId>/inputs/` and re-read,
 *      re-hashed and re-sized so the copy the A1 will consume provably matches
 *      the approved content.
 *
 * The snapshot carries IDENTITY ONLY (fileId/name/sha256/sizeBytes/isolation).
 * Host paths and proof booleans are never persisted and never accepted from a
 * caller. The selected approved-scientific-vault-v1 consumer transfers
 * reverified bytes through the authenticated broker protocol; ordinary A1
 * calls still fail closed because a file name in a prompt is not a mount.
 */

export const STAGED_INPUTS_SNAPSHOT_SCHEMA = 1;

/** V3.8 WB5S: no verified Linux mount consumer exists to upgrade to. */
export type StagedInputIsolation = "contract_only";

/** Identity-only staged input entry persisted with the run evidence. */
export type StagedInputEntry = {
  fileId: string;
  name: string;
  /** SHA-256 of the REAL bytes re-derived at execution time. */
  sha256: string;
  /** Byte size of the REAL bytes re-derived at execution time. */
  sizeBytes: number;
  isolation: StagedInputIsolation;
};

export type StagedInputsSnapshot = {
  schema: typeof STAGED_INPUTS_SNAPSHOT_SCHEMA;
  runId: string;
  ownerId: string;
  projectId: string;
  inputHash: string;
  revision: number;
  inputs: StagedInputEntry[];
};

export class StagedInputError extends Error {
  constructor(readonly code: string, message = code) {
    super(message);
    this.name = "StagedInputError";
  }
}

const SHA256 = /^[a-f0-9]{64}$/;
/** Mirrors the task-card confirm cap (`inputFileIds` slice(0, 12)). */
export const MAX_STAGED_INPUT_FILES = 12;
const DEFAULT_MAX_STAGED_INPUT_BYTES = 256 * 1024 * 1024;

function fail(code: string, message?: string): never {
  throw new StagedInputError(code, message);
}

/* ------------------------------------------------------------------ *
 * Selection (worker side, untrusted-data boundary)
 * ------------------------------------------------------------------ */

/** Whether the approved params pin at least one input file. */
export function hasStagedInputs(params: Record<string, unknown>): boolean {
  return Array.isArray(params.inputFileIds) && (params.inputFileIds as unknown[]).length > 0;
}

/**
 * Strictly read inputFileIds: anything that is not an array of non-empty
 * strings refuses, so a malformed id can never be silently skipped.
 */
export function selectedInputFileIds(params: Record<string, unknown>): string[] {
  const raw = params.inputFileIds;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) fail("input_staging_invalid_id", "inputFileIds 必须是字符串数组");
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !item.trim()) fail("input_staging_invalid_id", "inputFileIds 含非字符串或空 ID");
    ids.push(item);
  }
  return ids;
}

/* ------------------------------------------------------------------ *
 * Stage (execution side): ids -> real bytes -> identity snapshot
 * ------------------------------------------------------------------ */

export type StageApprovedInputsInput = {
  runId: string;
  ownerId: string;
  projectId: string;
  inputHash: string;
  revision: number;
  params: Record<string, unknown>;
  /** Inject for tests; defaults to the blobs root. */
  blobsRoot?: string;
  /** When set, the verified bytes are also staged and re-verified locally. */
  stagingRoot?: string;
  maxInputBytes?: number;
  maxFiles?: number;
};

export type StagedInputsResult = {
  snapshot: StagedInputsSnapshot;
  /** Absolute path of each locally staged copy (empty without stagingRoot). */
  stagedPaths: Record<string, string>;
};

export async function stageApprovedInputs(input: StageApprovedInputsInput): Promise<StagedInputsResult> {
  const ids = selectedInputFileIds(input.params);
  if (ids.length === 0) {
    return { snapshot: emptySnapshot(input), stagedPaths: {} };
  }
  const maxFiles = input.maxFiles ?? MAX_STAGED_INPUT_FILES;
  const maxInputBytes = input.maxInputBytes ?? Number(process.env.BIOGENIUS_STAGED_INPUT_MAX_BYTES ?? DEFAULT_MAX_STAGED_INPUT_BYTES);
  if (!Number.isSafeInteger(maxInputBytes) || maxInputBytes <= 0) fail("input_staging_budget_exceeded", "输入字节预算配置非法");

  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) fail("input_staging_duplicate_id", `重复的输入文件 ID：${id}`);
    seen.add(id);
  }
  if (ids.length > maxFiles) fail("input_staging_too_many_files", `输入文件数 ${ids.length} 超过上限 ${maxFiles}`);

  const files = await prisma.projectFile.findMany({
    where: { id: { in: ids }, projectId: input.projectId, project: { userId: input.ownerId } },
    select: { id: true, name: true, relPath: true, size: true, sha256: true },
  });
  const byId = new Map(files.map((file) => [file.id, file]));
  for (const id of ids) {
    if (byId.has(id)) continue;
    // Distinguish "gone" from "belongs to someone else" — both refuse, but the
    // code must say which, so cross-owner replay is auditable rather than
    // silently rewritten as a missing row.
    const other = await prisma.projectFile.findUnique({ where: { id }, select: { projectId: true } });
    if (other) fail("input_staging_cross_owner", `输入文件 ${id} 不属于批准 owner/project`);
    fail("input_staging_missing_id", `输入文件 ${id} 不存在`);
  }

  // Packaged Worker releases link their server-owned blobs root to the shared
  // upload directory. Pin that real directory before resolving any DB path.
  const root = input.blobsRoot ?? await realpath(blobRoot());
  const inputs: StagedInputEntry[] = [];
  const stagedPaths: Record<string, string> = {};
  let totalBytes = 0;
  for (const id of ids) {
    const file = byId.get(id)!;
    if (!SHA256.test(file.sha256) || file.size <= BigInt(0)) fail("input_staging_invalid_id", `输入文件 ${id} 记录非法（size/hash）`);
    if (file.size > BigInt(maxInputBytes - totalBytes)) fail("input_staging_budget_exceeded", "输入文件总字节超过预算");
    const bytes = await readVerifiedBytes({ file, root, ownerId: input.ownerId, projectId: input.projectId });
    totalBytes += bytes.length;
    inputs.push({ fileId: file.id, name: file.name, sha256: file.sha256.toLowerCase(), sizeBytes: bytes.length, isolation: "contract_only" });
    if (input.stagingRoot) {
      stagedPaths[file.id] = await stageBytesToDirectory({ root: input.stagingRoot, runId: input.runId, fileId: file.id, bytes });
    }
  }
  return {
    snapshot: {
      schema: STAGED_INPUTS_SNAPSHOT_SCHEMA,
      runId: input.runId,
      ownerId: input.ownerId,
      projectId: input.projectId,
      inputHash: input.inputHash,
      revision: input.revision,
      inputs,
    },
    stagedPaths,
  };
}

function emptySnapshot(input: { runId: string; ownerId: string; projectId: string; inputHash: string; revision: number }): StagedInputsSnapshot {
  return {
    schema: STAGED_INPUTS_SNAPSHOT_SCHEMA,
    runId: input.runId,
    ownerId: input.ownerId,
    projectId: input.projectId,
    inputHash: input.inputHash,
    revision: input.revision,
    inputs: [],
  };
}

/* ------------------------------------------------------------------ *
 * "Read before": source bytes must match the approved record
 * ------------------------------------------------------------------ */

async function readVerifiedBytes(input: {
  file: { relPath: string; size: bigint; sha256: string };
  root: string;
  ownerId: string;
  projectId: string;
}): Promise<Buffer> {
  const storedRelative = input.file.relPath.replaceAll("\\", "/");
  if (isAbsolute(input.file.relPath) || storedRelative.split("/").some((part) => part === ".." || part === "." || !part)) {
    fail("input_staging_path_invalid", "输入文件路径非法");
  }
  const path = resolve(input.root, storedRelative);
  const rel = relative(input.root, path);
  if (rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) fail("input_staging_path_invalid", "输入文件路径越界");
  // Uploads live under their owner/project. A DB row pointing outside that
  // prefix is a cross-scope row, refused even when the path is otherwise safe.
  const ownerPrefix = `${input.ownerId}/${input.projectId}/`;
  if (!storedRelative.startsWith(ownerPrefix)) fail("input_staging_cross_owner", "输入文件 relPath 超出 owner/project 范围");
  for (let current = path; ; current = dirname(current)) {
    const stat = await lstat(current);
    if (stat.isSymbolicLink()) fail("input_staging_symlink", "输入文件路径含符号链接");
    if (current === input.root) break;
  }
  if ((await realpath(path)) !== path) fail("input_staging_path_invalid", "输入文件 realpath 与声明路径不符");
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let bytes: Buffer;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) fail("input_staging_path_invalid", "输入文件不是普通文件");
    if (stat.nlink > 1) fail("input_staging_hardlink", "输入文件存在硬链接替换");
    if (BigInt(stat.size) !== input.file.size) fail("input_staging_size_changed", "输入文件大小与批准记录不符");
    bytes = Buffer.alloc(Number(input.file.size));
    let count = 0;
    while (count < bytes.length) {
      const read = await handle.read(bytes, count, bytes.length - count, null);
      if (!read.bytesRead) break;
      count += read.bytesRead;
    }
    if (count !== Number(input.file.size)) fail("input_staging_size_changed", "输入文件读取字节数与批准记录不符");
  } finally {
    await handle.close();
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== input.file.sha256.toLowerCase()) fail("input_staging_hash_changed", "输入文件内容与批准 hash 不符");
  return bytes;
}

/* ------------------------------------------------------------------ *
 * "Read after": the staged copy must match the approved bytes
 * ------------------------------------------------------------------ */

async function stageBytesToDirectory(input: { root: string; runId: string; fileId: string; bytes: Buffer }): Promise<string> {
  const dir = resolve(input.root, input.runId, "inputs");
  await mkdir(dir, { recursive: true });
  const stagedPath = resolve(dir, input.fileId);
  // Refuse a pre-existing symlink at the destination before writing through it.
  try {
    const existing = await lstat(stagedPath);
    if (existing.isSymbolicLink()) fail("input_staging_symlink", "staging 目标已是符号链接");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await writeFile(stagedPath, input.bytes);
  const handle = await open(stagedPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink > 1) fail("input_staging_hardlink", "staging 目标被符号/硬链接替换");
    if (BigInt(stat.size) !== BigInt(input.bytes.length)) fail("input_staging_size_changed", "staging 后大小变化");
    const after = Buffer.alloc(input.bytes.length);
    let count = 0;
    while (count < after.length) {
      const read = await handle.read(after, count, after.length - count, null);
      if (!read.bytesRead) break;
      count += read.bytesRead;
    }
    if (count !== input.bytes.length) fail("input_staging_size_changed", "staging 后读取字节数不符");
    const before = createHash("sha256").update(input.bytes).digest("hex");
    const afterHash = createHash("sha256").update(after).digest("hex");
    if (afterHash !== before) fail("input_staging_hash_changed", "staging 后 hash 变化");
  } finally {
    await handle.close();
  }
  return stagedPath;
}

/* ------------------------------------------------------------------ *
 * Parse (RPC/worker side): strict, identity-only, rejects client injection
 * ------------------------------------------------------------------ */

const ENTRY_KEYS = new Set(["fileId", "name", "sha256", "sizeBytes", "isolation"]);
const SNAPSHOT_KEYS = new Set(["schema", "runId", "ownerId", "projectId", "inputHash", "revision", "inputs"]);

export function parseStagedInputs(raw: unknown): StagedInputsSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.schema !== STAGED_INPUTS_SNAPSHOT_SCHEMA) return null;
  if (Object.keys(record).some((key) => !SNAPSHOT_KEYS.has(key))) return null;
  if (typeof record.runId !== "string" || !record.runId.trim()) return null;
  if (typeof record.ownerId !== "string" || !record.ownerId.trim()) return null;
  if (typeof record.projectId !== "string" || !record.projectId.trim()) return null;
  if (typeof record.inputHash !== "string" || !SHA256.test(record.inputHash)) return null;
  if (!Number.isSafeInteger(record.revision) || (record.revision as number) < 1) return null;
  if (!Array.isArray(record.inputs) || record.inputs.length > MAX_STAGED_INPUT_FILES) return null;
  const inputs: StagedInputEntry[] = [];
  const seen = new Set<string>();
  for (const entry of record.inputs) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const item = entry as Record<string, unknown>;
    if (Object.keys(item).some((key) => !ENTRY_KEYS.has(key))) return null; // hostPath/proof/... -> reject
    if (typeof item.fileId !== "string" || !item.fileId.trim() || seen.has(item.fileId)) return null;
    seen.add(item.fileId);
    if (typeof item.name !== "string" || !item.name.trim()) return null;
    if (typeof item.sha256 !== "string" || !SHA256.test(item.sha256)) return null;
    if (!Number.isSafeInteger(item.sizeBytes) || (item.sizeBytes as number) <= 0) return null;
    if (item.isolation !== "contract_only") return null;
    inputs.push({
      fileId: item.fileId,
      name: item.name,
      sha256: item.sha256,
      sizeBytes: item.sizeBytes as number,
      isolation: item.isolation,
    });
  }
  return {
    schema: STAGED_INPUTS_SNAPSHOT_SCHEMA,
    runId: record.runId,
    ownerId: record.ownerId,
    projectId: record.projectId,
    inputHash: record.inputHash,
    revision: record.revision as number,
    inputs,
  };
}

/* ------------------------------------------------------------------ *
 * Fail-closed mount gate (mirrors reference_mount_adapter_unavailable)
 * ------------------------------------------------------------------ */

/**
 * Default production gate for general staged inputs. Non-empty snapshots
 * require one of the explicitly selected, server-controlled consumers: the
 * fixed reviewed-inline tool protocol or the approved scientific vault. The
 * vault is independently gated by A1 mode and its environment policy.
 */
export function approveStagedInputsOrThrow(snapshot: StagedInputsSnapshot, consumer?: "reviewed-inline-sandbox-v1" | "approved-scientific-vault-v1"): void {
  if (snapshot.inputs.length === 0) return;
  // This fixed consumer rereads the owned upload, verifies the frozen hash,
  // and sends bounded DNA bytes as stdin arguments, not a host path or mount.
  if (consumer === "reviewed-inline-sandbox-v1" && snapshot.inputs.length === 1) return;
  // The selected A1 vault protocol is the only consumer allowed to receive
  // arbitrary approved input bytes. Its adapter re-reads and verifies the
  // owned uploads before HTTP and the RPC broker exposes them only inside the
  // isolated project directory.
  if (consumer === "approved-scientific-vault-v1") return;
  fail("input_staging_adapter_unavailable");
}
