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
  /** 两者同时成立才允许提交 —— 提交链路的唯一门禁。 */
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
export function freezeSubmitBundle(files: readonly NextflowBundleFile[]): SubmitBundleFreeze {
  const result = preflightNextflowBundle({ files });
  // A failed preflight must not mint something a caller can later mistake for
  // an approval baseline. portable.config is mandatory for this contract.
  const bundle: SubmitBundle | null = result.ok && isSha256(result.portableConfigHash)
    ? {
        bundleHash: result.bundleHash,
        portableConfigHash: result.portableConfigHash,
        fileHashes: result.bundleFileHashes,
        submissionFiles: result.submissionFiles,
      }
    : null;
  return {
    ok: result.ok,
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
): SubmitBundleDrift {
  const result = preflightNextflowBundle({ files });
  const current = result.bundleFileHashes;
  const baselineValid = isValidSubmitBundle(frozen);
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

  return { baselineValid, hashMatches, portableMatches, submittable: hashMatches && portableMatches, driftedFiles, addedFiles, removedFiles };
}

function isSha256(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);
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
  return hashes.length > 0 && hashes.every(isSha256);
}
