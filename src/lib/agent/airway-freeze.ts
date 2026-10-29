import { createHash } from "node:crypto";
import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * T17 — 冻结 Airway 输入与科学验收（P10）。
 *
 * Airway 是首个科研纵向闭环（T18）的种子数据集：Himes et al. 2014（PLoS One）
 * 的 RNA-seq，Bioconductor `airway` 1.30.0 / Bioconductor 3.22（ExperimentData，LGPL），
 * 63,677 基因 × 8 样本。历史 v1 的 64,102 行假设保留为 legacy，不代表该 release。
 * 样本（4 个细胞系 × dex 处理/对照，配对设计）。
 *
 * 本模块做三件事，对应 T17 三条验收：
 * 1. 锁定包 / 设计 / 阈值 / 容差：AIRWAY_LOCK / AIRWAY_THRESHOLDS /
 *    AIRWAY_PACKAGES / AIRWAY_TOLERANCE，来自第49轮实证 PLAN.md + airway 公开事实。
 * 2. 确认合法原始输入可得：airwayInputAvailability 诚实报告本机是否定位到原始
 *    counts/metadata，并列出合法来源（Bioconductor / 平台沙箱）。可用性报告区分
 *    "文件存在"（present_unverified）与"结构 + 字节已核验"（available）：绝不把
 *    文件存在当成"输入已 verified"。
 * 3. 缺输入 blocked 不造数据：freezeAirwayInput 在原始 counts/metadata 缺失或
 *    结构不合法时返回明确的 blocked，绝不凭空生成 counts；结构合法只表示
 *    "结构 + 字节已核验"，来源 / 采集环境仍保持 unverified，绝不 production_ready。
 *
 * 读取边界（CTRL-226-loader-links）：`existsSync/statSync/readFileSync` 会跟随
 * 软链接，Python 盘点工具的敏感路径/别名策略覆盖不了这条 TS 读取路径。因此在
 * 读取任何字节之前先做可信路径/身份核验：输入目录必须是绝对路径、非软链接、
 * 解析后仍在原位；输入文件必须是常规文件、非软链接、nlink===1（拒绝硬链接别名）；
 * 打开用 O_NOFOLLOW（平台可用时），打开后再用 fstat 对 fd 的 dev/ino/nlink 与
 * lstat 结果比对，凡"核验与打开之间被替换"一律拒绝，绝不先读字节再按结构拒绝。
 * 结构合法只表示"结构 + 字节已核验"，绝不等于来源/环境 verified。
 *
 * 科学验收标准 airwayAcceptanceCriteria 刻意不含「必须显著」「PCA 必须组间分离」，
 * 与 T14 的 no_forced_significance / no_forced_pca 语义对齐（T18 接入）。
 */

/** 8 个样本的锁定身份（airway 公开 colData + 第49轮实证列头）。 */
export const AIRWAY_SAMPLES = [
  { run: "SRR1039508", cell: "N61311", dex: "untrt" },
  { run: "SRR1039509", cell: "N61311", dex: "trt" },
  { run: "SRR1039512", cell: "N052611", dex: "untrt" },
  { run: "SRR1039513", cell: "N052611", dex: "trt" },
  { run: "SRR1039516", cell: "N080611", dex: "untrt" },
  { run: "SRR1039517", cell: "N080611", dex: "trt" },
  { run: "SRR1039520", cell: "N061011", dex: "untrt" },
  { run: "SRR1039521", cell: "N061011", dex: "trt" },
] as const;

export type AirwaySample = (typeof AIRWAY_SAMPLES)[number];
export type AirwayRun = AirwaySample["run"];
export type AirwayDex = AirwaySample["dex"];

