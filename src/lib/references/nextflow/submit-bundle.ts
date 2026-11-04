import path from "node:path";
import {
  preflightNextflowBundle,
  PROTECTED_USER_CONFIG_KEYS,
  validateBundleAlias,
  type NextflowBundleFile,
  type NextflowPreflightResult,
} from "./preflight";

/**
 * T19 — preflight/submit 同 hash 合同。
 *
 * 设计不变量：
 * 1. preflight 和 submit 必须对同一份不可变文件快照计算同一个 bundle hash。
 *    `freezeSubmitBundle` 在批准时冻结一次，`verifySubmitBundle` 在真正提交前用
 *    同一算法重算并对齐，任何漂移都以「哪个文件变了」的形式可诊断地暴露出来。
 * 2. 白名单（哪些文件进入 submission bundle）与平台保留配置（那 15 个平台自有的
 *    config 键）是两个独立关切：allowlist 决定提交哪些文件，保留键只约束用户
 *    config，平台自有的 conf/portable.config 不在 allowlist 内、不受该约束。
 * 3. 保留键检查是词法的（连注释/字符串里的同名标识符也命中），因此每次命中都附带
 *    行号/列号/上下文和 masked 标记，让「误拒」可被定位、可被判定是否假阳性。
 */

/** 平台保留的 config 键，来自 preflight 的单一事实源。 */
export const PLATFORM_RESERVED_CONFIG_KEYS: readonly string[] = PROTECTED_USER_CONFIG_KEYS;

