import type { BiomniDomain, InstallPhase, RuntimeEnvName } from "@/lib/pipelines/catalog";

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

export const ANNOTATION_LAYERS = [
  { id: "sc-annotation-v1", layer: "reference", tools: "CellTypist / SingleR / Azimuth / scPred" },
  { id: "sc-cellagent-v1", layer: "cellagent", tools: "CellAgent" },
  { id: "sc-foundation-v1", layer: "foundation", tools: "scFoundation / scGPT" },
] as const;

/**
 * Fixed spatial Python order (Related Skills).
 * io+preprocessing stay on existing spatial-tx-v1; later nodes are catalog experts.
 */
export const SPATIAL_PIPELINE_ORDER: { sku: string; step: string; fiDir: string }[] = [
  { sku: "spatial-tx-v1", step: "io", fiDir: "bio-spatial-transcriptomics-spatial-data-io" },
  { sku: "spatial-tx-v1", step: "preprocessing", fiDir: "bio-spatial-transcriptomics-spatial-preprocessing" },
  { sku: "spatial-neighbors-v1", step: "neighbors", fiDir: "bio-spatial-transcriptomics-spatial-neighbors" },
  { sku: "spatial-stats-v1", step: "statistics", fiDir: "bio-spatial-transcriptomics-spatial-statistics" },
  { sku: "spatial-domains-v1", step: "domains", fiDir: "bio-spatial-transcriptomics-spatial-domains" },
  { sku: "plot-pro-v1", step: "visualization", fiDir: "bio-spatial-transcriptomics-spatial-visualization" },
  { sku: "spatial-comm-v1", step: "communication", fiDir: "bio-spatial-transcriptomics-spatial-communication" },
];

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
  domain: BiomniDomain;
  fiDir: string;
};