/** Versioned source identity for the newly verified upstream release. */
export const AIRWAY_RELEASE = {
  contractId: "airway-freeze-v2",
  releaseId: "bioconductor-3.22-airway-1.30.0",
  packageVersion: "1.30.0",
  bioconductorVersion: "3.22",
  archiveUrl: "https://bioconductor.org/packages/3.22/data/experiment/src/contrib/airway_1.30.0.tar.gz",
  archiveSha256: "78f2179b25983313d5450876236f92b58c10d0845d62b7a832329e32c871cad1",
  rdataMember: "airway/data/airway.RData",
  rdataBytes: 5651312,
  rdataSha256: "98d05e82867ae4bed92295eb8863ab6c1aa694876f2b29b455c30a559f801cd0",
  license: "LGPL",
  nGenes: 63677,
  nSamples: 8,
} as const;

/** Retained for audit/history only. It is not the active v2 acceptance target. */
export const AIRWAY_LEGACY_FREEZE_V1 = {
  contractId: "airway-freeze-v1",
  nGenes: 64102,
  nSamples: 8,
  status: "superseded_unverified",
} as const;

export const AIRWAY_LOCK = {
  dataset: "airway",
  source: "Himes et al. 2014, PLoS One; Bioconductor airway (ExperimentData)",
  releaseId: AIRWAY_RELEASE.releaseId,
  license: AIRWAY_RELEASE.license,
  geneIdFormat: "ensembl",
  nSamples: 8,
  nCellLines: 4,
  nGenes: AIRWAY_RELEASE.nGenes,
  /** 配对设计：cell line 作为配对因子，阻断供体间方差。 */
  formula: "~ cell + dex",
  referenceLevel: "untrt",
  contrast: "trt_vs_untrt",
} as const;

export const AIRWAY_THRESHOLDS = {
  /** BH-FDR 显著性阈值。 */
  padjMax: 0.05,
  /** fold-change 判据的下限（shrunken LFC）。 */
  log2fcMinAbs: 1,
} as const;

export const AIRWAY_PACKAGES = {
  deseq2: "DESeq2",
  /** LFC shrinkage（用于可视化与 fold-change 判据）。 */
  shrinkage: "apeglm",
  /** n=8 用 rlog（skill 约定）。 */
  transform: "rlog",
} as const;

export const AIRWAY_TOLERANCE = {
  /** log2FC 数值比较容差。 */
  log2fc: 1e-6,
  /** padj 数值比较容差。 */
  padj: 1e-12,
} as const;

/** 合法原始输入来源。 */
export type AirwayInputSource = "bioconductor" | "platform_upload" | "local_dir";

/**
 * 输入可得性报告 —— 刻意区分三档：
 * - `available`：已读取真实字节、结构校验通过、并算出 sha256（结构/字节核验）。
 * - `present_unverified`：文件存在但结构非法 / 超上限 / 读失败 —— 绝不等于已核验。
 * - `blocked`：定位不到目录或某个输入文件缺失。
 *
 * `available` 的 `sourceVerified` / `environmentVerified` 恒为 false：本机定位 +
 * 结构合格只能证明"字节可读且结构合法"，不能证明真实出处 / 许可 / 采集环境。
 */
export type AirwayInputAvailability =
  | {
      kind: "available";
      countsPath: string;
      metadataPath: string;
      source: AirwayInputSource;
      countsHash: string;
      metadataHash: string;
      structuralVerified: true;
      sourceVerified: false;
      environmentVerified: false;
    }
  | {
      kind: "present_unverified";
      countsPath?: string;
      metadataPath?: string;
      reason: "invalid_counts" | "invalid_metadata" | "unreadable";
      detail: string;
    }
  | {
      kind: "blocked";
      reason:
        | "not_located"
        | "missing_counts"
        | "missing_metadata"
        | "untrusted_dir"
        | "symlink"
        | "hardlink"
        | "not_regular";
      detail: string;
    };

/** 平台沙箱里第49轮实证使用的输入路径（引用，非本机文件）。 */
export const AIRWAY_PLATFORM_INPUT = {
  counts: "/mnt/user-uploads/airway_rawcounts.csv",
  metadata: "/mnt/user-uploads/airway_metadata.csv",
} as const;