const RESERVED_KEYS = new Set<string>(PROTECTED_USER_CONFIG_KEYS);
const IDENTIFIER = /\b[A-Za-z_][A-Za-z0-9_]*\b/g;
// 与 preflight 保持一致的注释/字符串扫描（含位置信息）。
const STRING_OR_COMMENT = /('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

/** 一次平台保留键的词法命中，附带足以判断是否误拒的位置信息。 */
export interface LexicalDiagnostic {
  /** 命中所在的 config 文件路径。 */
  path: string;
  /** 命中的平台保留键名。 */
  key: string;
  /** 1-based 行号。 */
  line: number;
  /** 1-based 列号（字节偏移）。 */
  column: number;
  /** 命中所在行的完整文本（去掉首尾空白）。 */
  context: string;
  /** 命中是否落在注释或字符串字面量内 —— 通常是词法误拒（假阳性）。 */
  masked: boolean;
}

/**
 * 运行时版本绑定 —— 形状直接搬自 `ExecutionManifest.runtime`。
 * `SubmitBundle` 不再只描述文件字节：审批同时钉住 nextflow/java/runner 的
 * 版本与 sha256，换版本即 drift。
 */
export interface SubmitBundleRuntime {
  nextflowVersion: string;
  nextflowSha256: string;
  javaVersion: string;
  javaSha256: string;
  runnerVersion: string;
  runnerSha256: string;
  targetId: string;
}

/** 静态容器绑定 —— 形状搬自 `ExecutionManifest.containers`，digest 由镜像自带。 */
export interface SubmitBundleContainer {
  process: string;
  image: string;
  objectSha256: string;
}

/** 输入绑定 —— 形状搬自 `ExecutionManifest.inputs`。 */
export interface SubmitBundleInput {
  fileId: string;
  ownerId: string;
  projectId: string;
  role: "input" | "reference";
  alias: string;
  sha256: string;
  size: number;
}

/**
 * 冻结时的服务端证据。runtime/inputs 只能来自服务端策略或已批准的输入记录，
 * 不得由提交方在 params 里自报；approvedMounts 是已批准的挂载快照。
 */
export interface SubmitBundleBinding {
  runtime?: SubmitBundleRuntime | null;
  inputs?: readonly SubmitBundleInput[];
  approvedMounts?: readonly string[];
}

/** 冻结后的提交包 —— preflight 与 submit 共享的单一 hash 事实源。 */
export interface SubmitBundle {
  /** 白名单内提交文件的整体 sha256。 */
  bundleHash: string;
  /** 平台自有 portable.config 的 sha256（单独钉住，与 bundle 分离）。 */
  portableConfigHash: string;
  /** 每个提交文件的 sha256（用于 drift 报告）。 */
  fileHashes: Record<string, string>;
  /** 白名单选出的提交文件相对路径。 */
  submissionFiles: string[];
  /** nextflow/java/runner 版本与 sha256；`null` 表示未绑定（失败关闭的严格比较）。 */
  runtime: SubmitBundleRuntime | null;
  /** 静态容器绑定（process → image@sha256）。 */
  containers: SubmitBundleContainer[];
  /** 已批准的输入集合（fileId/sha256/size）。 */
  inputs: SubmitBundleInput[];
  /** bundle 实际引用、且已在批准快照里的 mount 根。 */
  mounts: string[];
}

export interface SubmitBundleFreeze {
  ok: boolean;
  /** Baseline exists only after every preflight gate passes. */
  bundle: SubmitBundle | null;
  /** 完整 preflight 结果（兼容性/安全/容器三类错误）。 */
  result: NextflowPreflightResult;
  /** 平台保留键的词法命中诊断（误拒可定位）。 */
  lexicalDiagnostics: LexicalDiagnostic[];
}

export interface SubmitBundleDrift {
  /** Frozen baseline is structurally complete and was accepted by freeze. */
  baselineValid: boolean;
  /** 整体 bundle hash 是否一致。 */
  hashMatches: boolean;
  /** portable.config hash 是否一致；缺少任一侧 hash 都失败关闭。 */
  portableMatches: boolean;
  /** runtime 版本/sha256 是否一致。 */
  runtimeMatches: boolean;
  /** 容器集合是否一致。 */
  containersMatch: boolean;
  /** 输入集合是否一致。 */
  inputsMatch: boolean;
  /** 引用的 mount 集合是否一致。 */
  mountsMatch: boolean;
  /** 以上全部成立才允许提交 —— 提交链路的唯一门禁。 */
  submittable: boolean;
  /** hash 发生变化的文件。 */
  driftedFiles: string[];
  /** 提交快照里新增的文件。 */
  addedFiles: string[];
  /** 相对冻结快照消失的文件。 */
  removedFiles: string[];
}

function lineColumnAt(source: string, index: number): { line: number; column: number } {
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < index; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return { line, column: index - lastNewline };
}

function lineTextAt(source: string, index: number): string {
  const start = source.lastIndexOf("\n", index - 1) + 1;
  let end = source.indexOf("\n", index);
  if (end === -1) end = source.length;
  return source.slice(start, end).trim();
}

/** 计算所有注释/字符串字面量区间，用于判断词法命中是否被 mask。 */
function maskedSpans(source: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  STRING_OR_COMMENT.lastIndex = 0;
  for (let match = STRING_OR_COMMENT.exec(source); match !== null; match = STRING_OR_COMMENT.exec(source)) {
    spans.push([match.index, match.index + match[0].length]);
  }
  return spans;
}

function isMasked(spans: Array<[number, number]>, index: number): boolean {
  return spans.some(([start, end]) => index >= start && index < end);
}

/**
 * 扫描所有用户 config 文件（排除平台自有的 portable.config）里对平台保留键的
 * 词法命中，逐条附带位置与 masked 标记，让误拒可诊断。
 */
export function diagnoseProtectedConfigHits(files: readonly NextflowBundleFile[]): LexicalDiagnostic[] {
  const diagnostics: LexicalDiagnostic[] = [];
  for (const file of files) {
    if (!file.path.endsWith(".config")) continue;
    // 平台自有的 portable.config 不在此约束内（白名单与保留配置分离）。
    if (file.path === "conf/portable.config") continue;
    const source = typeof file.content === "string" ? file.content : Buffer.from(file.content).toString("utf8");
    const spans = maskedSpans(source);
    IDENTIFIER.lastIndex = 0;
    const seen = new Set<string>();
    for (let match = IDENTIFIER.exec(source); match !== null; match = IDENTIFIER.exec(source)) {
      const identifier = match[0];
      if (!RESERVED_KEYS.has(identifier)) continue;
      const positionKey = `${identifier}:${match.index}`;
      if (seen.has(positionKey)) continue;
      seen.add(positionKey);
      const { line, column } = lineColumnAt(source, match.index);
      diagnostics.push({
        path: file.path,
        key: identifier,
        line,
        column,
        context: lineTextAt(source, match.index),
        masked: isMasked(spans, match.index),
      });
    }
  }
  return diagnostics;
}

/**
 * 在批准时冻结提交包：跑一次 preflight，产出 bundle hash + 文件 hash + portable
 * hash 的单一事实源，并附带保留键词法诊断。
 */
export function freezeSubmitBundle(
  files: readonly NextflowBundleFile[],
  binding: SubmitBundleBinding = {},
): SubmitBundleFreeze {
  const result = preflightNextflowBundle({ files, approvedMounts: binding.approvedMounts });
  const runtime = binding.runtime === undefined || binding.runtime === null ? null : { ...binding.runtime };
  const inputs = normalizeInputs(binding.inputs ?? []);
  // A failed preflight must not mint something a caller can later mistake for
  // an approval baseline. portable.config is mandatory for this contract, and
  // server-supplied runtime/input evidence must itself be well formed.
  const bundle: SubmitBundle | null = result.ok && isSha256(result.portableConfigHash) &&
    (runtime === null || isRuntimeBinding(runtime)) && inputs !== null
    ? {
        bundleHash: result.bundleHash,
        portableConfigHash: result.portableConfigHash,
        fileHashes: result.bundleFileHashes,
        submissionFiles: result.submissionFiles,
        runtime,
        containers: result.containers.map((entry) => ({ ...entry })),
        inputs: inputs.map((entry) => ({ ...entry })),
        mounts: [...result.mounts],
      }
    : null;
  return {
    ok: result.ok && bundle !== null,
    bundle,
    result,
    lexicalDiagnostics: diagnoseProtectedConfigHits(files),
  };
}

/**
 * 在真正提交前，用同一算法对「实际要提交的快照」重算并对齐冻结的 bundle hash。
 * 返回 drift 报告，逐文件指出新增/消失/变更，任何漂移都会让 hashMatches 为 false。
 */
export function verifySubmitBundle(
  files: readonly NextflowBundleFile[],
  frozen: SubmitBundle | null | undefined,
  binding: SubmitBundleBinding = {},
): SubmitBundleDrift {
  const baselineValid = isValidSubmitBundle(frozen);
  // The frozen mount list is itself the approval snapshot: a path outside it is
  // an unapproved mount, not a new declaration the verifier may widen.
  const approvedMounts = baselineValid ? frozen.mounts : [];
  const result = preflightNextflowBundle({ files, approvedMounts });
  const current = result.bundleFileHashes;
  const frozenFiles = new Set(baselineValid ? Object.keys(frozen.fileHashes) : []);
  const currentFiles = new Set(Object.keys(current));

  const driftedFiles = [...currentFiles]
    .filter((path) => frozenFiles.has(path) && current[path] !== frozen?.fileHashes[path])
    .sort();
  const addedFiles = [...currentFiles].filter((path) => !frozenFiles.has(path)).sort();
  const removedFiles = [...frozenFiles].filter((path) => !currentFiles.has(path)).sort();

  const hashMatches =
    baselineValid &&
    result.ok &&
    result.bundleHash === frozen.bundleHash &&
    driftedFiles.length === 0 &&
    addedFiles.length === 0 &&
    removedFiles.length === 0;
  const portableMatches = baselineValid && result.ok && isSha256(result.portableConfigHash) &&
    result.portableConfigHash === frozen.portableConfigHash;
  const currentRuntime = binding.runtime === undefined || binding.runtime === null ? null : binding.runtime;
  const currentInputs = normalizeInputs(binding.inputs ?? []);
  const runtimeMatches = baselineValid && result.ok && sameJson(normalizeRuntime(frozen.runtime), normalizeRuntime(currentRuntime));
  const containersMatch = baselineValid && result.ok && sameJson(
    frozen.containers.map((entry) => ({ ...entry })).sort((a, b) => compareText(a.process, b.process)),
    result.containers.map((entry) => ({ ...entry })).sort((a, b) => compareText(a.process, b.process)),
  );
  const inputsMatch = baselineValid && result.ok && currentInputs !== null && sameJson(
    frozen.inputs.map((entry) => ({ ...entry })).sort((a, b) => compareText(a.alias, b.alias)),
    currentInputs.map((entry) => ({ ...entry })).sort((a, b) => compareText(a.alias, b.alias)),
  );
  const mountsMatch = baselineValid && result.ok && sameJson([...frozen.mounts].sort(compareText), result.mounts);

  return {
    baselineValid, hashMatches, portableMatches, runtimeMatches, containersMatch, inputsMatch, mountsMatch,
    submittable: hashMatches && portableMatches && runtimeMatches && containersMatch && inputsMatch && mountsMatch,
    driftedFiles, addedFiles, removedFiles,
  };
}

function compareText(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function sameJson(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b); }

function isSha256(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);
}

