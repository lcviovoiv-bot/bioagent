import { createHash } from "node:crypto";
import path from "node:path";

export const PORTABLE_CONFIG = "conf/portable.config";
export const PROTECTED_USER_CONFIG_KEYS = [
  "cloudcache", "cliPath", "errorStrategy", "executionRole", "executor", "fusion",
  "jobRole", "maxSpotAttempts", "maxRetries", "queue", "resourceLabels",
  "resourceLimits", "terminateUnschedulableJobs", "wave", "workDir",
] as const;
const CONFIG_KEYS = new Set<string>(PROTECTED_USER_CONFIG_KEYS);
const BUNDLE_FILES = new Set(["main.nf", "nextflow.config", "modules.json", "README.md"]);
const BUNDLE_DIRS = new Set(["conf", "modules", "subworkflows", "workflows", "bin", "templates", "assets", "lib"]);
const RUNTIME_DIRS = new Set(["work", "results", "null"]);
const CONTROL = /[\x00-\x1f\x7f]/;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const IDENTIFIER = /\b[A-Za-z_][A-Za-z0-9_]*\b/g;
// Match multiline script literals before ordinary strings so embedded quotes
// and comment markers cannot consume later process definitions as comments.
const STRING_OR_COMMENT = /('''(?:\\[\s\S]|(?!''')[^\\])*'''|"""(?:\\[\s\S]|(?!""")[^\\])*"""|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const CONFIG_INCLUDE = /^\s*includeConfig\s*(?:\(\s*)?['"]([^'"]+)['"]/gm;
const MODULE_INCLUDE = /^\s*include\s*\{[\s\S]*?\}\s*from\s*['"]([^'"]+)['"]/gm;
const PROCESS_DEF = /^\s*process\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/gm;
const WITH_NAME = /withName\s*:\s*['"]([^'"]+)['"]\s*\{/g;
const CONTAINER_DIRECTIVE = /^\s*container\s*(?:=\s*)?['"]([^'"$]+)['"]/m;
const CONTAINER_DIRECTIVE_ALL = /^\s*container\s*(?:=\s*)?['"]([^'"$]+)['"]/gm;
// A container image is only immutable when it is pinned by content digest.
const CONTAINER_IMAGE = /^[A-Za-z0-9][A-Za-z0-9._:/-]*@sha256:[0-9a-f]{64}$/;
// Absolute paths in submitted text: reject unless covered by an approved mount.
// The lookbehind excludes URL schemes (s3://, https://) from being read as paths.
const ABSOLUTE_POSIX = /(?<![\w:./-])\/(?!\/)[\w.@%+~-]+(?:\/[\w.@%+~-]*)*\/?/g;
const ABSOLUTE_WINDOWS = /(?<![\w:./-])[A-Za-z]:[\\/][^\s"'`;)]*/g;
// Namespaces that can be satisfied by an approved reference mount. Anything
// else absolute is rejected as a plain `absolute_path_in_bundle` violation.
const MOUNT_NAMESPACES = ["/mnt", "/vol8"] as const;

export interface NextflowBundleFile {
  path: string;
  content: string | Uint8Array;
  mode?: number;
}
/** Static container binding extracted from the bundle (no registry lookup). */
export interface NextflowContainerBinding {
  process: string;
  image: string;
  /** Content digest carried by the image itself; empty for a mutable tag. */
  objectSha256: string;
}
export interface NextflowPreflightResult {
  ok: boolean;
  compatibilityErrors: string[];
  securityErrors: string[];
  containerErrors: string[];
  containers: NextflowContainerBinding[];
  /** Approved mount roots actually referenced by the bundle. */
  mounts: string[];
  submissionFiles: string[];
  notSubmittedFiles: string[];
  bundleHash: string;
  portableConfigHash: string | null;
  bundleFileHashes: Record<string, string>;
}

function fileBuffer(content: string | Uint8Array): Buffer {
  return typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
}
function text(content: string | Uint8Array): string { return fileBuffer(content).toString("utf8"); }
function hashBytes(bytes: Buffer): string { return createHash("sha256").update(bytes).digest("hex"); }
function normPath(value: string): string { return path.posix.normalize(value.startsWith("./") ? value.slice(2) : value); }

export function validateBundleAlias(alias: string): string | null {
  if (!alias) return "file path must not be empty";
  if (CONTROL.test(alias)) return "file path must not contain control characters";
  if (alias.includes("\\")) return "file path must use forward slashes";
  const parts = alias.split("/");
  if (alias.startsWith("/") || parts.some((part) => part === "" || part === "." || part === "..") || path.posix.normalize(alias) !== alias) return "file path must be a normalized relative path";
  if (/^[A-Za-z]:/.test(alias)) return "drive-prefixed paths are not allowed";
  return null;
}

function isSubmissionAlias(alias: string): boolean {
  const parts = alias.split("/");
  if (alias === PORTABLE_CONFIG || alias.endsWith(".zip") || alias.endsWith(".log") || parts.slice(0, -1).includes("tests")) return false;
  if (parts.some((part) => part.startsWith(".")) || RUNTIME_DIRS.has(parts[0])) return false;
  return BUNDLE_FILES.has(alias) || (parts.length > 1 && BUNDLE_DIRS.has(parts[0]));
}

function stripCommentsKeepStrings(source: string): string {
  // Keep token boundaries and line starts when masking comments. Deleting a
  // comment can accidentally join identifiers (pro/* comment */cess).
  return source.replace(STRING_OR_COMMENT, (match, stringLiteral: string | undefined) => stringLiteral ?? match.replace(/[^\r\n]/g, " "));
}

function checkableInclude(value: string): boolean {
  return !!value && !value.startsWith("/") && !SCHEME.test(value) && !value.includes("$") && !value.includes("{");
}

function digestFromImage(image: string): string {
  const match = /@sha256:([0-9a-f]{64})$/.exec(image);
  return match ? match[1] : "";
}

/** Normalize an approved mount root; `null` means the snapshot entry is unusable. */
function normalizeMountPoint(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || CONTROL.test(value) || value.includes("\\")) return null;
  const normalized = path.posix.normalize(value).replace(/\/+$/, "");
  if (!normalized.startsWith("/") || normalized === "/" || normalized.split("/").filter(Boolean).length < 2) return null;
  return normalized;
}

function inMountNamespace(value: string): boolean {
  return MOUNT_NAMESPACES.some((namespace) => value === namespace || value.startsWith(`${namespace}/`));
}

/** Full-line `#` comments (shell scripts, shebangs) carry no path semantics. */
function stripHashComments(source: string): string {
  return source.replace(/^[ \t]*#.*$/gm, "");
}

/**
 * Reject every absolute path that is not covered by the approved mount snapshot.
 * Paths are normalized before membership so that `//`, trailing `/` and `..`
 * variants cannot bypass the comparison.
 */
function absolutePathErrors(
  files: Map<string, string>,
  approvedMounts: readonly string[] | undefined,
): { errors: string[]; mounts: string[] } {
  const errors: string[] = [];
  const approved = new Set<string>();
  for (const entry of Array.isArray(approvedMounts) ? approvedMounts : []) {
    const mount = normalizeMountPoint(entry);
    if (!mount) { errors.push(`approved mount '${String(entry)}' is not a normalized absolute path`); continue; }
    approved.add(mount);
  }
  const referenced = new Set<string>();
  const seen = new Set<string>();
  for (const [alias, original] of files) {
    // Comments (either syntax) carry no path semantics; strings are preserved.
    const source = stripHashComments(stripCommentsKeepStrings(original));
    for (const pattern of [ABSOLUTE_POSIX, ABSOLUTE_WINDOWS]) {
      for (const match of source.matchAll(pattern)) {
        const raw = match[0].replace(/[.,;:]+$/, "");
        if (!raw || seen.has(`${alias}\0${raw}`)) continue;
        seen.add(`${alias}\0${raw}`);
        const normalized = path.posix.normalize(raw).replace(/\/+$/, "");
        const mount = [...approved].find((candidate) => normalized === candidate || normalized.startsWith(`${candidate}/`));
        if (mount) { referenced.add(mount); continue; }
        if (inMountNamespace(normalized)) errors.push(`${alias}: mount '${raw}' is not in the approved mount snapshot`);
        else errors.push(`${alias}: absolute path '${raw}' is not allowed in a submission bundle`);
      }
    }
  }
  return { errors, mounts: [...referenced].sort() };
}

function containerDigestErrors(files: Map<string, string>): string[] {
  const errors: string[] = [];
  for (const [alias, original] of files) {
    if (!alias.endsWith(".nf") && !alias.endsWith(".config")) continue;
    for (const match of stripCommentsKeepStrings(original).matchAll(CONTAINER_DIRECTIVE_ALL)) {
      if (!CONTAINER_IMAGE.test(match[1])) {
        errors.push(`${alias}: container image '${match[1]}' must be pinned by an @sha256:<64 hex> digest`);
      }
    }
  }
  return errors;
}

function includeCompatibilityErrors(files: Map<string, string>): string[] {
  const available = new Set(files.keys());
  const errors = new Set<string>();
  for (const [source, original] of files) {
    const contents = stripCommentsKeepStrings(original);
    const src = normPath(source);
    for (const match of contents.matchAll(CONFIG_INCLUDE)) {
      const include = match[1];
      if (!checkableInclude(include)) continue;
      const target = normPath(path.posix.join(path.posix.dirname(src), include));
      if (!available.has(target)) errors.add(`${src} includes missing file '${target}'`);
    }
    if (!source.endsWith(".nf")) continue;
    for (const match of contents.matchAll(MODULE_INCLUDE)) {
      const include = match[1];
      if (include.startsWith("plugin/") || !checkableInclude(include)) continue;
      const candidates = (target: string) => [target, `${target}.nf`, `${target}/main.nf`];
      if (include.startsWith("./") || include.startsWith("../")) {
        const target = normPath(path.posix.join(path.posix.dirname(src), include));
        if (!candidates(target).some((candidate) => available.has(candidate))) errors.add(`${src} includes missing module '${target}.nf'`);
        continue;
      }
      for (const base of [path.posix.dirname(src), ""]) {
        const target = normPath(path.posix.join(base, include));
        if (candidates(target).some((candidate) => available.has(candidate))) {
          let suggestion = path.posix.relative(path.posix.dirname(src) || ".", target);
          if (!suggestion.startsWith("../")) suggestion = `./${suggestion}`;
          errors.add(`${src} includes bundled module '${include}' without a './' or '../' prefix; use '${suggestion}'`);
          break;
        }
      }
    }
  }
  return [...errors].sort();
}

function protectedConfigErrors(files: Map<string, string>): string[] {
  const errors: string[] = [];
  for (const [alias, contents] of [...files.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    if (!alias.endsWith(".config")) continue;
    // Match the platform preflight's conservative identifier scan: mentions in comments/strings
    // are still rejected to keep the lexical contract stable across Nextflow parser versions.
    const hits = [...new Set(contents.match(IDENTIFIER) ?? [])].filter((item) => CONFIG_KEYS.has(item)).sort();
    if (hits.length) errors.push(`${alias}: user config mentions platform-owned keys: ${hits.join(", ")}`);
  }
  return errors;
}

function processContainers(files: Map<string, string>): { errors: string[]; containers: NextflowContainerBinding[] } {
  const processNames = new Set<string>();
  const staticImages = new Map<string, string>();
  for (const [alias, original] of files) {
    if (!alias.endsWith(".nf")) continue;
    const contents = stripCommentsKeepStrings(original);
    const starts = [...contents.matchAll(PROCESS_DEF)];
    starts.forEach((match, index) => {
      const name = match[1];
      processNames.add(name);
      const start = match.index ?? 0;
      const end = starts[index + 1]?.index ?? contents.length;
      const image = CONTAINER_DIRECTIVE.exec(contents.slice(start, end));
      if (image) staticImages.set(name, image[1]);
    });
  }
  const configOverrides: Array<{ selector: string; image: string }> = [];
  for (const [alias, contents] of files) {
    if (!alias.endsWith(".config")) continue;
    const source = stripCommentsKeepStrings(contents);
    for (const match of source.matchAll(WITH_NAME)) {
      const start = (match.index ?? 0) + match[0].lastIndexOf("{");
      let depth = 0;
      let end = source.length;
      for (let i = start; i < source.length; i++) {
        if (source[i] === "{") depth++;
        if (source[i] === "}" && --depth === 0) { end = i; break; }
      }
      const override = CONTAINER_DIRECTIVE.exec(source.slice(start + 1, end));
      if (override) configOverrides.push({ selector: match[1], image: override[1] });
    }
  }
  const missing: string[] = [];
  const containers: NextflowContainerBinding[] = [];
  for (const name of [...processNames].sort()) {
    let image = staticImages.get(name) ?? null;
    if (!image) {
      for (const override of configOverrides) {
        try {
          const regex = new RegExp(`^(?:${override.selector})$`);
          if ([name, `<ANY>:${name}`, `workflow:${name}`].some((candidate) => regex.test(candidate))) { image = override.image; break; }
        } catch {
          if (override.selector === name || override.selector === `<ANY>:${name}` || override.selector === `workflow:${name}`) { image = override.image; break; }
        }
      }
    }
    if (!image) missing.push(`process ${name} has no static container image or matching withName override`);
    else containers.push({ process: name, image, objectSha256: digestFromImage(image) });
  }
  return { errors: missing, containers };
}

function hashBundle(files: Map<string, Buffer>): { bundleHash: string; bundleFileHashes: Record<string, string> } {
  const entries = [...files.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const bundleFileHashes: Record<string, string> = {};
  const hash = createHash("sha256").update("biomni-nextflow-bundle-v1\n", "utf8");
  for (const [alias, bytes] of entries) {
    const digest = hashBytes(bytes);
    bundleFileHashes[alias] = digest;
    hash.update(`${alias}\0${digest}\n`, "utf8");
  }
  return { bundleHash: hash.digest("hex"), bundleFileHashes };
}

/** Audits the immutable file snapshot that will be frozen into a Nextflow submission. */
export function preflightNextflowBundle(input: {
  files: readonly NextflowBundleFile[];
  /** Server-owned approved mount snapshot; empty means only mount-free bundles pass. */
  approvedMounts?: readonly string[];
}): NextflowPreflightResult {
  const compatibilityErrors: string[] = [];
  const securityErrors: string[] = [];
  const seen = new Set<string>();
  const seenLower = new Map<string, string>();
  const sourceFiles = new Map<string, NextflowBundleFile>();
  for (const candidate of input.files as readonly unknown[]) {
    if (!candidate || typeof candidate !== "object" || !("path" in candidate) || typeof candidate.path !== "string") {
      securityErrors.push("bundle entry must have a string relative path");
      continue;
    }
    const file = candidate as NextflowBundleFile;
    const aliasError = validateBundleAlias(file.path);
    if (aliasError) { securityErrors.push(`${file.path}: ${aliasError}`); continue; }
    if (seen.has(file.path)) { securityErrors.push(`${file.path}: duplicate alias`); continue; }
    // Case-insensitive filesystems would silently collapse `main.nf`/`Main.nf`;
    // two aliases that differ only by case are a conflict on every target.
    const lower = file.path.toLowerCase();
    const colliding = seenLower.get(lower);
    if (colliding !== undefined) { securityErrors.push(`${file.path}: alias differs only by case from '${colliding}'`); continue; }
    if (typeof file.content !== "string" && !(file.content instanceof Uint8Array)) { securityErrors.push(`${file.path}: content must be bytes or text`); continue; }
    if (file.mode !== undefined && (!Number.isSafeInteger(file.mode) || file.mode < 0)) { securityErrors.push(`${file.path}: mode is invalid`); continue; }
    seen.add(file.path);
    seenLower.set(lower, file.path);
    sourceFiles.set(file.path, file);
  }
  const portable = sourceFiles.get(PORTABLE_CONFIG);
  if (!portable) compatibilityErrors.push(`${PORTABLE_CONFIG} is missing; portable config is required`);
  const selected = [...sourceFiles.entries()].filter(([alias]) => isSubmissionAlias(alias)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const submissionText = new Map<string, string>();
  const submissionBytes = new Map<string, Buffer>();
  for (const [alias, file] of selected) {
    const contents = text(file.content);
    submissionText.set(alias, contents);
    submissionBytes.set(alias, fileBuffer(file.content));
    if (alias.startsWith("bin/") && typeof file.mode === "number" && !(file.mode & 0o111)) securityErrors.push(`${alias}: bin/ script is not executable`);
    if ((alias.endsWith(".config") || alias.endsWith(".nf")) && contents.includes("portable.config")) compatibilityErrors.push(`${alias} references portable.config; portable config must remain outside the submission bundle`);
  }
  if (!submissionText.has("main.nf")) compatibilityErrors.push("pipeline_files must include main.nf");
  else if (!submissionText.get("main.nf")?.trim()) compatibilityErrors.push("main.nf is empty");
  compatibilityErrors.push(...includeCompatibilityErrors(submissionText));
  compatibilityErrors.push(...protectedConfigErrors(submissionText));
  const containerErrors = processContainers(submissionText);
  const paths = absolutePathErrors(submissionText, input.approvedMounts);
  securityErrors.push(...containerDigestErrors(submissionText), ...paths.errors);
  const { bundleHash, bundleFileHashes } = hashBundle(submissionBytes);
  const notSubmittedFiles = [...sourceFiles.keys()].filter((alias) => !isSubmissionAlias(alias)).sort();
  return {
    ok: compatibilityErrors.length === 0 && securityErrors.length === 0 && containerErrors.errors.length === 0,
    compatibilityErrors: [...new Set(compatibilityErrors)].sort(),
    securityErrors: [...new Set(securityErrors)].sort(),
    containerErrors: containerErrors.errors,
    containers: containerErrors.containers,
    mounts: paths.mounts,
    submissionFiles: selected.map(([alias]) => alias),
    notSubmittedFiles,
    bundleHash,
    portableConfigHash: portable ? hashBytes(fileBuffer(portable.content)) : null,
    bundleFileHashes,
  };
}

/** Re-run the audit against the actual-to-submit snapshot and fail on any frozen hash drift. */
export function verifyNextflowBundleHash(input: {
  files: readonly NextflowBundleFile[];
  frozenBundleHash: string;
  frozenPortableConfigHash?: string | null;
  approvedMounts?: readonly string[];
}): NextflowPreflightResult & { hashMatches: boolean } {
  const result = preflightNextflowBundle({ files: input.files, approvedMounts: input.approvedMounts });
  const portableMatches = input.frozenPortableConfigHash === undefined || result.portableConfigHash === input.frozenPortableConfigHash;
  return { ...result, hashMatches: result.ok && result.bundleHash === input.frozenBundleHash && portableMatches };
}