/** 可用性核验时整块读入内存的字节上限（防误读超大文件；Airway 63677×8 远低于此）。 */
export const AIRWAY_MAX_INPUT_BYTES = 256 * 1024 * 1024;

/** 大小写不敏感路径比较（Windows 文件系统不区分大小写）。 */
function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isNotFound(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "ENOENT");
}

function isInsideRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * 可信输入目录：绝对路径、非软链接、解析后仍在原位。返回 realpath 后的规范
 * 根目录（后续文件路径都基于它构造，避免软链接父目录）。
 */
function resolveTrustedDir(dir: string): { ok: true; canonical: string } | { ok: false; detail: string } {
  if (!isAbsolute(dir)) {
    return { ok: false, detail: `输入目录必须为绝对路径（拒绝相对路径/受限位置）：${dir}` };
  }
  const abs = resolve(dir);
  let canonical: string;
  try {
    canonical = realpathSync(abs);
  } catch {
    return { ok: false, detail: `输入目录无法解析：${dir}` };
  }
  let dirStat;
  try {
    dirStat = lstatSync(abs);
  } catch {
    return { ok: false, detail: `输入目录不可读：${dir}` };
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    return { ok: false, detail: `输入目录不可信（软链接或非目录）：${dir}` };
  }
  if (!samePath(canonical, abs)) {
    return { ok: false, detail: `输入目录经软链接解析到外部位置：${dir} -> ${canonical}` };
  }
  return { ok: true, canonical };
}

type TrustedRead =
  | { ok: true; bytes: Buffer; sha256: string; stat: { dev: number; ino: number; size: number } }
  | {
      ok: false;
      reason: "not_located" | "symlink" | "hardlink" | "not_regular" | "oversize" | "unreadable";
      detail: string;
    };

/**
 * 在读取任何字节之前核验输入文件的可信边界，然后从打开的文件描述符读取并
 * 重算 sha256（读与 hash 用同一 fd，避免"核验后再重开"的竞态）：
 *  1. lstat 拒绝软链接、非常规文件、nlink>1 的硬链接；
 *  2. realpath 必须等于 resolve(path)（父目录链无软链接）；
 *  3. 用 O_NOFOLLOW（平台可用时）打开，fstat 再核对 dev/ino/nlink 与 lstat 一致，
 *     "核验与打开之间被替换"一律拒绝，绝不先读字节再按结构拒绝。
 */
