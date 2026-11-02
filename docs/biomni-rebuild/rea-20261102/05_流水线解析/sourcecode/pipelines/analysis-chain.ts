import type { BioAgentDomain, InstallPhase, RuntimeEnvName } from "@/lib/pipelines/catalog";
import type { NetworkProfile } from "@/lib/pipelines/external-deps";
import { externalDepsOfAlias } from "@/lib/pipelines/external-deps";

/** Eight-layer analysis chain. Hubs first; experts are ordered nodes, not 39 parallel entries. */
export const CHAIN_LAYERS = [
  "agent",
  "ngs",
  "bulk",
  "single_cell",
  "multiomics",
  "single_to_spatial",
  "spatial",
  "tme",
] as const;

export type ChainLayer = (typeof CHAIN_LAYERS)[number];
export type ChainRole = "hub" | "expert";

/**
 * Capability tier orthogonal to CHAIN_LAYERS (domain/install axis).
 * L1 orchestrator · L2 workflow · L3 atomic · L4 specialist (domain/ML).
 * Do not replace CHAIN_LAYERS — use both axes.
 */
export const LAYER_ROLES = ["orchestrator", "workflow", "atomic", "specialist"] as const;
export type LayerRole = (typeof LAYER_ROLES)[number];

/**
 * GPU resource tier — orthogonal to layerRole and CHAIN_LAYERS.
 * Plan UI may show a GPU hint; does not change routing primary selection.
 */
export const GPU_TIERS = ["cpu_ok", "gpu_helpful", "gpu_required"] as const;
export type GpuTier = (typeof GPU_TIERS)[number];

export const CHAIN_HUBS: Record<ChainLayer, string> = {
  agent: "biogenius-v1",
  ngs: "ngs-analysis-v1",
  bulk: "bulk-bridge-v1",
  single_cell: "scrna-seq-v1",
  multiomics: "scatac-multiome-v1",
  single_to_spatial: "spatial-deconv-v1",
  spatial: "spatial-agent-v1",
  tme: "tme-immune-v1",
};

/** Sibling-owned compose project. Do not duplicate docker files in this PR. */
export const SIBLING_DEPLOY_ROOT = "deploy/sc-spatial-tme";
export const RUNTIME_ENV_SERVICES = ["sc-base", "sc-r", "spatial-r", "ngs-cli", "biomni"] as const;

/**
 * Three non-duplicate annotation install units (do not merge).
 * Reference = atomic (CellTypist/SingleR/Azimuth/scPred + consensus);
 * CellAgent = orchestrator (LLM multi-agent, not in OpenClaw 39);
 * Foundation = specialist (FM / multi-ref).
 */
export const ANNOTATION_LAYERS = [
  {
    id: "sc-annotation-v1",
    layer: "reference",
    tools: "CellTypist / SingleR / Azimuth / scPred",
    layerRole: "atomic" as LayerRole,
    fiDir: "bio-single-cell-cell-annotation",
  },
  {
    id: "sc-cellagent-v1",
    layer: "cellagent",
    tools: "CellAgent",
    layerRole: "orchestrator" as LayerRole,
    fiDir: "cellagent-annotation",
  },
  {
    id: "sc-foundation-v1",
    layer: "foundation",
    tools: "scFoundation / scGPT",
    layerRole: "specialist" as LayerRole,
    fiDir: "universal-single-cell-annotator",
  },
] as const;

/**
 * Single-cell main-chain dependency order (DAG narrative).
 * Annotation is reference mapping + confidence + multi-method consensus — not marker lookup.
 */
export const SCRNA_MAIN_CHAIN_ORDER = [
  "fastq-or-10x",
  "single-preprocessing",
  "single-cell-rna-qc",
  "single-clustering",
  "single-annotation",
  "single-downstream-analysis",
  "rna-velocity",
  "single-multiomics",
  "biological-interpretation",
] as const;

/**
 * Fixed spatial Python order (Related Skills) — **compute-correct** graph prerequisite.
 *
 * BioGenius (kept): io → prep → neighbors → statistics → domains → viz → comm
 *   Rationale: Moran/Geary/nhood enrichment (Squidpy) and many domain methods need a
 *   spatial neighbor graph first. Changing this breaks stats/domain prerequisites.
 *
 * User narrative DAG (product decision, not adopted as runtime order):
 *   io → prep → domains (+ deconv parallel) → neighbors → stats/comm → viz → multiomics → spatialagent
 *   Deconv (`spatial-deconv-v1` mode=deconv) is a **parallel branch**, never blocks neighbors.
 *   Visualization may sit last on the main Python path before multiomics in chain templates.
 *
 * layerRole: spatial experts = atomic; spatial-multiomics = workflow (stub); spatialagent = orchestrator.
 */
