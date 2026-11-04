/**
 * Filesystem I/O for `data://` references.
 *
 * `core.ts` decides *what* a `data://<root>/<path>` reference means; this module
 * is the only place that turns one into a file descriptor, a directory listing
 * or a byte stream. Object storage, the data lake, the reference library and the
 * knowledge base all go through here, so they share:
 *
 *   - one addressing scheme (`data://object-store/...`, `data://knowledge/...`);
 *   - one containment rule (resolved path must stay under the configured root);
 *   - one write policy (the data lake and the reference library are read-only).
 *
 * The module resolves roots from the environment on every call rather than at
 * import time, so a test can change `OBJECT_STORE_ROOT` between cases and a
 * server that starts before its mounts appear is not baked into a stale path.
 */

import { readdirSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { REFERENCE_ROOT_AMBIGUOUS, referenceRoots } from "@/lib/references/root";
import {
  defaultRoots,
  normalizeRelativePath,
  resolveDataRef,
  toDataRef,
  type DataRootKind,
  type DataRoots,
} from "./core";

/** Roots whose contents are inputs to a run: a write would corrupt reference data. */
const READ_ONLY_ROOTS: ReadonlySet<DataRootKind> = new Set<DataRootKind>(["data-lake", "reference"]);

const KIND_TO_FIELD: Record<DataRootKind, keyof DataRoots> = {
  "object-store": "objectStore",
  "data-lake": "dataLake",
  reference: "reference",
  knowledge: "knowledge",
};

export interface DataIoOptions {
  /** Overrides for individual roots; anything omitted falls back to the environment. */
  roots?: Partial<DataRoots>;
  /** Base directory that relative roots resolve against. Defaults to `process.cwd()`. */
  cwd?: string;
}

export interface ResolvedDataPath {
  kind: DataRootKind;
  /** Configured root, normalised to forward slashes. */
  root: string;
  /** Absolute root on disk. */
  rootAbs: string;
  relativePath: string;
  /** Absolute path on disk; guaranteed to sit inside `rootAbs`. */
  abs: string;
  readOnly: boolean;
}

export interface DataDirEntry {
  name: string;
  kind: "file" | "directory";
  sizeBytes: number;
}

export interface DataStat {
  sizeBytes: number;
  isFile: boolean;
  isDirectory: boolean;
  modifiedAt: Date;
}

const ROOT_FIELDS: ReadonlyArray<keyof DataRoots> = ["objectStore", "dataLake", "reference", "knowledge"];

/**
 * Roots from the environment, preferring the names this repo already sets.
 *
 * `core.defaultRoots` documents the canonical names; the aliases here keep
 * deployments that predate the data service working unchanged. In particular
 * the data lake has always been mounted as `BIOMNI_DATA_LAKE_PATH` and the
 * reference library as `TIANHE_REF_ROOT`, while the registry validator reads
 * `BIOMNI_REFERENCE_REGISTRY_ROOT` — all three stay honoured instead of being
 * silently renamed under a running deployment.
 */
export function rootsFromEnv(env: Record<string, string | undefined> = process.env): DataRoots {
  const base = defaultRoots(env);
  const reference = referenceRoots(env);
  if (reference.ambiguous) throw new Error(REFERENCE_ROOT_AMBIGUOUS);
  const pick = (...names: string[]): string => {
    for (const name of names) {
      const value = (env[name] ?? "").trim();
      if (value) return value;
    }
    return "";
  };
  return {
    objectStore: pick("OBJECT_STORE_ROOT") || base.objectStore,
    dataLake: pick("BIOMNI_DATA_LAKE_ROOT", "BIOMNI_DATA_LAKE_PATH") || base.dataLake,
    reference: reference.reference || base.reference,
    knowledge: pick("KNOWLEDGE_ROOT") || base.knowledge,
  };
}

export function effectiveRoots(options: DataIoOptions = {}): DataRoots {
  const roots = rootsFromEnv(process.env);
  const override = options.roots ?? {};
  // `DataRoots` is keyed by field name (`objectStore`), not by `data://` kind
  // (`object-store`), so the override has to be read field by field.
  for (const field of ROOT_FIELDS) {
    const value = override[field];
    if (value === undefined) continue;
    const trimmed = value.trim();
    if (!trimmed) throw new Error("data_root_empty");
    roots[field] = trimmed;
  }
  return roots;
}

function within(rootAbs: string, candidateAbs: string): boolean {
  const rel = relative(rootAbs, candidateAbs);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/** Resolve a `data://` reference to an absolute path that is proven to stay under its root. */
export function resolveDataPath(ref: string, options: DataIoOptions = {}): ResolvedDataPath {
  const roots = effectiveRoots(options);
  const resolved = resolveDataRef(ref, roots);
  const base = options.cwd ?? process.cwd();
  const rootAbs = resolve(base, resolved.root);
  const abs = resolve(rootAbs, resolved.relativePath);
  if (!within(rootAbs, abs) || abs === rootAbs) throw new Error("data_path_escape");
  return {
    kind: resolved.kind,
    root: resolved.root,
    rootAbs,
    relativePath: resolved.relativePath,
    abs,
    readOnly: READ_ONLY_ROOTS.has(resolved.kind),
  };
}

/** Absolute directory for a whole root, e.g. the knowledge base corpus directory. */
export function rootPath(kind: DataRootKind, options: DataIoOptions = {}): string {
  const roots = effectiveRoots(options);
  return resolve(options.cwd ?? process.cwd(), roots[KIND_TO_FIELD[kind]]);
}

/** Build the `data://` reference for a path inside one root. */
export function refFor(kind: DataRootKind, relativePath: string): string {
  return toDataRef(kind, normalizeRelativePath(relativePath));
}

function assertWritable(target: ResolvedDataPath): void {
  if (target.readOnly) throw new Error(`data_root_readonly:${target.kind}`);
}

export async function statData(ref: string, options: DataIoOptions = {}): Promise<DataStat | null> {
  const target = resolveDataPath(ref, options);
  try {
    const info = await stat(target.abs);
    return {
      sizeBytes: info.size,
      isFile: info.isFile(),
      isDirectory: info.isDirectory(),
      modifiedAt: info.mtime,
    };
  } catch {
    return null;
  }
}

export async function readBytes(ref: string, options: DataIoOptions = {}): Promise<Buffer> {
  const target = resolveDataPath(ref, options);
  return readFile(target.abs);
}

export async function readText(ref: string, options: DataIoOptions = {}): Promise<string> {
  return (await readBytes(ref, options)).toString("utf8");
}

export function readTextSync(ref: string, options: DataIoOptions = {}): string {
  return readFileSync(resolveDataPath(ref, options).abs, "utf8");
}

export async function listData(ref: string, options: DataIoOptions = {}): Promise<DataDirEntry[]> {
  const target = resolveDataPath(ref, options);
  const entries = await readdir(target.abs, { withFileTypes: true });
  const rows: DataDirEntry[] = [];
  for (const entry of entries) {
    const info = await stat(resolve(target.abs, entry.name)).catch(() => null);
    rows.push({
      name: entry.name,
      kind: entry.isDirectory() ? "directory" : "file",
      sizeBytes: info?.size ?? 0,
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export function listSync(ref: string, options: DataIoOptions = {}): DataDirEntry[] {
  const target = resolveDataPath(ref, options);
  return readdirSync(target.abs, { withFileTypes: true })
    .map((entry) => ({
      name: entry.name,
      kind: entry.isDirectory() ? ("directory" as const) : ("file" as const),
      sizeBytes: 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Write bytes under a writable root.
 *
 * `atomic` writes a sibling temporary file and renames it into place so a
 * crashed writer cannot leave a half-written object under its final name.
 */
export async function writeBytes(
  ref: string,
  body: Buffer | Uint8Array | string,
  options: DataIoOptions & { append?: boolean; atomic?: boolean } = {},
): Promise<number> {
  const target = resolveDataPath(ref, options);
  assertWritable(target);
  const data = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
  if (options.append) {
    await mkdir(dirname(target.abs), { recursive: true });
    const { appendFile } = await import("node:fs/promises");
    await appendFile(target.abs, data);
    return data.byteLength;
  }
  await mkdir(dirname(target.abs), { recursive: true });
  if (options.atomic) {
    const tmp = `${target.abs}.part`;
    await writeFile(tmp, data);
    await rename(tmp, target.abs);
    return data.byteLength;
  }
  await writeFile(target.abs, data);
  return data.byteLength;
}

export async function removeData(ref: string, options: DataIoOptions = {}): Promise<boolean> {
  const target = resolveDataPath(ref, options);
  assertWritable(target);
  try {
    await unlink(target.abs);
    return true;
  } catch {
    return false;
  }
}

/** Exposed for tests: the write policy as data, not as a scattered `if`. */
export function isReadOnlyRoot(kind: DataRootKind): boolean {
  return READ_ONLY_ROOTS.has(kind);
}