/** 39 inventory aliases → BioGenius SKU + real FI dir (alias ≠ dir). */
export const FI_ALIAS_TO_SKU: AliasMap[] = [
  { alias: "openclaw-bioinformatics-singlecell", sku: "scrna-seq-v1", layer: "single_cell", role: "hub", domain: "genomics", fiDir: "bioinformatics-singlecell" },
  { alias: "openclaw-biomni", sku: "biogenius-v1", layer: "agent", role: "hub", domain: "support_tools", fiDir: "biomni" },
  { alias: "openclaw-bulk-to-single-deconvolution", sku: "bulk-bridge-v1", layer: "bulk", role: "hub", domain: "genomics", fiDir: "bulk-to-single-deconvolution" },
  { alias: "openclaw-bulk-trajblend-interpolation", sku: "bulk-bridge-v1", layer: "bulk", role: "hub", domain: "genomics", fiDir: "bulk-trajblend-interpolation" },
  { alias: "openclaw-compbioagent-explorer", sku: "biogenius-v1", layer: "agent", role: "hub", domain: "genomics", fiDir: "compbioagent-explorer" },
  { alias: "openclaw-data-visualization-biomedical", sku: "plot-pro-v1", layer: "agent", role: "expert", domain: "support_tools", fiDir: "data-visualization-biomedical" },
  { alias: "openclaw-deep-visual-proteomics-agent", sku: "proteomics-v1", layer: "spatial", role: "expert", domain: "biochemistry", fiDir: "deep-visual-proteomics-agent" },
  { alias: "openclaw-fastq-analysis", sku: "bulk-rnaseq-fastq-v1", layer: "ngs", role: "expert", domain: "genomics", fiDir: "fastq-analysis" },
  { alias: "openclaw-image-analysis", sku: "bioimaging-seg-v1", layer: "spatial", role: "expert", domain: "bioimaging", fiDir: "image-analysis" },
  { alias: "openclaw-lobster-bioinformatics", sku: "biogenius-v1", layer: "agent", role: "hub", domain: "support_tools", fiDir: "lobster-bioinformatics" },
  { alias: "openclaw-ngs-analysis", sku: "ngs-analysis-v1", layer: "ngs", role: "hub", domain: "genomics", fiDir: "ngs-analysis" },
  { alias: "openclaw-rna-velocity-agent", sku: "trajectory-v1", layer: "single_cell", role: "expert", domain: "genomics", fiDir: "rna-velocity-agent" },
  { alias: "openclaw-scfoundation-model-agent", sku: "sc-foundation-v1", layer: "single_cell", role: "expert", domain: "genomics", fiDir: "scfoundation-model-agent" },
  { alias: "openclaw-scrna-qc", sku: "scrna-seq-v1", layer: "single_cell", role: "hub", domain: "genomics", fiDir: "single-cell-rna-qc" },
  { alias: "openclaw-single-annotation", sku: "sc-annotation-v1", layer: "single_cell", role: "expert", domain: "genomics", fiDir: "bio-single-cell-cell-annotation" },
  { alias: "openclaw-single-cell-rna-qc", sku: "scrna-seq-v1", layer: "single_cell", role: "hub", domain: "genomics", fiDir: "single-cell-rna-qc" },
  { alias: "openclaw-single-cellphone-db", sku: "cell-comm-v1", layer: "single_cell", role: "expert", domain: "cell_biology", fiDir: "single-cellphone-db" },
  { alias: "openclaw-single-clustering", sku: "scrna-seq-v1", layer: "single_cell", role: "hub", domain: "genomics", fiDir: "single-clustering" },
  { alias: "openclaw-single-downstream-analysis", sku: "scrna-seq-v1", layer: "single_cell", role: "hub", domain: "genomics", fiDir: "single-downstream-analysis" },
  { alias: "openclaw-single-multiomics", sku: "scatac-multiome-v1", layer: "multiomics", role: "hub", domain: "genomics", fiDir: "single-multiomics" },
  { alias: "openclaw-single-preprocessing", sku: "scrna-seq-v1", layer: "single_cell", role: "hub", domain: "genomics", fiDir: "single-preprocessing" },
  { alias: "openclaw-single-to-spatial-mapping", sku: "spatial-deconv-v1", layer: "single_to_spatial", role: "expert", domain: "genomics", fiDir: "single-to-spatial-mapping" },
  { alias: "openclaw-spatial-communication", sku: "spatial-comm-v1", layer: "spatial", role: "expert", domain: "cell_biology", fiDir: "bio-spatial-transcriptomics-spatial-communication" },
  { alias: "openclaw-spatial-data-io", sku: "spatial-tx-v1", layer: "spatial", role: "expert", domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-data-io" },
  { alias: "openclaw-spatial-deconvolution", sku: "spatial-deconv-v1", layer: "spatial", role: "expert", domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-deconvolution" },
  { alias: "openclaw-spatial-domains", sku: "spatial-domains-v1", layer: "spatial", role: "expert", domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-domains" },
  { alias: "openclaw-spatial-multiomics", sku: "spatial-tx-v1", layer: "spatial", role: "expert", domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-multiomics" },
  { alias: "openclaw-spatial-neighbors", sku: "spatial-neighbors-v1", layer: "spatial", role: "expert", domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-neighbors" },
  { alias: "openclaw-spatial-preprocessing", sku: "spatial-tx-v1", layer: "spatial", role: "expert", domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-preprocessing" },
  { alias: "openclaw-spatial-proteomics", sku: "proteomics-v1", layer: "spatial", role: "expert", domain: "biochemistry", fiDir: "bio-spatial-transcriptomics-spatial-proteomics" },
  { alias: "openclaw-spatial-statistics", sku: "spatial-stats-v1", layer: "spatial", role: "expert", domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-statistics" },
  { alias: "openclaw-spatial-visualization", sku: "plot-pro-v1", layer: "spatial", role: "expert", domain: "genomics", fiDir: "bio-spatial-transcriptomics-spatial-visualization" },
  { alias: "openclaw-spatialagent", sku: "spatial-agent-v1", layer: "spatial", role: "hub", domain: "genomics", fiDir: "spatial-agent" },
  { alias: "openclaw-stagent", sku: "st-agent-v1", layer: "spatial", role: "hub", domain: "genomics", fiDir: "spatial-transcriptomics-agent" },
  { alias: "openclaw-tme-immune-profiling-agent", sku: "tme-immune-v1", layer: "tme", role: "hub", domain: "cancer_biology", fiDir: "tme-immune-profiling-agent" },
  { alias: "openclaw-tooluniverse-immune-repertoire-analysis", sku: "tcr-bcr-v1", layer: "tme", role: "expert", domain: "immunology", fiDir: "tooluniverse-immune-repertoire-analysis" },
  { alias: "openclaw-tooluniverse-single-cell", sku: "tooluniverse-bus-v1", layer: "agent", role: "hub", domain: "genomics", fiDir: "tooluniverse-single-cell" },
  { alias: "openclaw-tooluniverse-spatial-transcriptomics", sku: "tooluniverse-bus-v1", layer: "spatial", role: "hub", domain: "genomics", fiDir: "tooluniverse-spatial-transcriptomics" },
  { alias: "openclaw-universal-single-cell-annotator", sku: "sc-foundation-v1", layer: "single_cell", role: "expert", domain: "genomics", fiDir: "universal-single-cell-annotator" },
];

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
};

/** Existing live SKUs that the chain reuses — env names only, no compose duplication. */
export const EXISTING_SKU_RUNTIME: Record<string, SkuRuntimeMeta> = {
  "biogenius-v1": { runtimeEnv: "env-biomni", installPhase: 5, fiSkillDir: "biomni" },
  "scrna-seq-v1": { runtimeEnv: "sc-base", installPhase: 1, fiSkillDir: "single-preprocessing" },
  "sc-annotation-v1": {
    runtimeEnv: ["sc-base", "sc-r"],
    installPhase: 2,
    fiSkillDir: "bio-single-cell-cell-annotation",
    networkDeps: ["celltypist.models.download_models — first run needs network"],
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
  "bioimaging-seg-v1": { runtimeEnv: "sc-base", installPhase: 2 },
  "tcr-bcr-v1": { runtimeEnv: "sc-base", installPhase: 2 },
};

export function ngsRequestsHumanGenetics(params?: Record<string, unknown> | null): boolean {
  const assay = String(params?.assay ?? params?.kind ?? params?.pipeline ?? "").toLowerCase();
  return /wes|wgs|variant|mutect|germline|somatic|外显子|全基因组/.test(assay);
}

export function installPhaseOf(id: string, fallbackPhase?: InstallPhase): InstallPhase {
  if (fallbackPhase) return fallbackPhase;
  return EXISTING_SKU_RUNTIME[id]?.installPhase ?? 5;
}