function readTrustedFile(root: string, fileName: string, maxBytes: number): TrustedRead {
  const candidate = join(root, fileName);
  if (!isInsideRoot(root, candidate)) {
    return { ok: false, reason: "not_regular", detail: `输入路径越出可信根目录：${candidate}` };
  }

  let preStat;
  try {
    preStat = lstatSync(candidate);
  } catch (error) {
    if (isNotFound(error)) return { ok: false, reason: "not_located", detail: `缺 ${candidate}` };
    return { ok: false, reason: "unreadable", detail: `无法读取输入：${candidate}` };
  }
  if (preStat.isSymbolicLink()) {
    return { ok: false, reason: "symlink", detail: `输入是软链接，拒绝读取：${candidate}` };
  }
  if (!preStat.isFile()) {
    return { ok: false, reason: "not_regular", detail: `输入不是常规文件：${candidate}` };
  }
  if (preStat.nlink > 1) {
    return { ok: false, reason: "hardlink", detail: `输入存在多个硬链接（nlink=${preStat.nlink}），拒绝读取：${candidate}` };
  }

  let canonicalFile: string;
  try {
    canonicalFile = realpathSync(candidate);
  } catch (error) {
    if (isNotFound(error)) return { ok: false, reason: "not_located", detail: `缺 ${candidate}` };
    return { ok: false, reason: "unreadable", detail: `无法解析输入：${candidate}` };
  }
  if (!samePath(canonicalFile, resolve(candidate))) {
    return { ok: false, reason: "symlink", detail: `输入路径经软链接解析到外部：${candidate} -> ${canonicalFile}` };
  }

  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  let fd: number;
  try {
    fd = openSync(candidate, flags);
  } catch (error) {
    if (isNotFound(error)) return { ok: false, reason: "not_located", detail: `缺 ${candidate}` };
    return { ok: false, reason: "unreadable", detail: `无法打开输入：${candidate}` };
  }

  try {
    const fdStat = fstatSync(fd);
    if (!fdStat.isFile()) {
      return { ok: false, reason: "not_regular", detail: `打开后的输入不是常规文件：${candidate}` };
    }
    if (fdStat.nlink > 1) {
      return { ok: false, reason: "hardlink", detail: `打开后的输入存在多个硬链接（nlink=${fdStat.nlink}），拒绝读取：${candidate}` };
    }
    if (fdStat.dev !== preStat.dev || fdStat.ino !== preStat.ino) {
      return { ok: false, reason: "unreadable", detail: `输入在核验与打开之间被替换，拒绝读取：${candidate}` };
    }
    if (fdStat.size > maxBytes) {
      return { ok: false, reason: "oversize", detail: `输入超过 ${maxBytes} 字节上限，拒绝整块读取核验（文件存在 ≠ 已核验）` };
    }

    const chunks: Buffer[] = [];
    let total = 0;
    const buffer = Buffer.alloc(64 * 1024);
    for (;;) {
      const n = readSync(fd, buffer, 0, buffer.length, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) {
        return { ok: false, reason: "oversize", detail: `输入超过 ${maxBytes} 字节上限，拒绝整块读取核验（文件存在 ≠ 已核验）` };
      }
      chunks.push(Buffer.from(buffer.subarray(0, n)));
    }
    const bytes = Buffer.concat(chunks, total);
    return {
      ok: true,
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      stat: { dev: fdStat.dev, ino: fdStat.ino, size: fdStat.size },
    };
  } finally {
    closeSync(fd);
  }
}

/**
 * 诚实报告原始输入是否可得。本机离线、未挂载时返回 blocked，并列出合法来源，
 * 绝不凭空声明输入可用。文件存在只是第一层：只有真实读取字节 + 结构校验 +
 * sha256 通过后才返回 available；文件存在但结构非法/读失败返回 present_unverified。
 * 软链接/硬链接/越界目录等不可信边界在读取前拒绝，返回 blocked。
 */