const RUNTIME_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const CONTAINER_IMAGE = /^[A-Za-z0-9][A-Za-z0-9._:/-]*@sha256:[0-9a-f]{64}$/;
const MOUNT_POINT = /^\/(?:[^/\\\x00-\x1f\x7f]+)(?:\/[^/\\\x00-\x1f\x7f]+)+$/;

function isRuntimeBinding(value: unknown): value is SubmitBundleRuntime {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const runtime = value as Record<string, unknown>;
  return Object.keys(runtime).length === 7 &&
    ["nextflowVersion", "javaVersion", "runnerVersion", "targetId"].every((key) => typeof runtime[key] === "string" && RUNTIME_NAME.test(runtime[key] as string)) &&
    ["nextflowSha256", "javaSha256", "runnerSha256"].every((key) => isSha256(runtime[key]));
}

function isContainerBinding(value: unknown): value is SubmitBundleContainer {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const container = value as Record<string, unknown>;
  return Object.keys(container).length === 3 &&
    typeof container.process === "string" && RUNTIME_NAME.test(container.process) &&
    typeof container.image === "string" && CONTAINER_IMAGE.test(container.image) &&
    isSha256(container.objectSha256) && container.image.endsWith(`@sha256:${container.objectSha256}`);
}

function isInputBinding(value: unknown): value is SubmitBundleInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return Object.keys(input).length === 7 &&
    ["fileId", "ownerId", "projectId"].every((key) => typeof input[key] === "string" && RUNTIME_NAME.test(input[key] as string)) &&
    (input.role === "input" || input.role === "reference") &&
    typeof input.alias === "string" && validateBundleAlias(input.alias) === null &&
    isSha256(input.sha256) && Number.isSafeInteger(input.size) && (input.size as number) >= 0;
}

