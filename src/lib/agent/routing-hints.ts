import { normalizeQuery } from "@/lib/agent/text";

/** #19 Single2Spatial mapping vs #22 RCTD/SPOTlight deconv on spatial-deconv-v1. */
export function spatialDeconvMode(query: string): "mapping" | "deconv" {
  const q = normalizeQuery(query);
  if (/single2spatial|single.?to.?spatial|映射到空间|单细胞.*映射|mapping/i.test(q)) return "mapping";
  if (/rctd|spotlight|spot.*反卷积|空间反卷积|deconv/i.test(q)) return "deconv";
  return "deconv";
}

export function spatialDeconvLabel(mode: "mapping" | "deconv"): string {
  return mode === "mapping"
    ? "单细胞→空间映射 (#19 Single2Spatial · spatial-r)"
    : "空间反卷积 (#22 RCTD/SPOTlight · spatial-r)";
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

/** Bulk2Single / bulk deconv → bulk-bridge-v1. */
export function isBulkBridgeDeconvQuery(query: string): boolean {
  const q = normalizeQuery(query);
  return /bulk.?反卷积|bulk2single|bulk.?to.?single|细胞组成估计|trajblend|轨迹插值/i.test(q);
}
