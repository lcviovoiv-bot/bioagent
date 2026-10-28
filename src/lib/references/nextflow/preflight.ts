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

export interface NextflowBundleFile {
  path: string;
  content: string | Uint8Array;
  mode?: number;
}
export interface NextflowPreflightResult {
  ok: boolean;
  compatibilityErrors: string[];
  securityErrors: string[];
  containerErrors: string[];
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

function processContainerErrors(files: Map<string, string>): string[] {
  const processNames = new Set<string>();
  const processHasContainer = new Set<string>();
  for (const [alias, original] of files) {
    if (!alias.endsWith(".nf")) continue;
    const contents = stripCommentsKeepStrings(original);
    const starts = [...contents.matchAll(PROCESS_DEF)];
    starts.forEach((match, index) => {
      const name = match[1];
      processNames.add(name);
      const start = match.index ?? 0;
      const end = starts[index + 1]?.index ?? contents.length;
      const block = contents.slice(start, end);
      if (CONTAINER_DIRECTIVE.test(block)) processHasContainer.add(name);
    });
  }
  const configOverrides: Array<{ selector: string; hasContainer: boolean }> = [];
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
      configOverrides.push({ selector: match[1], hasContainer: CONTAINER_DIRECTIVE.test(source.slice(start + 1, end)) });
    }
  }
  const missing: string[] = [];
  for (const name of [...processNames].sort()) {
    let covered = processHasContainer.has(name);
    if (!covered) {
      covered = configOverrides.some(({ selector, hasContainer }) => {
        if (!hasContainer) return false;
        try {
          const regex = new RegExp(`^(?:${selector})$`);
          return [name, `<ANY>:${name}`, `workflow:${name}`].some((candidate) => regex.test(candidate));
        } catch { return selector === name || selector === `<ANY>:${name}` || selector === `workflow:${name}`; }
      });
    }
    if (!covered) missing.push(`process ${name} has no static container image or matching withName override`);
  }
  return missing;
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
export function preflightNextflowBundle(input: { files: readonly NextflowBundleFile[] }): NextflowPreflightResult {
  const compatibilityErrors: string[] = [];
  const securityErrors: string[] = [];
  const seen = new Set<string>();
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
    if (typeof file.content !== "string" && !(file.content instanceof Uint8Array)) { securityErrors.push(`${file.path}: content must be bytes or text`); continue; }
    if (file.mode !== undefined && (!Number.isSafeInteger(file.mode) || file.mode < 0)) { securityErrors.push(`${file.path}: mode is invalid`); continue; }
    seen.add(file.path);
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
  const containerErrors = processContainerErrors(submissionText);
  const { bundleHash, bundleFileHashes } = hashBundle(submissionBytes);
  const notSubmittedFiles = [...sourceFiles.keys()].filter((alias) => !isSubmissionAlias(alias)).sort();
  return {
    ok: compatibilityErrors.length === 0 && securityErrors.length === 0 && containerErrors.length === 0,
    compatibilityErrors: [...new Set(compatibilityErrors)].sort(),
    securityErrors: [...new Set(securityErrors)].sort(),
    containerErrors,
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
}): NextflowPreflightResult & { hashMatches: boolean } {
  const result = preflightNextflowBundle({ files: input.files });
  const portableMatches = input.frozenPortableConfigHash === undefined || result.portableConfigHash === input.frozenPortableConfigHash;
  return { ...result, hashMatches: result.ok && result.bundleHash === input.frozenBundleHash && portableMatches };
}