function normalizeRuntime(value: SubmitBundleRuntime | null): SubmitBundleRuntime | null {
  return value === null ? null : {
    nextflowVersion: value.nextflowVersion,
    nextflowSha256: value.nextflowSha256,
    javaVersion: value.javaVersion,
    javaSha256: value.javaSha256,
    runnerVersion: value.runnerVersion,
    runnerSha256: value.runnerSha256,
    targetId: value.targetId,
  };
}

/** Sort + validate server-supplied input evidence; `null` means fail closed. */
function normalizeInputs(value: readonly SubmitBundleInput[]): SubmitBundleInput[] | null {
  if (!Array.isArray(value) || value.length > 256) return null;
  const aliases = new Set<string>();
  const fileIds = new Set<string>();
  const inputs: SubmitBundleInput[] = [];
  for (const entry of value) {
    const input = entry && typeof entry === "object" ? { ...(entry as SubmitBundleInput) } : entry;
    if (!isInputBinding(input)) return null;
    if (aliases.has(input.alias) || fileIds.has(input.fileId)) return null;
    aliases.add(input.alias);
    fileIds.add(input.fileId);
    inputs.push(input);
  }
  return inputs.sort((a, b) => compareText(a.alias, b.alias));
}

function isValidSubmitBundle(value: SubmitBundle | null | undefined): value is SubmitBundle {
  if (!value || !isSha256(value.bundleHash) || !isSha256(value.portableConfigHash)) return false;
  if (!value.fileHashes || typeof value.fileHashes !== "object" || Array.isArray(value.fileHashes)) return false;
  if (!Array.isArray(value.submissionFiles) || value.submissionFiles.length === 0) return false;
  const paths = value.submissionFiles;
  if (!paths.every((path) => typeof path === "string" && validateBundleAlias(path) === null)) return false;
  const pathSet = new Set(paths);
  const hashPaths = Object.keys(value.fileHashes);
  if (pathSet.size !== paths.length || hashPaths.length !== pathSet.size || hashPaths.some((path) => !pathSet.has(path))) return false;
  const hashes = Object.values(value.fileHashes);
  if (!(hashes.length > 0 && hashes.every(isSha256))) return false;
  if (value.runtime !== null && !isRuntimeBinding(value.runtime)) return false;
  if (!Array.isArray(value.containers) || value.containers.length > 256 || !value.containers.every(isContainerBinding)) return false;
  if (new Set(value.containers.map((entry) => entry.process)).size !== value.containers.length) return false;
  if (!Array.isArray(value.inputs) || value.inputs.length > 256 || !value.inputs.every(isInputBinding)) return false;
  if (new Set(value.inputs.map((entry) => entry.alias)).size !== value.inputs.length ||
    new Set(value.inputs.map((entry) => entry.fileId)).size !== value.inputs.length) return false;
  if (!Array.isArray(value.mounts) || value.mounts.length > 64 ||
    !value.mounts.every((mount) => typeof mount === "string" && MOUNT_POINT.test(mount) && path.posix.normalize(mount) === mount)) return false;
  return new Set(value.mounts).size === value.mounts.length;
}
