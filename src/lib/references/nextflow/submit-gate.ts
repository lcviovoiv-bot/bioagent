/**
 * W10 — Nextflow 提交前的 hash 对齐门禁（运行时 adapter）
 *
 * base 的 `preflight.ts` 已经冻结了 `preflightNextflowBundle`（三类错误：兼容性/
 * 安全/容器）与 `verifyNextflowBundleHash`（重算对齐，返回 hashMatches）。但它
 * 只回答「这一份文件快照自洽与否」，没有把「批准时冻结的 hash」与「真正提交前
 * 的 hash」之间的漂移作为**提交门禁**执行 —— 也就是 T19 要求、但 base 缺的：
 *
 *   「preflight 和 submit 必须对同一份不可变文件快照计算同一个 bundle hash，
 *     任何漂移都必须在真正提交前被拒绝，而不是提交后才追认。」
 *
 * 本模块是确定性、可测试的运行时 adapter，把「提交前 hash 对齐」落成可执行门禁：
 *
 *   - `freezeSubmission`：批准时对文件快照跑一次 preflight，冻结 bundle hash +
 *     每个文件的 hash + portable hash 作为唯一事实源；
 *   - `assertSubmittable`：真正提交前，用同一算法对「实际要提交的快照」重算并
 *     对齐冻结 hash，逐文件报告新增/消失/变更，任何漂移都返回 submittable=false。
 *
 * 提交 adapter（`src/lib/hpc/tianhe.ts` 的 `submit`）应在本门禁返回 `submittable`
 * 之后才被允许真正下发 yhbatch；本层是那道门禁的纯判定核心，不碰真实网络/集群。
 */

import {
  preflightNextflowBundle,
  type NextflowBundleFile,
} from "./preflight";

/** 冻结的提交包 —— preflight 与 submit 共享的单一 hash 事实源。 */
export interface FrozenSubmission {
  /** 白名单内提交文件的整体 sha256。 */
  bundleHash: string;
  /** 平台自有 portable.config 的 sha256（单独钉住，与 bundle 分离）。 */
  portableConfigHash: string | null;
  /** 每个提交文件的 sha256（用于 drift 报告）。 */
  fileHashes: Record<string, string>;
  /** 白名单选出的提交文件相对路径。 */
  submissionFiles: string[];
}

/** 冻结结果。 */
export interface FreezeResult {
  ok: boolean;
  frozen: FrozenSubmission;
  compatibilityErrors: string[];
  securityErrors: string[];
  containerErrors: string[];
}

/** 提交前对齐判定。 */
export interface SubmissionGate {
  /** 整体 bundle hash 是否一致。 */
  hashMatches: boolean;
  /** portable.config hash 是否一致（冻结时无 portable 则视为一致）。 */
  portableMatches: boolean;
  /** 两者同时成立才允许提交 —— 提交链路的唯一门禁。 */
  submittable: boolean;
  /** 相对冻结快照发生变化的文件。 */
  driftedFiles: string[];
  /** 相对冻结快照新增的文件。 */
  addedFiles: string[];
  /** 相对冻结快照消失的文件。 */
  removedFiles: string[];
  /** 当前快照的 preflight 是否通过（兼容性/安全/容器三类都干净）。 */
  preflightOk: boolean;
}

/**
 * 批准时冻结提交包：跑一次 preflight，产出 bundle hash + 文件 hash + portable
 * hash 的单一事实源。
 */
export function freezeSubmission(files: readonly NextflowBundleFile[]): FreezeResult {
  const result = preflightNextflowBundle({ files });
  return {
    ok: result.ok,
    frozen: {
      bundleHash: result.bundleHash,
      portableConfigHash: result.portableConfigHash,
      fileHashes: result.bundleFileHashes,
      submissionFiles: result.submissionFiles,
    },
    compatibilityErrors: result.compatibilityErrors,
    securityErrors: result.securityErrors,
    containerErrors: result.containerErrors,
  };
}

/**
 * 提交前对齐：用同一算法对「实际要提交的快照」重算并与冻结 hash 对齐。
 * 任何漂移（文件变更/新增/消失）都让 submittable=false，提交 adapter 必须据此拒绝。
 */
export function assertSubmittable(
  files: readonly NextflowBundleFile[],
  frozen: FrozenSubmission,
): SubmissionGate {
  const result = preflightNextflowBundle({ files });
  const current = result.bundleFileHashes;
  const frozenFiles = new Set(Object.keys(frozen.fileHashes));
  const currentFiles = new Set(Object.keys(current));

  const driftedFiles = Array.from(currentFiles)
    .filter((path) => frozenFiles.has(path) && current[path] !== frozen.fileHashes[path])
    .sort();
  const addedFiles = Array.from(currentFiles).filter((path) => !frozenFiles.has(path)).sort();
  const removedFiles = Array.from(frozenFiles).filter((path) => !currentFiles.has(path)).sort();

  const hashMatches =
    result.ok &&
    result.bundleHash === frozen.bundleHash &&
    driftedFiles.length === 0 &&
    addedFiles.length === 0 &&
    removedFiles.length === 0;
  const portableMatches =
    frozen.portableConfigHash === null || result.portableConfigHash === frozen.portableConfigHash;

  return {
    hashMatches,
    portableMatches,
    submittable: hashMatches && portableMatches,
    driftedFiles,
    addedFiles,
    removedFiles,
    preflightOk: result.ok,
  };
}