export function airwayInputAvailability(): AirwayInputAvailability {
  const dir = (process.env.AIRWAY_INPUT_DIR ?? "").trim();
  if (!dir) {
    return {
      kind: "blocked",
      reason: "not_located",
      detail:
        "未定位原始输入。合法来源：① Bioconductor 3.22 airway 1.30.0（LGPL）；② 平台沙箱 /mnt/user-uploads/airway_rawcounts.csv + airway_metadata.csv（第49轮实证路径）。本机离线未挂载，不得凭空造 counts。",
    };
  }

  const root = resolveTrustedDir(dir);
  if (!root.ok) return { kind: "blocked", reason: "untrusted_dir", detail: root.detail };

  const countsPath = `${dir}/airway_rawcounts.csv`;
  const metadataPath = `${dir}/airway_metadata.csv`;

  const counts = readTrustedFile(root.canonical, "airway_rawcounts.csv", AIRWAY_MAX_INPUT_BYTES);
  if (!counts.ok) {
    if (counts.reason === "not_located") return { kind: "blocked", reason: "missing_counts", detail: `缺 ${countsPath}` };
    if (counts.reason === "oversize" || counts.reason === "unreadable") {
      return { kind: "present_unverified", countsPath, metadataPath, reason: "unreadable", detail: counts.detail };
    }
    return { kind: "blocked", reason: counts.reason, detail: counts.detail };
  }

  const metadata = readTrustedFile(root.canonical, "airway_metadata.csv", AIRWAY_MAX_INPUT_BYTES);
  if (!metadata.ok) {
    if (metadata.reason === "not_located") return { kind: "blocked", reason: "missing_metadata", detail: `缺 ${metadataPath}` };
    if (metadata.reason === "oversize" || metadata.reason === "unreadable") {
      return { kind: "present_unverified", countsPath, metadataPath, reason: "unreadable", detail: metadata.detail };
    }
    return { kind: "blocked", reason: metadata.reason, detail: metadata.detail };
  }

  // counts 与 metadata 必须是两个不同文件，不允许通过硬链接别名。
  // Windows 在部分文件系统上把 ino 报成 0；此时 dev/ino 相等没有区分力，
  // 不能据此误判硬链接。真正的硬链接已由上面的 nlink>1 拒绝；只有 ino 可用时
  // 才追加 dev/ino 相等检查。
  if (
    counts.stat.ino !== 0 &&
    metadata.stat.ino !== 0 &&
    counts.stat.dev === metadata.stat.dev &&
    counts.stat.ino === metadata.stat.ino
  ) {
    return { kind: "blocked", reason: "hardlink", detail: "counts 与 metadata 指向同一文件（硬链接别名），拒绝读取" };
  }

  const countsText = counts.bytes.toString("utf8");
  const metadataText = metadata.bytes.toString("utf8");

  const metadataError = validateAirwayMetadata(metadataText);
  if (metadataError) {
    return { kind: "present_unverified", countsPath, metadataPath, reason: "invalid_metadata", detail: metadataError };
  }
  const countsError = validateAirwayCounts(countsText);
  if (countsError) {
    return { kind: "present_unverified", countsPath, metadataPath, reason: "invalid_counts", detail: countsError };
  }

  return {
    kind: "available",
    countsPath,
    metadataPath,
    source: "local_dir",
    countsHash: counts.sha256,
    metadataHash: metadata.sha256,
    structuralVerified: true,
    sourceVerified: false,
    environmentVerified: false,
  };
}

/** metadata 表头与语义列。 */
export interface AirwayMetadataRow {
  sample: AirwayRun;
  group: "control" | "treated";
  celltype: string;
  geo_id?: string;
}

function csvRows(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.split(",").map((cell) => cell.trim().replace(/^"|"$/g, "")));
}

/** 校验 metadata：8 样本、run 集合匹配、每个细胞系恰好 1 control + 1 treated（配对）。 */
export function validateAirwayMetadata(text: string): string | null {
  const rows = csvRows(text);
  if (rows.length === 0) return "metadata 为空";
  const header = rows[0];
  const sampleIdx = header.indexOf("sample");
  const groupIdx = header.indexOf("group");
  const cellIdx = header.indexOf("celltype");
  if (sampleIdx < 0 || groupIdx < 0 || cellIdx < 0) return "metadata 缺少 sample/group/celltype 列";

  const data = rows.slice(1);
  if (data.length !== AIRWAY_SAMPLES.length) return `metadata 应有 ${AIRWAY_SAMPLES.length} 个样本，实得 ${data.length}`;

  const byRun = new Map<string, AirwayMetadataRow>();
  for (const row of data) {
    if (row.length !== header.length) return `metadata 行列数不一致（${row.length} != ${header.length}）`;
    const run = row[sampleIdx];
    const group = row[groupIdx];
    const celltype = row[cellIdx];
    if (!run) return "metadata 存在空 sample";
    if (byRun.has(run)) return `metadata 存在重复样本 ${run}`;
    if (group !== "control" && group !== "treated") return `sample ${run} 的 group 非法：${group}`;
    byRun.set(run, { sample: run as AirwayRun, group, celltype });
  }

  for (const expected of AIRWAY_SAMPLES) {
    const got = byRun.get(expected.run);
    if (!got) return `metadata 缺少锁定样本 ${expected.run}`;
    const expectedGroup = expected.dex === "trt" ? "treated" : "control";
    if (got.group !== expectedGroup) return `sample ${expected.run} 的 group 应为 ${expectedGroup}，实得 ${got.group}`;
    if (got.celltype !== expected.cell) return `sample ${expected.run} 的 celltype 应为 ${expected.cell}，实得 ${got.celltype}`;
  }

  // 配对结构：每个 cell line 恰好 1 control + 1 treated。
  const byCell = new Map<string, Set<string>>();
  for (const row of data) {
    const cell = row[cellIdx];
    if (!byCell.has(cell)) byCell.set(cell, new Set());
    byCell.get(cell)!.add(row[groupIdx]);
  }
  for (const [cell, groups] of byCell) {
    if (groups.size !== 2 || !groups.has("control") || !groups.has("treated")) {
      return `细胞系 ${cell} 配对不完整（需恰好 1 control + 1 treated）`;
    }
  }
  return null;
}