export const SPATIAL_PIPELINE_ORDER: { sku: string; step: string; fiDir: string; layerRole: LayerRole }[] = [
  { sku: "spatial-tx-v1", step: "io", fiDir: "bio-spatial-transcriptomics-spatial-data-io", layerRole: "atomic" },
  { sku: "spatial-tx-v1", step: "preprocessing", fiDir: "bio-spatial-transcriptomics-spatial-preprocessing", layerRole: "atomic" },
  { sku: "spatial-neighbors-v1", step: "neighbors", fiDir: "bio-spatial-transcriptomics-spatial-neighbors", layerRole: "atomic" },
  { sku: "spatial-stats-v1", step: "statistics", fiDir: "bio-spatial-transcriptomics-spatial-statistics", layerRole: "atomic" },
  { sku: "spatial-domains-v1", step: "domains", fiDir: "bio-spatial-transcriptomics-spatial-domains", layerRole: "atomic" },
  { sku: "plot-pro-v1", step: "visualization", fiDir: "bio-spatial-transcriptomics-spatial-visualization", layerRole: "atomic" },
  { sku: "spatial-comm-v1", step: "communication", fiDir: "bio-spatial-transcriptomics-spatial-communication", layerRole: "atomic" },
  // Optional P2 tail (stub, workflow): spatial-multiomics — not in compute-critical path
];

/** User-facing Spatial DAG narrative (≠ runtime SPATIAL_PIPELINE_ORDER). Document only. */
export const SPATIAL_USER_DAG_NARRATIVE = [
  "spatial-data-io",
  "spatial-preprocessing",
  "spatial-domains | spatial-deconvolution (parallel)",
  "spatial-neighbors",
  "spatial-statistics | spatial-communication",
  "spatial-visualization",
  "spatial-multiomics",
  "spatialagent",
] as const;

export const SPATIAL_EXPERT_IDS = SPATIAL_PIPELINE_ORDER.map((s) => s.sku).filter(
  (id, i, arr) => arr.indexOf(id) === i,
);

export const NGS_EXPERT_IDS = [
  "bulk-rnaseq-fastq-v1",
  "bulk-rnaseq-v1",
  "scrna-seq-v1",
] as const;

export const SINGLE_CELL_EXPERT_IDS = [
  "scrna-seq-v1",
  "sc-annotation-v1",
  "sc-cellagent-v1",
  "sc-foundation-v1",
  "sc-batch-v1",
  "trajectory-v1",
  "cell-comm-v1",
] as const;

export const TME_EXPERT_IDS = [
  "bulk-bridge-v1",
  "scrna-seq-v1",
  "spatial-agent-v1",
  "tcr-bcr-v1",
] as const;

export const ARCHITECTURE_ROLES: { role: string; sku: string; layer: ChainLayer }[] = [
  { role: "biomni", sku: "biogenius-v1", layer: "agent" },
  { role: "compbioagent", sku: "biogenius-v1", layer: "agent" },
  { role: "ngs", sku: "ngs-analysis-v1", layer: "ngs" },
  { role: "fastq", sku: "bulk-rnaseq-fastq-v1", layer: "ngs" },
  { role: "bioinformatics-singlecell", sku: "scrna-seq-v1", layer: "single_cell" },
  { role: "single-cell-rna-qc", sku: "scrna-seq-v1", layer: "single_cell" },
  { role: "single-annotation", sku: "sc-annotation-v1", layer: "single_cell" },
  { role: "single-multiomics", sku: "scatac-multiome-v1", layer: "multiomics" },
  { role: "spatialagent", sku: "spatial-agent-v1", layer: "spatial" },
  { role: "stagent", sku: "st-agent-v1", layer: "spatial" },
  { role: "tme-immune", sku: "tme-immune-v1", layer: "tme" },
  { role: "tooluniverse", sku: "tooluniverse-bus-v1", layer: "agent" },
];

export type AliasMap = {
  alias: string;
  sku: string;
  layer: ChainLayer;
  role: ChainRole;
  /** Orthogonal capability tier — routing / UI; not CHAIN_LAYERS. */
  layerRole: LayerRole;
  /** Orthogonal GPU resource hint — not a routing primary gate. */
  gpuTier: GpuTier;
  /** External/network deps — orthogonal to runtimeEnv. */
  externalDeps: NetworkProfile[];
  domain: BioAgentDomain;
  fiDir: string;
};

