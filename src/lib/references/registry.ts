import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { readBytes, refFor } from "@/lib/data-service/io";
import { assertReferenceRootsAgree, referenceRoots } from "@/lib/references/root";

export const REFERENCE_IDS = [
  "alphafold2", "boltz", "boltzgen", "esmc", "rfantibody", "star",
  "annotations", "checkm2", "sniffles", "bakta",
] as const;
export type ReferenceId = (typeof REFERENCE_IDS)[number];
export type ReferenceStatus = "unverified" | "metadata_verified" | "checksum_verified" | "tool_validated" | "available" | "blocked" | "deprecated";

/** These are partial path clues from the captured usage report, not a filesystem inventory. */
export const REFERENCE_CATALOG: readonly {
  id: ReferenceId; family: string; usageClues: readonly string[]; status: "unverified";
}[] = [
  { id: "alphafold2", family: "protein-structure", usageClues: ["bfd", "mgnify", "pdb70", "pdb_mmcif", "pdb_seqres", "small_bfd", "uniprot", "uniref90", "params"], status: "unverified" },
  { id: "boltz", family: "protein-structure", usageClues: ["cache"], status: "unverified" },
  { id: "boltzgen", family: "protein-design", usageClues: ["cache"], status: "unverified" },
  { id: "esmc", family: "protein-language-model", usageClues: ["ESMC-6B"], status: "unverified" },
  { id: "rfantibody", family: "antibody-design", usageClues: ["ProteinMPNN_v48_noise_0.2.pt", "RF2_ab.pt", "RFdiffusion_Ab.pt", "examples"], status: "unverified" },
  { id: "star", family: "rna-seq-index", usageClues: ["GRCh38_v2.7.11b"], status: "unverified" },
  { id: "annotations", family: "genome-annotation", usageClues: ["grch38.gtf"], status: "unverified" },
  { id: "checkm2", family: "metagenome-quality", usageClues: ["CheckM2_database/uniref100.KO.1.dmnd"], status: "unverified" },
  { id: "sniffles", family: "structural-variation", usageClues: ["human_GRCh38_no_alt_analysis_set.trf.bed"], status: "unverified" },
  { id: "bakta", family: "genome-annotation", usageClues: ["db-light"], status: "unverified" },
];

export interface ReferenceFile {
  path: string;
  bytes: number;
  sha256: string;
}
export interface ReferenceManifest {
  schemaVersion: 1;
  resourceId: ReferenceId;
  version: string;
  source: { name: string; version: string; uri: string | null; license: string };
  species: string | null;
  assembly: string | null;
  annotationRelease: string | null;
  index: { name: string | null; version: string | null; builder: string | null; parameters: Record<string, string | number | boolean> };
  compatibleTools: { id: string; version: string; indexName: string | null; indexVersion: string | null; assembly: string | null }[];
  files: ReferenceFile[];
  runtime: { accelerator: "cpu" | "gpu" | "either"; minimumMemoryBytes: number | null; minimumDiskBytes: number | null };
  license: { status: "approved" | "restricted" | "unverified"; terms: string };
  ownerScope: { kind: "global" } | { kind: "project"; projectId: string; ownerId: string };
  validation: { state: ReferenceStatus; checksumsVerifiedAt: string | null; toolValidatedAt: string | null; gpuValidatedAt: string | null; evidence: string | null };
}
export interface ReferenceBinding {
  resourceId: ReferenceId;
  version: string;
  manifestSha256: string;
  toolId?: string;
  toolVersion?: string;
  indexName?: string;
  indexVersion?: string;
  assembly?: string;
  annotationRelease?: string;
  accelerator?: "cpu" | "gpu";
}
export interface ReferenceOwnerScope { ownerId: string; projectId?: string | null }
export interface ResolvedReferenceBinding extends ReferenceBinding { mountTarget: string; manifest: ReferenceManifest }