/** 校验 counts：列头为 8 个锁定样本、每行基因 ID + 非负整数。 */
export function validateAirwayCounts(text: string): string | null {
  const rows = csvRows(text);
  if (rows.length !== AIRWAY_LOCK.nGenes + 1) return `counts 应有表头 + ${AIRWAY_LOCK.nGenes} 个基因行，实得 ${Math.max(0, rows.length - 1)}`;
  const header = rows[0];
  const sampleCols = header.slice(1);
  if (sampleCols.length !== AIRWAY_SAMPLES.length) return `counts 应有 ${AIRWAY_SAMPLES.length} 个样本列，实得 ${sampleCols.length}`;
  const expectedRuns: Set<string> = new Set(AIRWAY_SAMPLES.map((s) => s.run));
  const actualRuns = new Set(sampleCols);
  if (actualRuns.size !== sampleCols.length) return "counts 样本列有重复";
  const missing = [...expectedRuns].filter((r) => !actualRuns.has(r));
  if (missing.length) return `counts 缺少样本列 ${missing.join(", ")}`;
  const extra = [...actualRuns].filter((r) => !expectedRuns.has(r));
  if (extra.length) return `counts 存在未锁定的样本列 ${extra.join(", ")}`;
  const genes = new Set<string>();
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.length !== header.length) return `第 ${i} 行列数不一致（${row.length} != ${header.length}）`;
    const gene = row[0];
    if (!gene) return `第 ${i} 行缺少基因 ID`;
    if (!/^ENSG\d+(?:\.\d+)?$/.test(gene)) return `第 ${i} 行基因 ID 非 Ensembl gene：${gene}`;
    if (genes.has(gene)) return `counts 存在重复 gene ID：${gene}`;
    genes.add(gene);
    for (let c = 1; c < row.length; c++) {
      const v = row[c];
      if (!/^\d+$/.test(v)) return `第 ${i} 行样本 ${header[c]} 的 counts 非非负整数：${v}`;
      if (!Number.isSafeInteger(Number(v))) return `第 ${i} 行样本 ${header[c]} 的 counts 超出安全整数范围：${v}`;
    }
  }
  return null;
}

export type AirwayFreezeResult =
  | {
      kind: "frozen";
      countsHash: string;
      metadataHash: string;
      contractId: typeof AIRWAY_RELEASE.contractId;
      releaseId: typeof AIRWAY_RELEASE.releaseId;
      fingerprint: string;
      /** 结构 + 字节已核验（结构合法 + sha256 已算）。 */
      structuralVerified: true;
      /** 来源未核验：字符串入参无法证明真实出处 / 许可 / 采集环境。 */
      sourceVerified: false;
      environmentVerified: false;
      productionReady: false;
    }
  | { kind: "blocked"; reason: string; detail: string };

