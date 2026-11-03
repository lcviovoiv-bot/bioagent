/**
 * One addressing scheme for the four data roots.
 *
 * The backend currently reaches data through four unrelated path systems:
 * `blobs/object-store/` (uploads), `data/biomni-data-lake/` (read-only mirror),
 * `$TIANHE_REF_ROOT/<species>/<build>/` (references) and `data/knowledge/`
 * (RAG corpus). Each one validates its own input, and nothing stops a caller
 * from passing `../../etc/passwd` into one of them.
 *
 * This module defines a single `data://<root>/<path>` reference and resolves it
 * against the configured roots. It is intentionally pure: no filesystem calls,
 * no environment reads. The caller passes the roots in, which keeps the
 * resolution rules unit-testable and makes the production defaults explicit.
 */

export type DataRootKind = "object-store" | "data-lake" | "reference" | "knowledge";

export interface DataRoots {
  objectStore: string;
  dataLake: string;
  reference: string;
  knowledge: string;
}

export interface ResolvedRef {
  kind: DataRootKind;
  /** Root as configured, with forward slashes and no trailing separator. */
  root: string;
  /** Path relative to the root, always using forward slashes. */
  relativePath: string;
  /** `${root}/${relativePath}` — still not canonicalised on disk. */
  path: string;
}

const PREFIX = "data://";

const KIND_TO_FIELD: Record<DataRootKind, keyof DataRoots> = {
  "object-store": "objectStore",
  "data-lake": "dataLake",
  reference: "reference",
  knowledge: "knowledge",
};

function normalizeRoot(root: string): string {
  const trimmed = root.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!trimmed) throw new Error("data_root_empty");
  if (trimmed.includes("\0")) throw new Error("data_root_invalid");
  return trimmed;
}

/**
 * Splits and validates the path part. Rejects absolute paths, drive letters,
 * empty segments and any `..` segment — the last one matters because the
 * reference root is derived from user-supplied species/build names.
 */
export function normalizeRelativePath(input: string): string {
  const raw = input.replace(/\\/g, "/").trim();
  if (!raw) throw new Error("data_path_empty");
  if (raw.startsWith("/")) throw new Error("data_path_absolute");
  if (/^[A-Za-z]:/.test(raw)) throw new Error("data_path_windows_drive");
  if (raw.includes("\0")) throw new Error("data_path_invalid");
  const segments = raw.split("/").filter((segment) => segment.length > 0);
  if (segments.length === 0) throw new Error("data_path_empty");
  for (const segment of segments) {
    if (segment === "." || segment === "..") throw new Error("data_path_traversal");
  }
  return segments.join("/");
}

export function parseDataRef(ref: string): { kind: DataRootKind; relativePath: string } {
  if (!ref.startsWith(PREFIX)) throw new Error("data_ref_scheme");
  const rest = ref.slice(PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) throw new Error("data_ref_missing_root");
  const kind = rest.slice(0, slash) as DataRootKind;
  if (!(kind in KIND_TO_FIELD)) throw new Error("data_ref_unknown_root");
  return { kind, relativePath: normalizeRelativePath(rest.slice(slash + 1)) };
}

export function resolveDataRef(ref: string, roots: DataRoots): ResolvedRef {
  const { kind, relativePath } = parseDataRef(ref);
  const root = normalizeRoot(roots[KIND_TO_FIELD[kind]]);
  return { kind, root, relativePath, path: `${root}/${relativePath}` };
}

export function toDataRef(kind: DataRootKind, relativePath: string): string {
  return `${PREFIX}${kind}/${normalizeRelativePath(relativePath)}`;
}

/**
 * Production defaults, mirroring `deploy/tencent-cloud/biogenius.env`:
 * the object store lives next to the app, the data lake ships with the repo,
 * and the reference root is the Tianhe mount.
 */
export function defaultRoots(env: Record<string, string | undefined> = {}): DataRoots {
  return {
    objectStore: env.OBJECT_STORE_ROOT || "blobs/object-store",
    dataLake: env.BIOMNI_DATA_LAKE_ROOT || "data/biomni-data-lake",
    reference: env.TIANHE_REF_ROOT || "/vol8/home/hnyy_lc/zhisheng-test/ref",
    knowledge: env.KNOWLEDGE_ROOT || "data/knowledge",
  };
}