/** 39 inventory aliases → BioGenius SKU + real FI dir (alias ≠ dir). */
export const FI_ALIAS_TO_SKU: AliasMap[] = [
  { alias: "openclaw-bioinformatics-singlecell", sku: "scrna-seq-v1", layer: "single_cell", role: "hub", layerRole: "workflow", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-bioinformatics-singlecell"), domain: "genomics", fiDir: "bioinformatics-singlecell" },
  { alias: "openclaw-biomni", sku: "biogenius-v1", layer: "agent", role: "hub", layerRole: "orchestrator", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-biomni"), domain: "support_tools", fiDir: "biomni" },
  { alias: "openclaw-bulk-to-single-deconvolution", sku: "bulk-bridge-v1", layer: "bulk", role: "hub", layerRole: "workflow", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-bulk-to-single-deconvolution"), domain: "genomics", fiDir: "bulk-to-single-deconvolution" },
  { alias: "openclaw-bulk-trajblend-interpolation", sku: "bulk-bridge-v1", layer: "bulk", role: "hub", layerRole: "workflow", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-bulk-trajblend-interpolation"), domain: "genomics", fiDir: "bulk-trajblend-interpolation" },
  { alias: "openclaw-compbioagent-explorer", sku: "biogenius-v1", layer: "agent", role: "hub", layerRole: "orchestrator", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-compbioagent-explorer"), domain: "genomics", fiDir: "compbioagent-explorer" },
  { alias: "openclaw-data-visualization-biomedical", sku: "plot-pro-v1", layer: "agent", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-data-visualization-biomedical"), domain: "support_tools", fiDir: "data-visualization-biomedical" },
  { alias: "openclaw-deep-visual-proteomics-agent", sku: "proteomics-v1", layer: "spatial", role: "expert", layerRole: "specialist", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-deep-visual-proteomics-agent"), domain: "biochemistry", fiDir: "deep-visual-proteomics-agent" },
  { alias: "openclaw-fastq-analysis", sku: "bulk-rnaseq-fastq-v1", layer: "ngs", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-fastq-analysis"), domain: "genomics", fiDir: "fastq-analysis" },
  { alias: "openclaw-image-analysis", sku: "bioimaging-seg-v1", layer: "spatial", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-image-analysis"), domain: "bioimaging", fiDir: "image-analysis" },
  { alias: "openclaw-lobster-bioinformatics", sku: "biogenius-v1", layer: "agent", role: "hub", layerRole: "orchestrator", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-lobster-bioinformatics"), domain: "support_tools", fiDir: "lobster-bioinformatics" },
  { alias: "openclaw-ngs-analysis", sku: "ngs-analysis-v1", layer: "ngs", role: "hub", layerRole: "workflow", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-ngs-analysis"), domain: "genomics", fiDir: "ngs-analysis" },
  { alias: "openclaw-rna-velocity-agent", sku: "trajectory-v1", layer: "single_cell", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-rna-velocity-agent"), domain: "genomics", fiDir: "rna-velocity-agent" },
  { alias: "openclaw-scfoundation-model-agent", sku: "sc-foundation-v1", layer: "single_cell", role: "expert", layerRole: "specialist", gpuTier: "gpu_required", externalDeps: externalDepsOfAlias("openclaw-scfoundation-model-agent"), domain: "genomics", fiDir: "scfoundation-model-agent" },
  { alias: "openclaw-scrna-qc", sku: "scrna-seq-v1", layer: "single_cell", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-scrna-qc"), domain: "genomics", fiDir: "single-cell-rna-qc" },
  { alias: "openclaw-single-annotation", sku: "sc-annotation-v1", layer: "single_cell", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-single-annotation"), domain: "genomics", fiDir: "bio-single-cell-cell-annotation" },
  { alias: "openclaw-single-cell-rna-qc", sku: "scrna-seq-v1", layer: "single_cell", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-single-cell-rna-qc"), domain: "genomics", fiDir: "single-cell-rna-qc" },
  { alias: "openclaw-single-cellphone-db", sku: "cell-comm-v1", layer: "single_cell", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-single-cellphone-db"), domain: "cell_biology", fiDir: "single-cellphone-db" },
  { alias: "openclaw-single-clustering", sku: "scrna-seq-v1", layer: "single_cell", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-single-clustering"), domain: "genomics", fiDir: "single-clustering" },
  { alias: "openclaw-single-downstream-analysis", sku: "scrna-seq-v1", layer: "single_cell", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-single-downstream-analysis"), domain: "genomics", fiDir: "single-downstream-analysis" },
  { alias: "openclaw-single-multiomics", sku: "scatac-multiome-v1", layer: "multiomics", role: "hub", layerRole: "workflow", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-single-multiomics"), domain: "genomics", fiDir: "single-multiomics" },
  { alias: "openclaw-single-preprocessing", sku: "scrna-seq-v1", layer: "single_cell", role: "expert", layerRole: "workflow", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-single-preprocessing"), domain: "genomics", fiDir: "single-preprocessing" },
  { alias: "openclaw-single-to-spatial-mapping", sku: "spatial-deconv-v1", layer: "single_to_spatial", role: "expert", layerRole: "workflow", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-single-to-spatial-mapping"), domain: "genomics", fiDir: "single-to-spatial-mapping" },
  { alias: "openclaw-spatial-communication", sku: "spatial-comm-v1", layer: "spatial", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-spatial-communication"), domain: "cell_biology", fiDir: "bio-spatial-transcriptomics-spatial-communication" },
  { alias: "openclaw-spatial-data-io", sku: "spatial-tx-v1", layer: "spatial", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-spatial-data-io"), domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-data-io" },
  { alias: "openclaw-spatial-deconvolution", sku: "spatial-deconv-v1", layer: "spatial", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-spatial-deconvolution"), domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-deconvolution" },
  { alias: "openclaw-spatial-domains", sku: "spatial-domains-v1", layer: "spatial", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-spatial-domains"), domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-domains" },
  { alias: "openclaw-spatial-multiomics", sku: "spatial-tx-v1", layer: "spatial", role: "expert", layerRole: "workflow", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-spatial-multiomics"), domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-multiomics" },
  { alias: "openclaw-spatial-neighbors", sku: "spatial-neighbors-v1", layer: "spatial", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-spatial-neighbors"), domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-neighbors" },
  { alias: "openclaw-spatial-preprocessing", sku: "spatial-tx-v1", layer: "spatial", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-spatial-preprocessing"), domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-preprocessing" },
  { alias: "openclaw-spatial-proteomics", sku: "proteomics-v1", layer: "spatial", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-spatial-proteomics"), domain: "biochemistry", fiDir: "bio-spatial-transcriptomics-spatial-proteomics" },
  { alias: "openclaw-spatial-statistics", sku: "spatial-stats-v1", layer: "spatial", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-spatial-statistics"), domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-statistics" },
  { alias: "openclaw-spatial-visualization", sku: "plot-pro-v1", layer: "spatial", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-spatial-visualization"), domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-visualization" },
  { alias: "openclaw-spatialagent", sku: "spatial-agent-v1", layer: "spatial", role: "hub", layerRole: "orchestrator", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-spatialagent"), domain: "genomics", fiDir: "spatial-agent" },
  { alias: "openclaw-stagent", sku: "st-agent-v1", layer: "spatial", role: "hub", layerRole: "orchestrator", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-stagent"), domain: "genomics", fiDir: "spatial-transcriptomics-agent" },
  { alias: "openclaw-tme-immune-profiling-agent", sku: "tme-immune-v1", layer: "tme", role: "hub", layerRole: "orchestrator", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-tme-immune-profiling-agent"), domain: "cancer_biology", fiDir: "tme-immune-profiling-agent" },
  { alias: "openclaw-tooluniverse-immune-repertoire-analysis", sku: "tcr-bcr-v1", layer: "tme", role: "expert", layerRole: "atomic", gpuTier: "cpu_ok", externalDeps: externalDepsOfAlias("openclaw-tooluniverse-immune-repertoire-analysis"), domain: "immunology", fiDir: "tooluniverse-immune-repertoire-analysis" },
  { alias: "openclaw-tooluniverse-single-cell", sku: "tooluniverse-bus-v1", layer: "agent", role: "hub", layerRole: "orchestrator", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-tooluniverse-single-cell"), domain: "genomics", fiDir: "tooluniverse-single-cell" },
  { alias: "openclaw-tooluniverse-spatial-transcriptomics", sku: "tooluniverse-bus-v1", layer: "spatial", role: "hub", layerRole: "orchestrator", gpuTier: "gpu_helpful", externalDeps: externalDepsOfAlias("openclaw-tooluniverse-spatial-transcriptomics"), domain: "genomics", fiDir: "tooluniverse-spatial-transcriptomics" },
  { alias: "openclaw-universal-single-cell-annotator", sku: "sc-foundation-v1", layer: "single_cell", role: "expert", layerRole: "specialist", gpuTier: "gpu_required", externalDeps: externalDepsOfAlias("openclaw-universal-single-cell-annotator"), domain: "genomics", fiDir: "universal-single-cell-annotator" },
];

/**
 * Catalog SKU → primary layerRole for retrieve / plan primary selection.
 * When aliases disagree (e.g. proteomics DVP specialist vs spatial-proteomics atomic),
 * this map picks the product-facing entry role for that SKU.
 */
export const SKU_LAYER_ROLE: Record<string, LayerRole> = {
  "biogenius-v1": "orchestrator",
  "spatial-agent-v1": "orchestrator",
  "st-agent-v1": "orchestrator",
  "tme-immune-v1": "orchestrator",
  "tooluniverse-bus-v1": "orchestrator",
  "sc-cellagent-v1": "orchestrator",
  "scrna-seq-v1": "workflow",
  "ngs-analysis-v1": "workflow",
  "bulk-bridge-v1": "workflow",
  "scatac-multiome-v1": "workflow",
  "spatial-deconv-v1": "workflow",
  "sc-annotation-v1": "atomic",
  "trajectory-v1": "atomic",
  "cell-comm-v1": "atomic",
  "spatial-tx-v1": "atomic",
  "spatial-neighbors-v1": "atomic",
  "spatial-stats-v1": "atomic",
  "spatial-domains-v1": "atomic",
  "spatial-comm-v1": "atomic",
  "plot-pro-v1": "atomic",
  "bulk-rnaseq-fastq-v1": "atomic",
  "bioimaging-seg-v1": "atomic",
  "tcr-bcr-v1": "atomic",
  "sc-foundation-v1": "specialist",
  "proteomics-v1": "specialist",
};

export function layerRoleOfAlias(alias: string): LayerRole {
  const row = FI_ALIAS_TO_SKU.find((a) => a.alias === alias);
  if (!row) throw new Error(`unknown alias ${alias}`);
  return row.layerRole;
}

export function layerRoleOfSku(sku: string): LayerRole | undefined {
  return SKU_LAYER_ROLE[sku];
}

export function isOrchestratorSku(sku: string): boolean {
  return layerRoleOfSku(sku) === "orchestrator";
}

export function isAtomicSku(sku: string): boolean {
  return layerRoleOfSku(sku) === "atomic";
}

/** True when SKU may be chain / single-hub primary (never promote atomic to orchestrator). */
export function canBePrimarySku(sku: string): boolean {
  const role = layerRoleOfSku(sku);
  return role === "orchestrator" || role === "workflow";
}


export const SKU_GPU_TIER: Record<string, GpuTier> = {
  "biogenius-v1": "gpu_helpful",
  "spatial-agent-v1": "gpu_helpful",
  "st-agent-v1": "gpu_helpful",
  "tme-immune-v1": "gpu_helpful",
  "tooluniverse-bus-v1": "gpu_helpful",
  "sc-cellagent-v1": "gpu_helpful",
  "scrna-seq-v1": "cpu_ok",
  "ngs-analysis-v1": "cpu_ok",
  "bulk-bridge-v1": "gpu_helpful",
  "scatac-multiome-v1": "gpu_helpful",
  "spatial-deconv-v1": "gpu_helpful",
  "sc-annotation-v1": "cpu_ok",
  "trajectory-v1": "cpu_ok",
  "cell-comm-v1": "cpu_ok",
  "spatial-tx-v1": "cpu_ok",
  "spatial-neighbors-v1": "cpu_ok",
  "spatial-stats-v1": "cpu_ok",
  "spatial-domains-v1": "cpu_ok",
  "spatial-comm-v1": "cpu_ok",
  "plot-pro-v1": "cpu_ok",
  "bulk-rnaseq-fastq-v1": "cpu_ok",
  "bioimaging-seg-v1": "cpu_ok",
  "tcr-bcr-v1": "cpu_ok",
  "sc-foundation-v1": "gpu_required",
  "protein-design-v1": "gpu_required",
  "proteomics-v1": "gpu_helpful"
};

export function gpuTierOfAlias(alias: string): GpuTier {
  const row = FI_ALIAS_TO_SKU.find((a) => a.alias === alias);
  if (!row) throw new Error(`unknown alias ${alias}`);
  return row.gpuTier;
}

export function gpuTierOfSku(sku: string): GpuTier | undefined {
  return SKU_GPU_TIER[sku];
}

export function gpuTierLabel(tier: GpuTier): string {
  if (tier === "gpu_required") return "需要 GPU";
  if (tier === "gpu_helpful") return "GPU 有助于加速（非必须）";
  return "CPU 通常足够";
}

export function gpuTierCounts(): Record<GpuTier, number> {
  const counts: Record<GpuTier, number> = { cpu_ok: 0, gpu_helpful: 0, gpu_required: 0 };
  for (const a of FI_ALIAS_TO_SKU) counts[a.gpuTier]++;
  return counts;
}

export function layerRoleCounts(): Record<LayerRole, number> {
  const counts: Record<LayerRole, number> = {
    orchestrator: 0,
    workflow: 0,
    atomic: 0,
    specialist: 0,
  };
  for (const a of FI_ALIAS_TO_SKU) counts[a.layerRole]++;
  return counts;
}

export const NEW_CHAIN_SKU_IDS = [
  "ngs-analysis-v1",
  "bulk-bridge-v1",
  "spatial-neighbors-v1",
  "spatial-stats-v1",
  "spatial-domains-v1",
  "spatial-comm-v1",
  "spatial-deconv-v1",
  "sc-cellagent-v1",
  "sc-foundation-v1",
  "st-agent-v1",
  "spatial-agent-v1",
  "tooluniverse-bus-v1",
  "tme-immune-v1",
] as const;

export type SkuRuntimeMeta = {
  runtimeEnv: RuntimeEnvName | RuntimeEnvName[];
  installPhase: InstallPhase;
  fiSkillDir?: string;
  networkDeps?: string[];
  /** SKILL.md may declare PyTorch/R broadly — verify actual import path. */
  declaredDeps?: string[];
  /** Honest runtime after import / weights / device check. */
  requiredRuntimeNotes?: string;
};

/** Existing live SKUs that the chain reuses — env names only, no compose duplication. */
export const EXISTING_SKU_RUNTIME: Record<string, SkuRuntimeMeta> = {
  "biogenius-v1": { runtimeEnv: "env-biomni", installPhase: 5, fiSkillDir: "biomni" },
  "scrna-seq-v1": { runtimeEnv: "sc-base", installPhase: 1, fiSkillDir: "single-preprocessing" },
  "sc-annotation-v1": {
    runtimeEnv: ["sc-base", "sc-r"],
    installPhase: 2,
    fiSkillDir: "bio-single-cell-cell-annotation",
    networkDeps: ["celltypist is not installed; requesting it fails closed and does not download models"],
    declaredDeps: ["CellTypist (Python)", "SingleR/Azimuth/scPred (R)"],
    requiredRuntimeNotes:
      "Tianhe marker scores only. CellTypist is not invoked and is not downloaded. SingleR/Azimuth/scPred stay refused. Do not merge with CellAgent or foundation SKUs.",
  },
  "sc-batch-v1": { runtimeEnv: "sc-base", installPhase: 1 },
  "trajectory-v1": { runtimeEnv: "sc-base", installPhase: 2, fiSkillDir: "rna-velocity-agent" },
  "cell-comm-v1": { runtimeEnv: "sc-base", installPhase: 2 },
  "scatac-multiome-v1": { runtimeEnv: "sc-base", installPhase: 2, fiSkillDir: "single-multiomics" },
  "spatial-tx-v1": { runtimeEnv: "sc-base", installPhase: 1, fiSkillDir: "bio-spatial-transcriptomics-spatial-data-io" },
  "plot-pro-v1": { runtimeEnv: "local", installPhase: 1 },
  "plot-agent-v1": { runtimeEnv: "local", installPhase: 1 },
  "bulk-rnaseq-v1": { runtimeEnv: "local", installPhase: 1 },
  "bulk-rnaseq-fastq-v1": { runtimeEnv: "ngs-cli", installPhase: 1, fiSkillDir: "fastq-analysis" },
  "proteomics-v1": { runtimeEnv: "sc-base", installPhase: 2 },
  "bioimaging-seg-v1": {
    runtimeEnv: "local",
    installPhase: 1,
    declaredDeps: ["nnU-Net GPU weights"],
    requiredRuntimeNotes:
      "In-process threshold prototype up to 64×64 when method=threshold. nnU-Net, registration, and GPU weight loading are refused.",
  },
  "tcr-bcr-v1": { runtimeEnv: "sc-base", installPhase: 2 },
  "sc-foundation-v1": {
    runtimeEnv: "sc-base",
    installPhase: 4,
    fiSkillDir: "scfoundation-model-agent",
    declaredDeps: ["PyTorch", "scGPT/scFoundation weights"],
    requiredRuntimeNotes:
      "gpu_required. Weights are not vendored. Missing GPU, weights, or an inference program refuses the job. scGPT embed_data or BIOGENIUS_SC_FOUNDATION writes embeddings or cell types. Foundation-lite labels are not written.",
  },
};

export function ngsRequestsHumanGenetics(params?: Record<string, unknown> | null): boolean {
  const assay = String(params?.assay ?? params?.kind ?? params?.pipeline ?? "").toLowerCase();
  return /wes|wgs|variant|mutect|germline|somatic|外显子|全基因组/.test(assay);
}

export function installPhaseOf(id: string, fallbackPhase?: InstallPhase): InstallPhase {
  if (fallbackPhase) return fallbackPhase;
  return EXISTING_SKU_RUNTIME[id]?.installPhase ?? 5;
}

/** Product-facing coverage for the 39 proprietary inventory aliases (not product SKU names). */
export type CoverageStatus = "implemented" | "stub" | "deferred";

export type CoverageRow = {
  alias: string;
  sku: string;
  status: CoverageStatus;
  /** Public FI skill dir and/or BioAgent Apache tool ids — never proprietary openclaw bodies. */
  publicBasis: string;
  env: RuntimeEnvName | RuntimeEnvName[];
  /** Required when status === "deferred". */
  deferredReason?: string;
};

/** Attach orthogonal layerRole from FI_ALIAS_TO_SKU (source of truth). */
export function coverageRowWithLayerRole(row: CoverageRow): CoverageRow & { layerRole: LayerRole; gpuTier: GpuTier } {
  return { ...row, layerRole: layerRoleOfAlias(row.alias), gpuTier: gpuTierOfAlias(row.alias) };
}

/**
 * Honest maturity of each of the 39 capability slots after independent reimplementation.
 * - implemented: capability-specific local/hybrid wiring (orchestration or real adapter)
 * - stub: labeled placeholder; boundary documented
 * - deferred: catalog alias exists but full runtime intentionally not shipped
 */
export const OPENCLAW_39_COVERAGE: CoverageRow[] = [
  {
    alias: "openclaw-bioinformatics-singlecell",
    sku: "scrna-seq-v1",
    status: "implemented",
    publicBasis: "FI bioinformatics-singlecell; BioAgent annotate_celltype_scRNA / scvi+harmony embeddings",
    env: "sc-base",
  },
  {
    alias: "openclaw-biomni",
    sku: "biogenius-v1",
    status: "implemented",
    publicBasis: "FI biomni; BioAgent Apache agent framework (env-biomni)",
    env: "env-biomni",
  },
  {
    alias: "openclaw-bulk-to-single-deconvolution",
    sku: "bulk-bridge-v1",
    status: "implemented",
    publicBasis: "FI bulk-to-single-deconvolution; mode=deconv hybrid bridge",
    env: "sc-base",
  },
  {
    alias: "openclaw-bulk-trajblend-interpolation",
    sku: "bulk-bridge-v1",
    status: "implemented",
    publicBasis: "FI bulk-trajblend-interpolation; mode=trajblend hybrid bridge",
    env: "sc-base",
  },
  {
    alias: "openclaw-compbioagent-explorer",
    sku: "biogenius-v1",
    status: "stub",
    publicBasis: "FI compbioagent-explorer capability boundary; routes to biogenius Plan/Execute hub",
    env: "env-biomni",
  },
  {
    alias: "openclaw-data-visualization-biomedical",
    sku: "plot-pro-v1",
    status: "implemented",
    publicBasis: "FI data-visualization-biomedical; local Plot Agent volcano/PCA/bar",
    env: "local",
  },
  {
    alias: "openclaw-deep-visual-proteomics-agent",
    sku: "proteomics-v1",
    status: "deferred",
    publicBasis: "FI deep-visual-proteomics-agent boundary; BioAgent biochemistry proteomics tools",
    env: "sc-base",
    deferredReason: "Laser microdissection + MS DVP hardware chain not in deploy stack; catalog maps to proteomics-v1 stub only",
  },
  {
    alias: "openclaw-fastq-analysis",
    sku: "bulk-rnaseq-fastq-v1",
    status: "implemented",
    publicBasis: "FI fastq-analysis; Tianhe yhbatch fastp/HISAT2/featureCounts",
    env: "ngs-cli",
  },
  {
    alias: "openclaw-image-analysis",
    sku: "bioimaging-seg-v1",
    status: "stub",
    publicBasis: "FI image-analysis / BioAgent bioimaging segmentation tools",
    env: "sc-base",
  },
  {
    alias: "openclaw-lobster-bioinformatics",
    sku: "biogenius-v1",
    status: "deferred",
    publicBasis: "FI lobster-bioinformatics boundary; agent hub alias only",
    env: "env-biomni",
    deferredReason: "lobster-ai runtime is not bundled; maps to biogenius-v1 hub without shipping Lobster",
  },
  {
    alias: "openclaw-ngs-analysis",
    sku: "ngs-analysis-v1",
    status: "implemented",
    publicBasis: "FI ngs-analysis; ngs-cli orchestration + FASTQ delegate; human WGS/WES hard-blocked",
    env: "ngs-cli",
  },
  {
    alias: "openclaw-rna-velocity-agent",
    sku: "trajectory-v1",
    status: "stub",
    publicBasis: "FI rna-velocity-agent; sc-base trajectory/velocity expert",
    env: "sc-base",
  },
  {
    alias: "openclaw-scfoundation-model-agent",
    sku: "sc-foundation-v1",
    status: "stub",
    publicBasis: "FI scfoundation-model-agent; Phase 4 foundation layer (scGPT/scFoundation)",
    env: "sc-base",
  },
  {
    alias: "openclaw-scrna-qc",
    sku: "scrna-seq-v1",
    status: "implemented",
    publicBasis: "FI single-cell-rna-qc; sc-base MAD QC path on scrna hub",
    env: "sc-base",
  },
  {
    alias: "openclaw-single-annotation",
    sku: "sc-annotation-v1",
    status: "implemented",
    publicBasis: "FI bio-single-cell-cell-annotation; CellTypist/SingleR/Azimuth/scPred; BioAgent annotate_celltype_scRNA",
    env: ["sc-base", "sc-r"],
  },
  {
    alias: "openclaw-single-cell-rna-qc",
    sku: "scrna-seq-v1",
    status: "implemented",
    publicBasis: "FI single-cell-rna-qc; scverse/Scanpy MAD QC on scrna hub",
    env: "sc-base",
  },
  {
    alias: "openclaw-single-cellphone-db",
    sku: "cell-comm-v1",
    status: "stub",
    publicBasis: "FI single-cellphone-db / CellPhoneDB-style LR; sc-base cell-comm expert",
    env: "sc-base",
  },
  {
    alias: "openclaw-single-clustering",
    sku: "scrna-seq-v1",
    status: "implemented",
    publicBasis: "FI single-clustering; scrna hub clustering path",
    env: "sc-base",
  },
  {
    alias: "openclaw-single-downstream-analysis",
    sku: "scrna-seq-v1",
    status: "stub",
    publicBasis: "FI single-downstream-analysis; scrna hub Phase 2 downstream",
    env: "sc-base",
  },
  {
    alias: "openclaw-single-multiomics",
    sku: "scatac-multiome-v1",
    status: "stub",
    publicBasis: "FI single-multiomics; scatac-multiome hub",
    env: "sc-base",
  },
  {
    alias: "openclaw-single-preprocessing",
    sku: "scrna-seq-v1",
    status: "implemented",
    publicBasis: "FI single-preprocessing; scrna hub normalize/HVG/PCA",
    env: "sc-base",
  },
  {
    alias: "openclaw-single-to-spatial-mapping",
    sku: "spatial-deconv-v1",
    status: "implemented",
    publicBasis: "FI single-to-spatial-mapping; spatial-r RCTD/SPOTlight expert",
    env: "spatial-r",
  },
  {
    alias: "openclaw-spatial-communication",
    sku: "spatial-comm-v1",
    status: "implemented",
    publicBasis: "FI bio-spatial-transcriptomics-spatial-communication; sc-base COMMOT-style expert",
    env: "sc-base",
  },
  {
    alias: "openclaw-spatial-data-io",
    sku: "spatial-tx-v1",
    status: "implemented",
    publicBasis: "FI bio-spatial-transcriptomics-spatial-data-io; spatial-tx step=io",
    env: "sc-base",
  },
  {
    alias: "openclaw-spatial-deconvolution",
    sku: "spatial-deconv-v1",
    status: "implemented",
    publicBasis: "FI bio-spatial-transcriptomics-spatial-deconvolution; spatial-r RCTD/SPOTlight",
    env: "spatial-r",
  },
  {
    alias: "openclaw-spatial-domains",
    sku: "spatial-domains-v1",
    status: "implemented",
    publicBasis: "FI bio-spatial-transcriptomics-spatial-domains; sc-base domains expert",
    env: "sc-base",
  },
  {
    alias: "openclaw-spatial-multiomics",
    sku: "spatial-tx-v1",
    status: "stub",
    publicBasis: "FI bio-spatial-transcriptomics-spatial-multiomics; high-res spatial on spatial-tx hub",
    env: "sc-base",
  },
  {
    alias: "openclaw-spatial-neighbors",
    sku: "spatial-neighbors-v1",
    status: "implemented",
    publicBasis: "FI bio-spatial-transcriptomics-spatial-neighbors; sc-base kNN/Delaunay expert",
    env: "sc-base",
  },
  {
    alias: "openclaw-spatial-preprocessing",
    sku: "spatial-tx-v1",
    status: "implemented",
    publicBasis: "FI bio-spatial-transcriptomics-spatial-preprocessing; spatial-tx step=preprocess",
    env: "sc-base",
  },
  {
    alias: "openclaw-spatial-proteomics",
    sku: "proteomics-v1",
    status: "stub",
    publicBasis: "FI bio-spatial-transcriptomics-spatial-proteomics; proteomics spatial expert",
    env: "sc-base",
  },
  {
    alias: "openclaw-spatial-statistics",
    sku: "spatial-stats-v1",
    status: "implemented",
    publicBasis: "FI bio-spatial-transcriptomics-spatial-statistics; Moran/Geary expert",
    env: "sc-base",
  },
  {
    alias: "openclaw-spatial-visualization",
    sku: "plot-pro-v1",
    status: "implemented",
    publicBasis: "FI bio-spatial-transcriptomics-spatial-visualization; plot-pro viz step",
    env: "local",
  },
  {
    alias: "openclaw-spatialagent",
    sku: "spatial-agent-v1",
    status: "implemented",
    publicBasis: "FI spatial-agent; env-biomni hub orchestrating ordered spatial experts",
    env: "env-biomni",
  },
  {
    alias: "openclaw-stagent",
    sku: "st-agent-v1",
    status: "implemented",
    publicBasis: "FI spatial-transcriptomics-agent; env-biomni ST workflow hub",
    env: "env-biomni",
  },
  {
    alias: "openclaw-tme-immune-profiling-agent",
    sku: "tme-immune-v1",
    status: "implemented",
    publicBasis: "FI tme-immune-profiling-agent; Phase 6 env-biomni TME hub",
    env: "env-biomni",
  },
  {
    alias: "openclaw-tooluniverse-immune-repertoire-analysis",
    sku: "tcr-bcr-v1",
    status: "stub",
    publicBasis: "FI tooluniverse-immune-repertoire-analysis; atomic TCR/BCR node (layerRole=atomic, NOT ToolUniverse bus)",
    env: "sc-base",
  },
  {
    alias: "openclaw-tooluniverse-single-cell",
    sku: "tooluniverse-bus-v1",
    status: "implemented",
    publicBasis: "FI tooluniverse-single-cell; ToolUniverse bus ≠ Scanpy",
    env: "env-biomni",
  },
  {
    alias: "openclaw-tooluniverse-spatial-transcriptomics",
    sku: "tooluniverse-bus-v1",
    status: "implemented",
    publicBasis: "FI tooluniverse-spatial-transcriptomics; ToolUniverse bus",
    env: "env-biomni",
  },
  {
    alias: "openclaw-universal-single-cell-annotator",
    sku: "sc-foundation-v1",
    status: "stub",
    publicBasis: "FI universal-single-cell-annotator; foundation annotation layer",
    env: "sc-base",
  },
];

export function coverageCounts() {
  const implemented = OPENCLAW_39_COVERAGE.filter((r) => r.status === "implemented").length;
  const stub = OPENCLAW_39_COVERAGE.filter((r) => r.status === "stub").length;
  const deferred = OPENCLAW_39_COVERAGE.filter((r) => r.status === "deferred").length;
  return { total: OPENCLAW_39_COVERAGE.length, implemented, stub, deferred, nonStub: implemented };
}

export function coverageForAlias(alias: string): CoverageRow {
  const row = OPENCLAW_39_COVERAGE.find((r) => r.alias === alias);
  if (!row) throw new Error(`unknown coverage alias ${alias}`);
  return row;
}