export class ReferencePreflightError extends Error {
  constructor(message: string, readonly code: string, readonly resourceId?: string) { super(message); }
}

const SHA256 = /^[a-f0-9]{64}$/;
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;
function isObject(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
function fail(message: string, code = "invalid_manifest", id?: string): never { throw new ReferencePreflightError(message, code, id); }
function validString(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }

/** Strict runtime validation: extra fields are tolerated, but all security-relevant fields are required. */
export function parseReferenceManifest(raw: unknown, expectedId?: ReferenceId, expectedVersion?: string): ReferenceManifest {
  if (!isObject(raw) || raw.schemaVersion !== 1 || !REFERENCE_IDS.includes(raw.resourceId as ReferenceId) || !validString(raw.version)) fail("Manifest schema, resourceId, or version is invalid");
  const m = raw as unknown as ReferenceManifest;
  if (expectedId && m.resourceId !== expectedId) fail("Manifest resourceId does not match registry key", "resource_mismatch", expectedId);
  if (expectedVersion && m.version !== expectedVersion) fail("Manifest version does not match registry key", "version_mismatch", expectedId);
  if (!SAFE_SEGMENT.test(m.version) || !isObject(m.source) || !validString(m.source.name) || !validString(m.source.version) || !(m.source.uri === null || validString(m.source.uri)) || !validString(m.source.license)) fail("Manifest source/version/license is incomplete", "invalid_manifest", m.resourceId);
  if (!(m.species === null || validString(m.species)) || !(m.assembly === null || validString(m.assembly)) || !(m.annotationRelease === null || validString(m.annotationRelease))) fail("Manifest assembly metadata is invalid", "invalid_manifest", m.resourceId);
  if (!isObject(m.index) || !(m.index.name === null || validString(m.index.name)) || !(m.index.version === null || validString(m.index.version)) || !(m.index.builder === null || validString(m.index.builder)) || !isObject(m.index.parameters) || !Object.values(m.index.parameters).every((value) => typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value))) fail("Manifest index metadata is incomplete", "invalid_manifest", m.resourceId);
  if (!Array.isArray(m.compatibleTools) || !m.compatibleTools.every((tool) => isObject(tool) && validString(tool.id) && validString(tool.version) && (tool.indexName === null || validString(tool.indexName)) && (tool.indexVersion === null || validString(tool.indexVersion)) && (tool.assembly === null || validString(tool.assembly)))) fail("Manifest tool compatibility is incomplete", "invalid_manifest", m.resourceId);
  if (!Array.isArray(m.files) || m.files.length === 0 || !m.files.every((file) => isObject(file) && validString(file.path) && Number.isSafeInteger(file.bytes) && file.bytes >= 0 && typeof file.sha256 === "string" && SHA256.test(file.sha256))) fail("Manifest file SHA-256 list is missing or invalid", "invalid_manifest", m.resourceId);
  if (!isObject(m.runtime) || !["cpu", "gpu", "either"].includes(m.runtime.accelerator) || !(m.runtime.minimumMemoryBytes === null || Number.isSafeInteger(m.runtime.minimumMemoryBytes) && m.runtime.minimumMemoryBytes >= 0) || !(m.runtime.minimumDiskBytes === null || Number.isSafeInteger(m.runtime.minimumDiskBytes) && m.runtime.minimumDiskBytes >= 0)) fail("Manifest runtime profile is invalid", "invalid_manifest", m.resourceId);
  if (!isObject(m.license) || !["approved", "restricted", "unverified"].includes(m.license.status) || !validString(m.license.terms)) fail("Manifest license metadata is incomplete", "invalid_manifest", m.resourceId);
  if (!isObject(m.ownerScope) || (m.ownerScope.kind !== "global" && (m.ownerScope.kind !== "project" || !validString(m.ownerScope.projectId) || !validString(m.ownerScope.ownerId)))) fail("Manifest owner scope is invalid", "invalid_manifest", m.resourceId);
  const states: ReferenceStatus[] = ["unverified", "metadata_verified", "checksum_verified", "tool_validated", "available", "blocked", "deprecated"];
  if (!isObject(m.validation) || !states.includes(m.validation.state) || !(m.validation.checksumsVerifiedAt === null || validString(m.validation.checksumsVerifiedAt)) || !(m.validation.toolValidatedAt === null || validString(m.validation.toolValidatedAt)) || !(m.validation.gpuValidatedAt === null || validString(m.validation.gpuValidatedAt)) || !(m.validation.evidence === null || validString(m.validation.evidence))) fail("Manifest validation evidence is incomplete", "invalid_manifest", m.resourceId);
  return m;
}

