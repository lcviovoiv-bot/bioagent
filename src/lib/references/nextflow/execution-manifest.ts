import { createHash } from "node:crypto";
import { freezeSubmitBundle } from "./submit-bundle";
import { PORTABLE_CONFIG, validateBundleAlias, type NextflowBundleFile } from "./preflight";

/** An integrity manifest only. Its digest must be stored in a trusted approval
 * record; this module does not authenticate an approver or authorize dispatch.
 * Versions, digests, and limits are declarations, not runtime attestations.
 * Network, isolation, configuration search and argv are not yet bound, so the
 * result must not be used to enable execution. */
export type ExecutionManifestInput = {
  identity: { runId: string; revisionId: string; revision: number; ownerId: string; projectId: string; grantId: string; policyVersion: string; inputHash: string; planHash: string };
  runtime: { nextflowVersion: string; nextflowSha256: string; javaVersion: string; javaSha256: string; runnerVersion: string; runnerSha256: string; targetId: string };
  resources: { cpus: number; cpuSeconds: number; memoryMb: number; timeSec: number; maxPids: number; diskBytes: number; outputBytes: number; maxConcurrent: number };
  containers: readonly { process: string; image: string; objectSha256: string }[];
  inputs: readonly { fileId: string; ownerId: string; projectId: string; role: "input" | "reference"; alias: string; sha256: string; size: number }[];
  files: readonly NextflowBundleFile[];
  params: string | Uint8Array;
};

const SHA = /^[0-9a-f]{64}$/;
const IMAGE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*@sha256:[0-9a-f]{64}$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const byName = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const bytes = (value: string | Uint8Array) => typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.from(value);
const sha = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");
function requireHash(value: unknown) { if (typeof value !== "string" || !SHA.test(value)) throw new Error("nextflow_manifest_invalid_hash"); }
function requireName(value: unknown) { if (typeof value !== "string" || !NAME.test(value)) throw new Error("nextflow_manifest_invalid_identity"); }
function requirePositive(value: unknown) { if (!Number.isSafeInteger(value) || (value as number) <= 0) throw new Error("nextflow_manifest_invalid_resource"); }
function requireSize(value: unknown) { if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error("nextflow_manifest_invalid_size"); }
function boundedPath(value: unknown) {
  if (typeof value !== "string" || value.length > 1024 || Buffer.byteLength(value, "utf8") > 1024 || value.split("/").length > 32) throw new Error("nextflow_manifest_invalid_path");
}
function exactKeys(value: unknown, keys: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) throw new Error("nextflow_manifest_invalid_shape");
}
function uniquePaths(paths: readonly string[]) {
  const seen = new Set<string>();
  for (const path of paths) {
    const key = path.toLowerCase();
    if (seen.has(key)) throw new Error("nextflow_manifest_path_conflict");
    seen.add(key);
  }
  for (const path of seen) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) if (seen.has(parts.slice(0, i).join("/"))) throw new Error("nextflow_manifest_path_conflict");
  }
}
function requireDenseArray(value: unknown, max: number, code: string): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(code);
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i)) throw new Error(code);
}

/** Freeze actual supplied bytes; trustedPortableHash must come from server
 * policy, not from the same caller supplying files. No file is executed here. */
