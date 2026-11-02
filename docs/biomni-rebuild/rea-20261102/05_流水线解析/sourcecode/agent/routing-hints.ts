import { normalizeQuery } from "@/lib/agent/text";

/**
 * Deconvolution fork — NEVER merge into one module.
 *
 * | | bulk-to-single (#3) | spatial-deconvolution (#25) |
 * |---|---|---|
 * | Input | Bulk RNA expression | Spatial spot (mixed) |
 * | Tool | Bulk2Single / Beta-VAE | RCTD / SPOTlight |
 * | Output | synthetic cells / proportions | cell fractions + location |
 * | SKU | bulk-bridge-v1 mode=deconv | spatial-deconv-v1 mode=deconv |
 * | Env | sc-base | spatial-r (isolated) |
 * | layerRole | workflow (L2) | atomic (L3) |
 *
 * Also: bulk-trajblend (#4) → bulk-bridge-v1 mode=trajblend (NOT spatial).
 * single-to-spatial-mapping (#22) → spatial-deconv-v1 mode=mapping (NOT bulk).
 */

/** Bulk / Bulk2Single / TrajBlend → bulk-bridge-v1 only. */
export function isBulkBridgeQuery(query: string): boolean {
  const q = normalizeQuery(query);
  if (isSpatialDeconvQuery(q)) return false;
  return /bulk.?反卷积|bulk2single|bulk.?to.?single|细胞组成估计|trajblend|轨迹插值|cibersort|xcell|epic\b|mcp-?counter|quantiseq|timer2/i.test(
    q,
  );
}

export function bulkBridgeMode(query: string): "deconv" | "trajblend" {
  const q = normalizeQuery(query);
  if (/trajblend|轨迹插值/i.test(q)) return "trajblend";
  return "deconv";
}

/** Spatial spot deconv (RCTD/SPOTlight) — never bulk-bridge. */
export function isSpatialDeconvQuery(query: string): boolean {
  const q = normalizeQuery(query);
  if (/bulk2single|bulk.?to.?single|bulk.?反卷积|trajblend|轨迹插值/i.test(q) && !/rctd|spotlight|spot/i.test(q)) {
    return false;
  }
  return /rctd|spotlight|spot.*反卷积|空间反卷积|spot.*细胞比例|visium.*反卷积/i.test(q);
}

/** #22 Single2Spatial mapping on spatial-deconv-v1 (not bulk). */
export function isSpatialMappingQuery(query: string): boolean {
  const q = normalizeQuery(query);
  if (isBulkBridgeQuery(q)) return false;
  return /single2spatial|single.?to.?spatial|映射到空间|单细胞.*映射|mapping/i.test(q);
}

/** #22 mapping vs #25 RCTD/SPOTlight deconv on spatial-deconv-v1. */
export function spatialDeconvMode(query: string): "mapping" | "deconv" {
  if (isSpatialMappingQuery(query)) return "mapping";
  if (isSpatialDeconvQuery(query)) return "deconv";
  return "deconv";
}

export function spatialDeconvLabel(mode: "mapping" | "deconv"): string {
  return mode === "mapping"
    ? "单细胞→空间映射 (#22 Single2Spatial · spatial-r)"
    : "空间反卷积 (#25 RCTD/SPOTlight · spatial-r)";
}

/** Visium / Xenium / ST 端到端 workflow → st-agent-v1 under spatial-agent-v1 umbrella. */
export function isStSpecificQuery(query: string): boolean {
  const q = normalizeQuery(query);
  return /visium|xenium|stereo-?seq|空间转录组工作流|st\s*workflow|stagent|10x\s*空间|分析这个\s*visium/i.test(q);
}

/** Mechanism / hypothesis → spatial-agent-v1 (umbrella), not ST codegen pipeline. */
export function isSpatialHypothesisQuery(query: string): boolean {
  const q = normalizeQuery(query);
  return /机制|假说|hypothesis|为什么.*(细胞|巨噬|肿瘤)|组织解读|空间组学智能/i.test(q);
}

/** CellPhoneDB / sc LR without spatial coords → cell-comm-v1. */
export function isScCellPhoneQuery(query: string): boolean {
  const q = normalizeQuery(query);
  if (/commot|空间.*通讯|spatial.*comm|邻域通讯/i.test(q)) return false;
  return /cellphone|cellphonedb|单细胞.*配体|单细胞.*通讯|cellchat|nichenet/i.test(q);
}

/** COMMOT / spatial LR → spatial-comm-v1. */
export function isSpatialCommQuery(query: string): boolean {
  const q = normalizeQuery(query);
  return /commot|空间.*通讯|spatial.*comm|邻域.*配体|空间.*配体.?受体/i.test(q);
}

/** @deprecated use isBulkBridgeQuery */
export function isBulkBridgeDeconvQuery(query: string): boolean {
  return isBulkBridgeQuery(query);
}

/** Clearly atomic single-skill intents (Moran's I, CellTypist, etc.). */
export function isClearlyAtomicIntent(query: string): boolean {
  const q = normalizeQuery(query);
  return (
    /moran|geary|空间自相关|算一下.*统计|celltypist|singler|azimuth|scpred|cellphone|rctd|spotlight|harmony|scvi 整合/i.test(
      q,
    ) && !/微环境|tme|肺癌|课题|全流程|管线|orchestr/i.test(q)
  );
}