export function referenceManifestHash(raw: string | Buffer): string { return createHash("sha256").update(raw).digest("hex"); }

function within(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel));
}

async function assertNoSymlink(root: string, target: string, resourceId: ReferenceId): Promise<void> {
  if (!within(root, target)) fail("Registry path escapes configured root", "path_escape", resourceId);
  let rootStat;
  try { rootStat = await lstat(root); } catch { fail("Configured reference registry root is unavailable", "registry_unavailable", resourceId); }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) fail("Configured reference registry root must be a real directory", "symlink_forbidden", resourceId);
  const rootReal = await realpath(root).catch(() => fail("Configured reference registry root is unavailable", "registry_unavailable", resourceId));
  const rel = path.relative(root, target);
  let cursor = root;
  for (const segment of rel.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, segment);
    let stat;
    try { stat = await lstat(cursor); } catch { fail("Reference manifest or file is missing", "missing_file", resourceId); }
    if (stat.isSymbolicLink()) fail("Symlinks are forbidden in reference registry", "symlink_forbidden", resourceId);
  }
  const resolved = await realpath(target).catch(() => fail("Reference path cannot be resolved", "missing_file", resourceId));
  if (!within(rootReal, resolved)) fail("Resolved reference path escapes configured root", "path_escape", resourceId);
}

