/**
 * Real Phase 1 runners.
 *
 * Light SKUs keep an in-process copy for tests and the local adapter, with
 * input-size guards. Production does not run that copy, except the four
 * public-API SKUs (literature, database, structure, pharmacology): Tianhe
 * nodes have no internet, so those stay on the web host. Every other analysis
 * SKU is submitted through Tianhe when NODE_ENV=production or
 * BIOGENIUS_FORCE_TIANHE=1 (see src/lib/hpc/prod-offhost.ts and
 * docs/tianhe-sku-matrix.md). Heavy SKUs are submitted to Tianhe yhbatch; the
 * in-process copies exist so tests and local adapters can recompute the same
 * contract on small inputs.
 *
 * Kept free of catalog imports so maturity / formalUse can share the sets.
 */

/** Genuinely small statistics, sequence scans, and plots. */
export const LIGHT_INPROCESS_IDS = [
  "enrichment-v1",
  "enzyme-kinetics-v1",
  "glycoengineering-v1",
  "molbio-clone-v1",
  "immunology-assay-v1",
  "physiology-v1",
  "tf-motif-v1",
  "crispr-edit-v1",
  "literature-search-v1",
  "st-agent-v1",
  // Batch I: annotation orchestration, live route table, and public PDB/FDA reads.
  // Docking, local ADMET models, and the CellAgent language-model path stay off this list.
  "sc-cellagent-v1",
  "tooluniverse-bus-v1",
  "structure-query-v1",
  "pharmacology-admet-v1",
  "tcr-bcr-v1",
  "metagenome-v1",
  "tumor-mut-pack-v1",
  "bacterial-genome-v1",
  "cell-free-tx-v1",
  // Batch E: local routing, offline immune scores, and whitelisted public APIs.
  "ngs-analysis-v1",
  "tme-immune-v1",
  "database-query-v1",
  // Batch G: local orchestrator. It only calls spatial experts that already have a runner.
  "spatial-agent-v1",
  // Batch H: table-level only. Missing LD scores or a protocol crawl fails.
  "heritability-v1",
  "protocols-lookup-v1",
  // Batch J: tiny in-process checks. Simulation, hardware, and GPU weights stay refused.
  "fba-metabolic-v1",
  "synbio-circuit-v1",
  "bioengineering-v1",
  "pathology-image-v1",
  // Batch J follow-up: parses protocol.py and checks its syntax in-process. It
  // never executes the script and never reaches a liquid-handling instrument,
  // so it stays in the "tiny in-process check" group rather than the stubs.
  "lab-liquid-handler-v1",
  // Batch K: 64×64 threshold prototype only. nnU-Net and registration stay refused.
  "bioimaging-seg-v1",
] as const;

/**
 * Matrices whose cost grows with genes × cells, genes², a signature solve,
 * or an NGS interval / count / beta table. Production refuses to run these
 * inside the Next.js process.
 */
export const HEAVY_TIANHE_IDS = [
  "scrna-seq-v1",
  "proteomics-v1",
  "multiomics-grn-v1",
  "cell-comm-v1",
  "flow-cyto-v1",
  "trajectory-v1",
  "bulk-bridge-v1",
  // Publication figures render in the Tianhe R/Python engine (pipelines/tianhe/plots).
  // The in-process runner stays for small demos and tests only.
  "plot-pro-v1",
  // Batch B: table-level NGS. Alignment, MACS2, Bismark, and variant calling stay off this list.
  "chipseq-v1",
  "atac-bulk-v1",
  "mirna-seq-v1",
  "methylation-v1",
  "sc-annotation-v1",
  "sc-batch-v1",
  "spatial-tx-v1",
  "spatial-neighbors-v1",
  "spatial-stats-v1",
  "spatial-domains-v1",
  "spatial-comm-v1",
  "perturb-seq-v1",
  // Batch E: signature projection and interval tables. RCTD, ABC, and ASCAT stay off this list.
  "spatial-deconv-v1",
  "cancer-cnv-v1",
  "enhancer-gene-v1",
  // Batch F: histone-signal argmax. ChromHMM stays off this list.
  "chromatin-state-v1",
  // Batch G: exported tables only. inferCNV/R, Juicer, and Cell Ranger ARC stay off this list.
  "infercnv-v1",
  "hic-v1",
  "scatac-multiome-v1",
  // Batch H: BAM/PAF/SV summary and summary-statistics QC. Not assembly or a GWAS caller.
  "longread-v1",
  "gwas-v1",
  // Tianhe run_task.sh aligns FASTQ/BAM (BWA-MEM, samtools, GATK) and still summarizes a called VCF.
  // The in-process runner only summarizes a called VCF and fail-closes reads.
  "wgs-v1",
  "wes-v1",
] as const;

export const SERVER_REAL_RUNNER_IDS = [...LIGHT_INPROCESS_IDS, ...HEAVY_TIANHE_IDS] as const;

export type ServerRealRunnerId = (typeof SERVER_REAL_RUNNER_IDS)[number];

const LIGHT = new Set<string>(LIGHT_INPROCESS_IDS);
const HEAVY = new Set<string>(HEAVY_TIANHE_IDS);
const SERVER_REAL = new Set<string>(SERVER_REAL_RUNNER_IDS);

export function isLightInProcessRunner(id: string): boolean {
  return LIGHT.has(id);
}

export function isHeavyTianheRunner(id: string): boolean {
  return HEAVY.has(id);
}

export function isServerRealRunner(id: string): boolean {
  return SERVER_REAL.has(id);
}

/** Spatial experts spatial-agent-v1 may call. st-agent and spatial-deconv are not in this set. */
export const LIVE_SPATIAL_EXPERT_IDS = [
  "spatial-tx-v1",
  "spatial-neighbors-v1",
  "spatial-stats-v1",
  "spatial-domains-v1",
  "spatial-comm-v1",
] as const;

const LIVE_SPATIAL = new Set<string>(LIVE_SPATIAL_EXPERT_IDS);

export function isLiveSpatialExpert(id: string): boolean {
  return LIVE_SPATIAL.has(id);
}
