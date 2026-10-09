/**
 * Client-safe identity for SKUs that need a GPU plus model weights that are
 * not in this repo. Catalog and formalUse import this file.
 *
 * Filesystem inspection lives in gpu-weights.ts. That module uses Node `fs`
 * and must stay off the client graph (catalog.ts → Workbench).
 *
 * There is no success path for these SKUs: seeing a device and a weight
 * directory still refuses, because LigandMPNN / BindCraft and scGPT /
 * scFoundation inference are not wired.
 */

export const GPU_WEIGHT_SKU_IDS = ["protein-design-v1", "sc-foundation-v1"] as const;

export type GpuWeightSkuId = (typeof GPU_WEIGHT_SKU_IDS)[number];

export const GPU_WEIGHT_ENV: Record<GpuWeightSkuId, string> = {
  "protein-design-v1": "BIOGENIUS_PROTEIN_DESIGN_WEIGHTS",
  "sc-foundation-v1": "BIOGENIUS_SC_FOUNDATION_WEIGHTS",
};

export function isGpuWeightSku(id: string): id is GpuWeightSkuId {
  return id === "protein-design-v1" || id === "sc-foundation-v1";
}

export function gpuWeightSubject(id: GpuWeightSkuId): { name: string; tools: string } {
  if (id === "protein-design-v1") {
    return { name: "蛋白设计", tools: "LigandMPNN / BindCraft" };
  }
  return { name: "单细胞基础模型注释", tools: "scGPT / scFoundation / Geneformer" };
}

/**
 * Submit-time refusal that does not touch the filesystem. Safe for the
 * client catalog. Server jobs still call gpuWeightRefusal(), which stats
 * the weight path and names what is missing.
 */
export function gpuWeightCatalogRefusal(id: string): string | null {
  if (!isGpuWeightSku(id)) return null;
  const { name, tools } = gpuWeightSubject(id);
  return `${name}（${id}）需要 GPU 与 ${tools} 权重，且推理未接入本进程。拒绝执行，不返回占位结果。`;
}