async function sha256File(filePath: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const hash = createHash("sha256");
  try {
    await new Promise<void>((resolve, reject) => {
      const stream = createReadStream(filePath, { signal });
      let failure: Error | undefined;
      let ended = false;
      stream.on("data", (chunk: string | Buffer) => hash.update(chunk));
      stream.on("error", (error: Error) => { failure = error; });
      stream.on("end", () => { ended = true; });
      // Await close on success and failure so callers never outlive an open FD.
      stream.on("close", () => failure ? reject(failure) : ended ? resolve() : reject(new Error("Reference stream closed before EOF")));
    });
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
  signal?.throwIfAborted();
  return hash.digest("hex");
}

/** Validate a registered immutable version against real on-disk files and content hashes. */
export async function validateReferenceVersion(input: {
  resourceId: ReferenceId; version: string; expectedManifestSha256?: string; registryRoot?: string;
  signal?: AbortSignal;
}): Promise<{ manifest: ReferenceManifest; manifestSha256: string; hostDirectory: string }> {
  input.signal?.throwIfAborted();
  if (!SAFE_SEGMENT.test(input.version)) fail("Version is not a safe registry key", "invalid_version", input.resourceId);
  // One tree, two names: assert they agree before reading anything so a split
  // deployment cannot serve bytes from one root and certify another.
  const configured = input.registryRoot ?? assertReferenceRootsAgree().registry;
  const root = path.resolve(configured);
  if (!configured) fail("TIANHE_REF_ROOT / BIOMNI_REFERENCE_REGISTRY_ROOT is not configured", "registry_unavailable", input.resourceId);
  const dir = path.join(root, input.resourceId, input.version);
  const manifestPath = path.join(dir, "manifest.json");
  await assertNoSymlink(root, manifestPath, input.resourceId);
  input.signal?.throwIfAborted();
  let raw: Buffer;
  // The manifest is the reference library's entry point, so it is read through
  // the shared `data://reference/...` addressing. The per-file SHA-256 pass below
  // stays streamed: reference payloads are far too large to buffer.
  try {
    raw = await readBytes(refFor("reference", `${input.resourceId}/${input.version}/manifest.json`), {
      roots: { reference: root },
    });
  }
  catch (error) { input.signal?.throwIfAborted(); throw error; }
  input.signal?.throwIfAborted();
  const manifestSha256 = referenceManifestHash(raw);
  if (input.expectedManifestSha256 && manifestSha256 !== input.expectedManifestSha256.toLowerCase()) fail("Pinned manifest hash does not match", "manifest_hash_mismatch", input.resourceId);
  const manifest = parseReferenceManifest(JSON.parse(raw.toString("utf8")), input.resourceId, input.version);
  const files = new Set<string>();
  for (const entry of manifest.files) {
    input.signal?.throwIfAborted();
    if (path.isAbsolute(entry.path) || entry.path.includes("\\") || entry.path.split("/").some((part) => !part || part === "." || part === "..")) fail("Manifest file path must be a safe relative POSIX path", "path_escape", input.resourceId);
    if (files.has(entry.path)) fail("Manifest contains a duplicate file path", "invalid_manifest", input.resourceId);
    files.add(entry.path);
    const filePath = path.join(dir, ...entry.path.split("/"));
    await assertNoSymlink(root, filePath, input.resourceId);
    const stat = await lstat(filePath);
    if (!stat.isFile() || stat.size !== entry.bytes) fail(`Reference file size/type mismatch: ${entry.path}`, "file_mismatch", input.resourceId);
    const digest = await sha256File(filePath, input.signal);
    if (digest !== entry.sha256) fail(`Reference file checksum mismatch: ${entry.path}`, "checksum_mismatch", input.resourceId);
  }
  if (manifest.validation.state !== "available" || !manifest.validation.checksumsVerifiedAt || !manifest.validation.toolValidatedAt || manifest.license.status !== "approved") fail("Reference version has not completed checksum, tool, and license validation", "not_available", input.resourceId);
  if (manifest.runtime.accelerator === "gpu" && !manifest.validation.gpuValidatedAt) fail("GPU resource has no GPU validation evidence", "gpu_not_validated", input.resourceId);
  input.signal?.throwIfAborted();
  return { manifest, manifestSha256, hostDirectory: dir };
}

/** Read-only, project-owner-aware preflight. Client data never supplies a host path. */
export async function preflightReferenceBindings(input: {
  bindings?: unknown; ownerScope: ReferenceOwnerScope;
  registryRoot?: string;
  signal?: AbortSignal;
}): Promise<{ bindings: ResolvedReferenceBinding[]; mountMap: Record<string, string> }> {
  input.signal?.throwIfAborted();
  if (input.bindings === undefined) return { bindings: [], mountMap: {} };
  if (!input.ownerScope || !validString(input.ownerScope.ownerId) || (input.ownerScope.projectId !== undefined && input.ownerScope.projectId !== null && !validString(input.ownerScope.projectId))) fail("Server owner scope is invalid", "invalid_scope");
  if (!Array.isArray(input.bindings)) fail("Reference bindings must be an array", "invalid_binding");
  if (input.bindings.length > REFERENCE_IDS.length) fail("Too many reference bindings", "invalid_binding");
  const seen = new Set<string>();
  const resolved: ResolvedReferenceBinding[] = [];
  const mountMap: Record<string, string> = {};
  for (const raw of input.bindings) {
    input.signal?.throwIfAborted();
    if (!isObject(raw) || !REFERENCE_IDS.includes(raw.resourceId as ReferenceId) || !validString(raw.version) || typeof raw.manifestSha256 !== "string" || !SHA256.test(raw.manifestSha256)) fail("Binding must pin a resource id, version, and manifest SHA-256", "invalid_binding");
    const allowedKeys = new Set(["resourceId", "version", "manifestSha256", "toolId", "toolVersion", "indexName", "indexVersion", "assembly", "annotationRelease", "accelerator"]);
    if (Object.keys(raw).some((key) => !allowedKeys.has(key))) fail("Binding contains unsupported fields, including filesystem paths", "invalid_binding", raw.resourceId as ReferenceId);
    for (const key of ["toolId", "toolVersion", "indexName", "indexVersion", "assembly", "annotationRelease"] as const) {
      if (raw[key] !== undefined && !validString(raw[key])) fail(`Binding ${key} must be a non-empty string`, "invalid_binding", raw.resourceId as ReferenceId);
    }
    if (raw.toolVersion !== undefined && raw.toolId === undefined) fail("Binding toolVersion requires toolId", "invalid_binding", raw.resourceId as ReferenceId);
    if (raw.accelerator !== undefined && raw.accelerator !== "cpu" && raw.accelerator !== "gpu") fail("Binding accelerator must be cpu or gpu", "invalid_binding", raw.resourceId as ReferenceId);
    const binding: ReferenceBinding = {
      resourceId: raw.resourceId as ReferenceId,
      version: raw.version,
      manifestSha256: raw.manifestSha256,
      ...(raw.toolId === undefined ? {} : { toolId: raw.toolId as string }),
      ...(raw.toolVersion === undefined ? {} : { toolVersion: raw.toolVersion as string }),
      ...(raw.indexName === undefined ? {} : { indexName: raw.indexName as string }),
      ...(raw.indexVersion === undefined ? {} : { indexVersion: raw.indexVersion as string }),
      ...(raw.assembly === undefined ? {} : { assembly: raw.assembly as string }),
      ...(raw.annotationRelease === undefined ? {} : { annotationRelease: raw.annotationRelease as string }),
      ...(raw.accelerator === undefined ? {} : { accelerator: raw.accelerator as "cpu" | "gpu" }),
    };
    if (seen.has(binding.resourceId)) fail("Each resource may be bound only once", "duplicate_binding", binding.resourceId);
    seen.add(binding.resourceId);
    const { manifest, manifestSha256 } = await validateReferenceVersion({ resourceId: binding.resourceId, version: binding.version, expectedManifestSha256: binding.manifestSha256, registryRoot: input.registryRoot, signal: input.signal });
    if (manifest.ownerScope.kind === "project" && (manifest.ownerScope.projectId !== input.ownerScope.projectId || manifest.ownerScope.ownerId !== input.ownerScope.ownerId)) fail("Project-scoped reference is outside the requesting owner scope", "scope_mismatch", binding.resourceId);
    if (binding.toolId) {
      const compatible = manifest.compatibleTools.some((tool) => tool.id === binding.toolId && (!binding.toolVersion || tool.version === binding.toolVersion) && (!binding.indexName || tool.indexName === binding.indexName) && (!binding.indexVersion || tool.indexVersion === binding.indexVersion) && (!binding.assembly || tool.assembly === binding.assembly));
      if (!compatible) fail("Requested tool, index, version, or assembly is incompatible", "compatibility_mismatch", binding.resourceId);
    }
    if (binding.indexName && binding.indexName !== manifest.index.name || binding.indexVersion && binding.indexVersion !== manifest.index.version) fail("Requested index does not match the validated index", "index_mismatch", binding.resourceId);
    if (binding.assembly && binding.assembly !== manifest.assembly || binding.annotationRelease && binding.annotationRelease !== manifest.annotationRelease) fail("Requested assembly or annotation release does not match", "assembly_mismatch", binding.resourceId);
    if (binding.accelerator === "cpu" && manifest.runtime.accelerator === "gpu") fail("CPU execution requested for a GPU-only resource", "accelerator_mismatch", binding.resourceId);
    if (binding.accelerator === "gpu" && manifest.runtime.accelerator === "cpu") fail("GPU execution requested for a CPU-only resource", "accelerator_mismatch", binding.resourceId);
    if (binding.accelerator === "gpu" && !manifest.validation.gpuValidatedAt) fail("GPU execution requested without real GPU validation evidence", "gpu_not_validated", binding.resourceId);
    const mountTarget = `/mnt/fsx/dbs/${binding.resourceId}/${binding.version}`;
    resolved.push({ ...binding, manifestSha256, mountTarget, manifest });
    mountMap[mountTarget] = binding.resourceId;
  }
  input.signal?.throwIfAborted();
  return { bindings: resolved, mountMap };
}

/**
 * Whitelist projection of a validated manifest for the admin API. It deliberately
 * excludes every host/owner-sensitive field: `source.uri`, `ownerScope`,
 * `files[].path`, `files[].sha256`, and the host directory are never returned.
 * Callers still get the observable facts they need to render a governance row.
 */
export interface ReferenceManifestPublicProjection {
  manifestSha256: string;
  resourceId: ReferenceId;
  version: string;
  family: string;
  validation: { state: ReferenceStatus };
  license: { status: "approved" | "restricted" | "unverified" };
  fileCount: number;
  totalBytes: number;
}

export function projectReferenceManifest(manifest: ReferenceManifest, manifestSha256: string): ReferenceManifestPublicProjection {
  const family = REFERENCE_CATALOG.find((item) => item.id === manifest.resourceId)?.family ?? "unknown";
  return {
    manifestSha256,
    resourceId: manifest.resourceId,
    version: manifest.version,
    family,
    validation: { state: manifest.validation.state },
    license: { status: manifest.license.status },
    fileCount: manifest.files.length,
    totalBytes: manifest.files.reduce((sum, file) => sum + file.bytes, 0),
  };
}

/**
 * Stable HTTP status mapping for registry error codes. The admin route must not
 * echo `error.message` (which may contain internal paths); it only needs a code
 * and a deterministic status.
 */
export function referenceErrorStatus(code: string): number {
  switch (code) {
    case "registry_unavailable":
      return 503;
    case "resource_mismatch":
    case "version_mismatch":
    case "invalid_version":
    case "invalid_scope":
    case "invalid_binding":
    case "duplicate_binding":
      return 400;
    case "not_available":
    case "gpu_not_validated":
    case "checksum_mismatch":
    case "file_mismatch":
    case "manifest_hash_mismatch":
    case "invalid_manifest":
    case "scope_mismatch":
    case "compatibility_mismatch":
    case "index_mismatch":
    case "assembly_mismatch":
    case "accelerator_mismatch":
      return 409;
    case "path_escape":
    case "symlink_forbidden":
    case "missing_file":
      return 404;
    default:
      return 500;
  }
}

export interface ReferenceInventoryItem {
  id: ReferenceId;
  family: string;
  usageClues: readonly string[];
  usageClueCount: number;
  status: "unverified";
  versions: [];
  availability: "unverified";
  registryRootConfigured: boolean;
}

/** Admin-facing inventory deliberately omits host filesystem paths and raw source locations. */
export async function listReferenceInventory(): Promise<{ resources: ReferenceInventoryItem[] }> {
  // Listing never recursively probes or hashes large datasets. A pinned binding is fully checked
  // at preflight, where an explicit, potentially expensive full-content digest is acceptable.
  // Each entry records only observable, non-sensitive facts: family, how many usage clues were
  // captured, the honest unverified status, and whether a registry root is configured at all.
  const registryRootConfigured = Boolean(referenceRoots().registry);
  return {
    resources: REFERENCE_CATALOG.map((item) => ({
      ...item,
      usageClueCount: item.usageClues.length,
      versions: [],
      availability: "unverified" as const,
      registryRootConfigured,
    })),
  };
}