export function freezeExecutionManifest(input: ExecutionManifestInput, trustedPortableHash: string) {
  requireHash(trustedPortableHash);
  exactKeys(input, ["identity", "runtime", "resources", "containers", "inputs", "files", "params"]);
  const { identity, runtime, resources } = input;
  exactKeys(identity, ["runId", "revisionId", "revision", "ownerId", "projectId", "grantId", "policyVersion", "inputHash", "planHash"]);
  exactKeys(runtime, ["nextflowVersion", "nextflowSha256", "javaVersion", "javaSha256", "runnerVersion", "runnerSha256", "targetId"]);
  exactKeys(resources, ["cpus", "cpuSeconds", "memoryMb", "timeSec", "maxPids", "diskBytes", "outputBytes", "maxConcurrent"]);
  for (const value of [identity.runId, identity.revisionId, identity.ownerId, identity.projectId, identity.grantId, identity.policyVersion, runtime.nextflowVersion, runtime.javaVersion, runtime.runnerVersion, runtime.targetId]) requireName(value);
  for (const value of [identity.inputHash, identity.planHash, runtime.nextflowSha256, runtime.javaSha256, runtime.runnerSha256]) requireHash(value);
  requirePositive(identity.revision);
  for (const value of [resources.cpus, resources.cpuSeconds, resources.memoryMb, resources.timeSec, resources.maxPids, resources.diskBytes, resources.outputBytes, resources.maxConcurrent]) requirePositive(value);
  if (resources.maxConcurrent > resources.cpus) throw new Error("nextflow_manifest_invalid_resource");
  requireDenseArray(input.files, 256, "nextflow_manifest_invalid_files");
  if (input.files.length === 0) throw new Error("nextflow_manifest_invalid_files");
  let fileBytes = 0;
  for (const file of input.files) {
    if (!file || typeof file !== "object" || typeof file.path !== "string" || (typeof file.content !== "string" && !(file.content instanceof Uint8Array))) throw new Error("nextflow_manifest_invalid_files");
    boundedPath(file.path);
    exactKeys(file, file.mode === undefined ? ["path", "content"] : ["path", "content", "mode"]);
    if (file.content.length > 1_000_000) throw new Error("nextflow_manifest_invalid_files");
    const length = typeof file.content === "string" ? Buffer.byteLength(file.content, "utf8") : file.content.byteLength;
    if (length > 1_000_000 || (fileBytes += length) > 4_000_000) throw new Error("nextflow_manifest_invalid_files");
  }
  if (typeof input.params !== "string" && !(input.params instanceof Uint8Array)) throw new Error("nextflow_manifest_invalid_params");
  if (input.params.length > 1_000_000 || (typeof input.params === "string" && Buffer.byteLength(input.params, "utf8") > 1_000_000)) throw new Error("nextflow_manifest_invalid_params");
  const params = bytes(input.params);
  if (params.length > 1_000_000) throw new Error("nextflow_manifest_invalid_params");
  const frozen = freezeSubmitBundle(input.files);
  if (!frozen.ok || !frozen.bundle || frozen.bundle.portableConfigHash !== trustedPortableHash) throw new Error("nextflow_manifest_bundle_invalid");
  const permitted = new Set([...frozen.bundle.submissionFiles, PORTABLE_CONFIG]);
  if (input.files.length !== permitted.size || input.files.some((file) => !permitted.has(file.path))) throw new Error("nextflow_manifest_unaccounted_file");
  uniquePaths(input.files.map((file) => file.path));
  const files = input.files.map((file) => {
    const content = bytes(file.content);
    const mode = file.path.startsWith("bin/") ? 0o555 : 0o444;
    if (file.mode !== undefined && file.mode !== mode) throw new Error("nextflow_manifest_invalid_mode");
    return { path: file.path, sha256: sha(content), size: content.length, mode };
  }).sort((a, b) => byName(a.path, b.path));
  requireDenseArray(input.containers, 256, "nextflow_manifest_invalid_containers");
  input.containers.forEach((entry) => exactKeys(entry, ["process", "image", "objectSha256"]));
  const seenProcesses = new Set<string>();
  const containers = input.containers.map(({ process, image, objectSha256 }) => {
    requireName(process); requireHash(objectSha256);
    if (typeof image !== "string" || !IMAGE.test(image) || seenProcesses.has(process)) throw new Error("nextflow_manifest_invalid_containers");
    seenProcesses.add(process);
    return { process, image, objectSha256 };
  }).sort((a, b) => byName(a.process, b.process));
  requireDenseArray(input.inputs, 256, "nextflow_manifest_invalid_inputs");
  input.inputs.forEach((entry) => exactKeys(entry, ["fileId", "ownerId", "projectId", "role", "alias", "sha256", "size"]));
  const aliases = new Set<string>();
  const fileIds = new Set<string>();
  const inputs = input.inputs.map(({ fileId, ownerId, projectId, role, alias, sha256, size }) => {
    requireName(fileId); requireName(ownerId); requireName(projectId);
    // Reference manifests need version and resource identity, not just a file
    // digest. Until that contract exists, do not accept reference bindings.
    if (ownerId !== identity.ownerId || projectId !== identity.projectId || role !== "input" || fileIds.has(fileId)) throw new Error("nextflow_manifest_invalid_inputs");
    boundedPath(alias);
    if (validateBundleAlias(alias) !== null || aliases.has(alias)) throw new Error("nextflow_manifest_invalid_inputs");
    requireHash(sha256); requireSize(size); aliases.add(alias); fileIds.add(fileId);
    return { fileId, ownerId, projectId, role, alias, sha256, size };
  }).sort((a, b) => byName(a.alias, b.alias));
  uniquePaths(inputs.map((entry) => entry.alias));
  // Explicitly project every property so caller-supplied extras are never bound
  // as if they were understood or silently forwarded to an executor.
  const manifest = {
    domain: "biogenius-nextflow-execution-manifest-v1" as const,
    identity: { runId: identity.runId, revisionId: identity.revisionId, revision: identity.revision, ownerId: identity.ownerId, projectId: identity.projectId, grantId: identity.grantId, policyVersion: identity.policyVersion, inputHash: identity.inputHash, planHash: identity.planHash },
    runtime: { nextflowVersion: runtime.nextflowVersion, nextflowSha256: runtime.nextflowSha256, javaVersion: runtime.javaVersion, javaSha256: runtime.javaSha256, runnerVersion: runtime.runnerVersion, runnerSha256: runtime.runnerSha256, targetId: runtime.targetId },
    resources: { cpus: resources.cpus, cpuSeconds: resources.cpuSeconds, memoryMb: resources.memoryMb, timeSec: resources.timeSec, maxPids: resources.maxPids, diskBytes: resources.diskBytes, outputBytes: resources.outputBytes, maxConcurrent: resources.maxConcurrent },
    entry: "main.nf" as const, params: { path: "params.json" as const, sha256: sha(params), size: params.length },
    bundleHash: frozen.bundle.bundleHash, portableConfigHash: trustedPortableHash, files, containers, inputs,
  };
  return { manifest, hash: sha(Buffer.from(JSON.stringify(manifest), "utf8")) };
}

/** expectedHash must be retrieved from a server-owned, approved record. */
export function manifestMatchesApproval(input: ExecutionManifestInput, trustedPortableHash: string, expectedHash: string): boolean {
  try {
    requireHash(expectedHash);
    return freezeExecutionManifest(input, trustedPortableHash).hash === expectedHash;
  } catch { return false; }
}
