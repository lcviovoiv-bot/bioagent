import { createHash } from "node:crypto";

/**
 * T36 — 10 类参考库注册与元数据治理（合同层）
 *
 * 第 51 轮逆向只拿到了 `/mnt/fsx/dbs/*` 的「usage 文档路径线索」，不是完整
 * 文件系统清单。因此本层冻结的是：
 *
 *  1. 10 类资源的 partial 登记（resource_id / family / observed_subpaths），
 *     明确标注它们只是「观察到的路径线索」，不是可用性证据；
 *  2. 每类资源进入 `available` 前必须补齐的 9 项元数据门禁；
 *  3. 「缺元数据 → 不可标 available」的 fail-closed 判定：任何一项 required
 *     metadata 为空/null，availability 就只能回退到 unverified / metadata_incomplete，
 *     绝不能越过门禁标成 available / checksum_verified / tool_validated。
 *
 * 与 `src/lib/references/registry.ts` 的关系：registry.ts 负责 manifest 的
 * 运行时校验与只读挂载 preflight；本层是它的「上游治理合同」——在 manifest
 * 被接受之前，先判资源是否已经补齐了登记所需的全套元数据。二者不重叠。
 */

/* ------------------------------------------------------------------ *
 * 冻结的 10 类资源登记
 * ------------------------------------------------------------------ */

export const REFERENCE_FAMILIES = [
  "protein-structure",
  "protein-design",
  "protein-language-model",
  "antibody-design",
  "alignment",
  "genome-annotation",
  "genome-quality",
  "structural-variation",
] as const;
export type ReferenceFamily = (typeof REFERENCE_FAMILIES)[number];

/** 9 项 required metadata（与 07_参考库资源规划.json 逐项一致）。 */
export const REQUIRED_METADATA_KEYS = [
  "source/version",
  "file manifest/sha256",
  "genome assembly/annotation release where applicable",
  "index builder/version/parameters",
  "tool and container compatibility",
  "CPU/GPU/runtime profile",
  "permission/license/retention",
  "storage capacity",
  "validation command and result",
] as const;
export type RequiredMetadataKey = (typeof REQUIRED_METADATA_KEYS)[number];

export interface ReferenceResourceRegistration {
  resourceId: string;
  family: ReferenceFamily;
  observedPlatformRoot: string;
  observedSubpaths: string[];
  /** 9 项 required metadata 的填写状态；null = 缺失。 */
  requiredMetadata: Partial<Record<RequiredMetadataKey, string | null>>;
}

export type ReferenceAvailability =
  | "unverified"
  | "metadata_incomplete"
  | "metadata_complete"
  | "available";

/**
 * 冻结的第 51 轮 partial 登记：只登记「观察到的路径线索」，
 * 所有 9 项 required metadata 均未填写（离线未挂载 /mnt/fsx/dbs）。
 */
export const REFERENCE_REGISTRATIONS: readonly ReferenceResourceRegistration[] = [
  { resourceId: "alphafold2", family: "protein-structure", observedPlatformRoot: "/mnt/fsx/dbs/alphafold2/", observedSubpaths: ["bfd", "mgnify", "pdb70", "pdb_mmcif", "pdb_seqres", "small_bfd", "uniprot", "uniref90", "params"], requiredMetadata: {} },
  { resourceId: "boltz", family: "protein-structure", observedPlatformRoot: "/mnt/fsx/dbs/boltz/", observedSubpaths: ["cache"], requiredMetadata: {} },
  { resourceId: "boltzgen", family: "protein-design", observedPlatformRoot: "/mnt/fsx/dbs/boltzgen/", observedSubpaths: ["cache"], requiredMetadata: {} },
  { resourceId: "esmc", family: "protein-language-model", observedPlatformRoot: "/mnt/fsx/dbs/esmc/", observedSubpaths: ["ESMC-6B"], requiredMetadata: {} },
  { resourceId: "rfantibody", family: "antibody-design", observedPlatformRoot: "/mnt/fsx/dbs/rfantibody/", observedSubpaths: ["ProteinMPNN_v48_noise_0.2.pt", "RF2_ab.pt", "RFdiffusion_Ab.pt", "examples"], requiredMetadata: {} },
  { resourceId: "star", family: "alignment", observedPlatformRoot: "/mnt/fsx/dbs/star/", observedSubpaths: ["GRCh38_v2.7.11b"], requiredMetadata: {} },
  { resourceId: "annotations", family: "genome-annotation", observedPlatformRoot: "/mnt/fsx/dbs/annotations/", observedSubpaths: ["grch38.gtf"], requiredMetadata: {} },
  { resourceId: "checkm2", family: "genome-quality", observedPlatformRoot: "/mnt/fsx/dbs/checkm2/", observedSubpaths: ["CheckM2_database/uniref100.KO.1.dmnd"], requiredMetadata: {} },
  { resourceId: "sniffles", family: "structural-variation", observedPlatformRoot: "/mnt/fsx/dbs/sniffles/", observedSubpaths: ["human_GRCh38_no_alt_analysis_set.trf.bed"], requiredMetadata: {} },
  { resourceId: "bakta", family: "genome-annotation", observedPlatformRoot: "/mnt/fsx/dbs/bakta/", observedSubpaths: ["db-light"], requiredMetadata: {} },
] as const;

