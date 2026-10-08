/**
 * SKUs whose production path is an in-process real runner (see
 * src/lib/pipelines/runners/phase1.ts). Kept separate from catalog.ts so
 * formal-use and the file stager can share the list without a cycle.
 *
 * plot-agent-v1, bulk-rnaseq-v1, bulk-rnaseq-fastq-v1, and biogenius-v1 are
 * intentionally absent: they already have their own runners.
 */
export const SERVER_REAL_PIPELINE_IDS = [
  "enrichment-v1",
  "plot-pro-v1",
  "scrna-seq-v1",
  "proteomics-v1",
  "multiomics-grn-v1",
  "enzyme-kinetics-v1",
  "cell-comm-v1",
  "flow-cyto-v1",
  "immunology-assay-v1",
  "physiology-v1",
  "glycoengineering-v1",
  "trajectory-v1",
  "bulk-bridge-v1",
  "tf-motif-v1",
  "molbio-clone-v1",
  "crispr-edit-v1",
] as const;

export type ServerRealPipelineId = (typeof SERVER_REAL_PIPELINE_IDS)[number];

const SERVER_REAL = new Set<string>(SERVER_REAL_PIPELINE_IDS);

export function isServerRealPipeline(id: string): boolean {
  return SERVER_REAL.has(id);
}
