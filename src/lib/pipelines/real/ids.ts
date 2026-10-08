/**
 * Server-side SKUs whose production path is a real runner in this package.
 * Kept free of catalog imports so maturity / formalUse can share the set.
 */
export const SERVER_REAL_RUNNER_IDS = [
  "enrichment-v1",
  "plot-pro-v1",
  "proteomics-v1",
  "multiomics-grn-v1",
  "enzyme-kinetics-v1",
  "glycoengineering-v1",
  "molbio-clone-v1",
  "scrna-seq-v1",
  "trajectory-v1",
  "cell-comm-v1",
  "flow-cyto-v1",
  "immunology-assay-v1",
] as const;

export type ServerRealRunnerId = (typeof SERVER_REAL_RUNNER_IDS)[number];

const SERVER_REAL = new Set<string>(SERVER_REAL_RUNNER_IDS);

export function isServerRealRunner(id: string): boolean {
  return SERVER_REAL.has(id);
}
