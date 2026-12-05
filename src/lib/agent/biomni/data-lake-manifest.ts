import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import {
  BIOMNI_DATA_LAKE_PREVIEW_MAX_BYTES,
  BIOMNI_DATA_LAKE_PREVIEW_MAX_LINES,
  BIOMNI_DATA_LAKE_S3,
  resolveBiomniDataLakePath,
  resolveSafeLakeRegularFile,
} from "./data-lake";
import manifestJson from "../../../../data/biomni-data-lake/manifest.json";

/**
 * T11 — 数据湖版本路径与许可策略。
 *
 * 数据湖 15.05 GB（76 个文件实测合计 15,050,945,988 B，2026-12-05 从 S3 流式实测，
 * 证据见 `data/biomni-data-lake/evidence/lake-hashes-*.jsonl`）的受控参考文件存放在
 * `{BIOMNI_PATH}/biomni_data/data_lake/`，
 * S3 源为 `biomni-release.s3.amazonaws.com/data_lake`。本模块提供三类保证：
 *
 * 1. hash 版本 / 路径映射：每个资源有 id + sourceUrl 路径 + format 分类 + 可选的
 *    sha256/sizeBytes。本机离线、数据湖未挂载时这些字段诚实为 null（不造 hash）；
 *    挂载后用 computeLakeFileHash / verifyLakeManifest 填充并校验。
 * 2. 缓存 / 离线 / 配额：离线（未挂载）只查目录元数据；对话内只展开文本且受配额
 *    上限约束；二进制/结构化文件（parquet/csv/pkl）不在对话内展开，只路由给
 *    天河受控环境的 Biomni 工具用 data_lake_path 读取。
 * 3. 缺数据 / 权限明确 blocked：classifyDataLakeAccess 返回统一的 blocked 状态枚举，
 *    任何「拿不到 / 不可信 / 未验证」都明确报出，绝不假装成功、绝不造数据。
 */

export type DataLakeFormat = "parquet" | "csv" | "tsv" | "txt" | "json" | "obo" | "pkl" | "other";

export type DataLakeBlockedReason =
  /** 未知文件 id。 */
  | "not_in_catalog"
  /** pickle 文件，不可信反序列化风险，对话内不展开。 */
  | "pkl_untrusted"
  /** 数据湖未挂载，只有目录元数据。 */
  | "unmounted"
  /** 挂载目录中缺少该文件。 */
  | "missing_file"
  /** 无锁定 hash，完整性/版本未验证。 */
  | "unverified";

export interface DataLakeResourceManifest {
  id: string;
  description: string;
  format: DataLakeFormat;
  /** true 表示不可信反序列化（pickle），对话内禁止直接展开。 */
  untrusted: boolean;
  sourceUrl: string;
  /** null = 未验证（本机未挂载，不造 hash）。 */
  sha256: string | null;
  /** null = 未验证。 */
  sizeBytes: number | null;
  /** null = 未确认（不编造各数据源的 license）。 */
  license: string | null;
}

export interface DataLakeManifestDoc {
  schemaVersion: number;
  source: string;
  s3Root: string;
  verified: boolean;
  note: string;
  resources: DataLakeResourceManifest[];
}

/** 对话内预览与下载的配额。 */
export const DATA_LAKE_QUOTA = {
  /** 文本预览截断上限（字符）。 */
  previewMaxChars: 20_000,
  /** 文本预览允许的最大文件字节数，超过则视为过大、不展开。 */
  previewMaxBytes: BIOMNI_DATA_LAKE_PREVIEW_MAX_BYTES,
  /** 单次文本预览最多返回的行数。 */
  previewMaxLines: BIOMNI_DATA_LAKE_PREVIEW_MAX_LINES,
  /** 单文件下载/读取配额（字节）。 */
  downloadMaxBytes: 500 * 1024 * 1024,
} as const;

export const DATA_LAKE_MANIFEST: DataLakeManifestDoc = manifestJson as DataLakeManifestDoc;

const MANIFEST_BY_ID = new Map<string, DataLakeResourceManifest>(
  DATA_LAKE_MANIFEST.resources.map((r) => [r.id, r]),
);

const SHA256_RE = /^[0-9a-f]{64}$/;