export function referenceRegistration(id: string): ReferenceResourceRegistration | undefined {
  return REFERENCE_REGISTRATIONS.find((r) => r.resourceId === id);
}

export function referenceRegistrationIds(): string[] {
  return REFERENCE_REGISTRATIONS.map((r) => r.resourceId);
}

/* ------------------------------------------------------------------ *
 * 元数据门禁
 * ------------------------------------------------------------------ */

export interface MetadataGap {
  key: RequiredMetadataKey;
  reason: "missing" | "empty";
}

export function metadataGaps(reg: ReferenceResourceRegistration): MetadataGap[] {
  const gaps: MetadataGap[] = [];
  for (const key of REQUIRED_METADATA_KEYS) {
    const value = reg.requiredMetadata[key];
    if (value === undefined || value === null) gaps.push({ key, reason: "missing" });
    else if (typeof value !== "string" || value.trim().length === 0) gaps.push({ key, reason: "empty" });
  }
  return gaps;
}

export function metadataCompleteness(reg: ReferenceResourceRegistration): { complete: boolean; gaps: MetadataGap[] } {
  const gaps = metadataGaps(reg);
  return { complete: gaps.length === 0, gaps };
}

/**
 * 判一个登记的 availability。fail-closed 核心：缺任意一项 required metadata，
 * 最高只能到 `metadata_incomplete`，绝不返回 `available`。
 */
export function classifyReferenceAvailability(reg: ReferenceResourceRegistration): ReferenceAvailability {
  const { complete } = metadataCompleteness(reg);
  if (complete) return "metadata_complete";
  return "metadata_incomplete";
}

/** 无任何登记信息（连 observed 线索都没有）的资源才是纯 unverified。 */
export function isUnverified(reg: ReferenceResourceRegistration): boolean {
  return reg.observedSubpaths.length === 0 && reg.requiredMetadata && Object.keys(reg.requiredMetadata).length === 0;
}

/* ------------------------------------------------------------------ *
 * 治理摘要
 * ------------------------------------------------------------------ */

export function referenceGovernanceDigest(): string {
  const snapshot = REFERENCE_REGISTRATIONS.map((r) => ({
    resourceId: r.resourceId,
    family: r.family,
    observedSubpaths: r.observedSubpaths,
    requiredMetadata: REQUIRED_METADATA_KEYS.map((k) => [k, r.requiredMetadata[k] ?? null] as const),
  }));
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

export interface GovernanceSummary {
  total: number;
  metadataComplete: number;
  metadataIncomplete: number;
  unverified: number;
  byFamily: Record<string, number>;
  digest: string;
}

export function referenceGovernanceSummary(): GovernanceSummary {
  let metadataComplete = 0;
  let metadataIncomplete = 0;
  let unverified = 0;
  const byFamily: Record<string, number> = {};
  for (const reg of REFERENCE_REGISTRATIONS) {
    const availability = classifyReferenceAvailability(reg);
    if (availability === "metadata_complete") metadataComplete += 1;
    else if (availability === "metadata_incomplete") metadataIncomplete += 1;
    if (isUnverified(reg)) unverified += 1;
    byFamily[reg.family] = (byFamily[reg.family] ?? 0) + 1;
  }
  return {
    total: REFERENCE_REGISTRATIONS.length,
    metadataComplete,
    metadataIncomplete,
    unverified,
    byFamily,
    digest: referenceGovernanceDigest(),
  };
}

/**
 * 判一个资源能否被标为 `available`（供 registry.ts 上游调用前检查）。
 * 只有 metadata 完整 + 有 observed 线索才可能 available；本层离线场景恒返回 false。
 */
export function canMarkAvailable(reg: ReferenceResourceRegistration): { ok: boolean; reason: string } {
  const { complete, gaps } = metadataCompleteness(reg);
  if (!complete) {
    const names = gaps.map((g) => g.key).join("、");
    return { ok: false, reason: `缺少元数据：${names}` };
  }
  if (reg.observedSubpaths.length === 0) return { ok: false, reason: "无观察到的路径线索" };
  return { ok: true, reason: "元数据完整且可定位" };
}