/**
 * 冻结输入：原始 counts + metadata 都在且结构合法时才产出指纹；任何缺失或
 * 不合法都返回明确的 blocked，绝不造数据。结构合法只给 structuralVerified，
 * 来源 / 环境 / production_ready 恒为 false，不把"结构合格"冒充"来源 verified"。
 *
 * 入参钉定（WB6A）：getter/代理对象在多次属性读取间可能返回不同内容，
 * 校验与哈希必须描述同一份输入——入口各读取一次，钉到局部常量后再校验、
 * 再计算哈希。字符串本身不可变，这里钉定的是字符串快照，不是文件快照
 * （本函数不新增任何文件读取，也不声称文件快照稳定）。
 */
export function freezeAirwayInput(input: { counts?: string; metadata?: string }): AirwayFreezeResult {
  const counts = input.counts;
  const metadata = input.metadata;
  if (counts === undefined || counts.trim() === "") {
    return { kind: "blocked", reason: "missing_counts", detail: "缺原始 counts；不得造数据" };
  }
  if (metadata === undefined || metadata.trim() === "") {
    return { kind: "blocked", reason: "missing_metadata", detail: "缺 metadata；不得造数据" };
  }
  const metadataError = validateAirwayMetadata(metadata);
  if (metadataError) return { kind: "blocked", reason: "invalid_metadata", detail: metadataError };
  const countsError = validateAirwayCounts(counts);
  if (countsError) return { kind: "blocked", reason: "invalid_counts", detail: countsError };

  const countsHash = createHash("sha256").update(counts, "utf8").digest("hex");
  const metadataHash = createHash("sha256").update(metadata, "utf8").digest("hex");
  // v2 deliberately invalidates legacy fingerprints and binds dimensions,
  // source release, design and thresholds into the identity.
  const fingerprint = createHash("sha256").update(
    `${AIRWAY_RELEASE.contractId}\n${AIRWAY_RELEASE.releaseId}\n${AIRWAY_LOCK.nGenes}x${AIRWAY_LOCK.nSamples}\n${AIRWAY_LOCK.formula}\n${AIRWAY_LOCK.referenceLevel}\n${AIRWAY_THRESHOLDS.padjMax}\n${AIRWAY_THRESHOLDS.log2fcMinAbs}\n${countsHash}\n${metadataHash}\n`,
    "utf8",
  ).digest("hex");
  return {
    kind: "frozen",
    countsHash,
    metadataHash,
    contractId: AIRWAY_RELEASE.contractId,
    releaseId: AIRWAY_RELEASE.releaseId,
    fingerprint,
    structuralVerified: true,
    sourceVerified: false,
    environmentVerified: false,
    productionReady: false,
  };
}

/** 合法科学验收标准 —— 刻意不含「必须显著」「PCA 必须组间分离」。 */
export function airwayAcceptanceCriteria(): string[] {
  return [
    "DE 结果表字段齐全：baseMean、log2FoldChange、lfcSE、stat、pvalue、padj",
    "显著性判据 padj < 0.05 且 |log2FoldChange| > 1（fold-change 用 shrunken LFC）",
    "上下调基因数从实际数据统计，不预设期望数目",
    "配对设计 ~ cell + dex 正确建模（cell line 作为配对因子，非 ~ dex）",
    "QC 图件（volcano/MA/PCA/dispersion/heatmap）渲染且标签正确",
  ];
}

/** 汇总锁定契约（供 system prompt / 状态展示）。 */
export function airwayLockSummary(): string {
  return (
    `Airway 输入锁定：${AIRWAY_LOCK.nSamples} 样本 × ${AIRWAY_LOCK.nCellLines} 细胞系（配对），` +
    `${AIRWAY_LOCK.nGenes} 基因 Ensembl，设计 ${AIRWAY_LOCK.formula}，` +
    `阈值 padj<${AIRWAY_THRESHOLDS.padjMax} 且 |log2FC|>${AIRWAY_THRESHOLDS.log2fcMinAbs}`
  );
}