export function formatOf(fileId: string): DataLakeFormat {
  const ext = fileId.slice(fileId.lastIndexOf(".") + 1).toLowerCase();
  return ext === "parquet" || ext === "csv" || ext === "tsv" || ext === "txt" || ext === "json" || ext === "obo" || ext === "pkl"
    ? ext
    : "other";
}

export function isUntrustedPickle(fileId: string): boolean {
  return formatOf(fileId) === "pkl";
}

export function findManifestEntry(
  fileId: string,
  resources?: readonly DataLakeResourceManifest[],
): DataLakeResourceManifest | undefined {
  const needle = fileId.trim();
  if (!needle) return undefined;
  if (resources) {
    return resources.find((r) => r.id === needle) ?? resources.find((r) => r.id.toLowerCase() === needle.toLowerCase());
  }
  return MANIFEST_BY_ID.get(needle) ?? MANIFEST_BY_ID.get(needle.toLowerCase());
}

/**
 * 校验 manifest 合同：schema 版本、id/sourceUrl 齐全、sourceUrl 前缀一致、
 * sha256/sizeBytes 格式合法（null 允许）。返回违规清单（空 = 合同通过）。
 */
export function validateDataLakeManifest(doc?: unknown): string[] {
  const errors: string[] = [];
  const d = (doc ?? DATA_LAKE_MANIFEST) as DataLakeManifestDoc;
  if (!d || typeof d !== "object") return ["manifest must be an object"];
  if (d.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (typeof d.s3Root !== "string" || !d.s3Root.startsWith("https://")) errors.push("s3Root must be an https URL");
  if (!Array.isArray(d.resources)) { errors.push("resources must be an array"); return errors; }

  const seen = new Set<string>();
  for (const r of d.resources) {
    if (!r || typeof r !== "object" || typeof r.id !== "string" || !r.id) { errors.push("resource must have a non-empty string id"); continue; }
    if (seen.has(r.id)) { errors.push(`duplicate id '${r.id}'`); continue; }
    seen.add(r.id);
    if (typeof r.sourceUrl !== "string" || !r.sourceUrl.startsWith(d.s3Root + "/")) {
      errors.push(`'${r.id}': sourceUrl must start with s3Root`);
    }
    if (r.sha256 != null && !SHA256_RE.test(r.sha256)) errors.push(`'${r.id}': sha256 must be 64 lowercase hex or null`);
    if (r.sizeBytes != null && (!Number.isSafeInteger(r.sizeBytes) || r.sizeBytes < 0)) errors.push(`'${r.id}': sizeBytes must be a non-negative integer or null`);
    if (typeof r.untrusted !== "boolean") errors.push(`'${r.id}': untrusted must be boolean`);
    if (r.format === "pkl" && r.untrusted !== true) errors.push(`'${r.id}': pkl format must be marked untrusted`);
  }
  return errors;
}

export type DataLakeAccess =
  | { kind: "accessible"; entry: DataLakeResourceManifest }
  | { kind: "blocked"; entry: DataLakeResourceManifest | null; reason: DataLakeBlockedReason; detail: string };

function blocked(entry: DataLakeResourceManifest | null, reason: DataLakeBlockedReason, detail: string): DataLakeAccess {
  return { kind: "blocked", entry, reason, detail };
}

/**
 * 对某个资源做访问分类：明确给出可访问 / 被阻断（及原因）。任何「拿不到」都
 * 是明确的 blocked 状态，绝不返回含糊的「可能可用」。
 */
export async function classifyDataLakeAccess(fileId: string, resources?: readonly DataLakeResourceManifest[]): Promise<DataLakeAccess> {
  const entry = findManifestEntry(fileId, resources);
  if (!entry) return blocked(null, "not_in_catalog", `「${fileId}」不在数据湖目录（${(resources ?? DATA_LAKE_MANIFEST.resources).length} 项）中`);

  if (entry.untrusted || entry.format === "pkl") {
    return blocked(
      entry,
      "pkl_untrusted",
      `「${entry.id}」是 pickle 文件，不可信反序列化风险，对话内不直接展开；依赖它的 BioAgent 工具会在天河受控环境用 data_lake_path 读取。`,
    );
  }

  const root = resolveBiomniDataLakePath();
  if (!root || !existsSync(root)) {
    return blocked(entry, "unmounted", `数据湖未挂载（设置 BIOMNI_DATA_LAKE_PATH）。目录元数据可查，文件内容需挂载后可得；可从 ${entry.sourceUrl} 同步。`);
  }

  const safeFile = resolveSafeLakeRegularFile(entry.id);
  if (!safeFile) {
    return blocked(entry, "missing_file", `挂载目录中没有「${entry.id}」，可从 ${entry.sourceUrl} 同步到数据湖根目录。`);
  }

  if (!entry.sha256 || entry.sizeBytes == null) {
    return blocked(entry, "unverified", `「${entry.id}」缺锁定 hash 或 size，完整性/版本未验证。`);
  }

  if (safeFile.sizeBytes !== entry.sizeBytes) return blocked(entry, "unverified", `「${entry.id}」实际大小 ${safeFile.sizeBytes} 与锁定大小 ${entry.sizeBytes} 不一致。`);
  const actualHash = await computeLakeFileHash(entry.id);
  if (!actualHash || actualHash !== entry.sha256) return blocked(entry, "unverified", `「${entry.id}」实际 sha256 与锁定 hash 不一致或文件读取失败。`);
  return { kind: "accessible", entry };
}

/** 挂载后以流方式计算真实 sha256（文件缺失/不安全返回 undefined）。 */
export async function computeLakeFileHash(fileId: string): Promise<string | undefined> {
  const file = resolveSafeLakeRegularFile(fileId);
  if (!file) return undefined;
  try {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file.abs)) hash.update(chunk);
    return hash.digest("hex");
  } catch {
    return undefined;
  }
}

export interface LakeVerification {
  /** 全部资源 hash 匹配且无缺失、无未验证项。 */
  verified: boolean;
  matched: number;
  mismatched: string[];
  missing: string[];
  /** sha256 为 null 的资源（尚未锁定）。 */
  unverified: string[];
}

/**
 * 挂载后校验 manifest 与磁盘：对有 hash 的资源逐文件比对，报告 mismatch/missing/
 * unverified。本机未挂载时所有资源都落在 missing/unverified，诚实反映现状。
 */
export async function verifyLakeManifest(input?: { resources?: DataLakeResourceManifest[] }): Promise<LakeVerification> {
  const resources = input?.resources ?? DATA_LAKE_MANIFEST.resources;
  const mismatched: string[] = [];
  const missing: string[] = [];
  const unverified: string[] = [];
  let matched = 0;

  for (const r of resources) {
    if (!r.sha256) { unverified.push(r.id); continue; }
    if (r.sizeBytes == null) { unverified.push(r.id); continue; }
    const file = resolveSafeLakeRegularFile(r.id);
    if (!file) { missing.push(r.id); continue; }
    if (file.sizeBytes !== r.sizeBytes) { mismatched.push(r.id); continue; }
    const actual = await computeLakeFileHash(r.id);
    if (actual === undefined) { missing.push(r.id); continue; }
    if (actual === r.sha256) matched++;
    else mismatched.push(r.id);
  }

  return { verified: mismatched.length === 0 && missing.length === 0 && unverified.length === 0, matched, mismatched, missing, unverified };
}

/** 资源是否属于可在对话内安全展开的文本类。 */
export function isDialogueExpandable(entry: DataLakeResourceManifest): boolean {
  if (entry.untrusted) return false;
  return entry.format === "txt" || entry.format === "tsv" || entry.format === "csv" || entry.format === "json" || entry.format === "obo";
}

/** 平台数据湖入口摘要（供 system prompt / 状态展示）。 */
export function dataLakeManifestSummary(): string {
  const res = DATA_LAKE_MANIFEST.resources;
  const unverified = res.filter((r) => r.sha256 === null).length;
  const untrusted = res.filter((r) => r.untrusted).length;
  const mounted = Boolean(resolveBiomniDataLakePath());
  return (
    `BioAgent 数据湖目录 ${res.length} 项（来源于 Biomni 上游；${untrusted} 个 pickle 不可信反序列化、${unverified} 个未锁定 hash）` +
    (mounted ? `；已挂载，可用 classifyDataLakeAccess 校验访问` : `；未挂载，仅目录元数据可用`)
  );
}
