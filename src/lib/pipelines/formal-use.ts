/**
 * Formal runtime readiness — orthogonal to coverage `implemented` (wired) and
 * `pipelineMaturity` (product shape). Surfaces honest ready vs needs_env vs stub.
 *
 * Do not import from catalog.ts (circular). Maturity rules are mirrored here and
 * locked by tests against catalog.pipelineMaturity.
 */

import {
  OPENCLAW_39_COVERAGE,
  coverageForAlias,
  EXISTING_SKU_RUNTIME,
  type CoverageRow,
  type CoverageStatus,
} from "@/lib/pipelines/analysis-chain";
import {
  externalDepsOfAlias,
  externalDepsOfSku,
  type NetworkProfile,
} from "@/lib/pipelines/external-deps";
import { isGpuWeightSku } from "@/lib/pipelines/real/gpu-weight-ids";
import { isServerRealRunner } from "@/lib/pipelines/real/ids";

export type FormalUse = "ready" | "needs_env" | "stub" | "deferred" | "blocked";

/** Must stay aligned with HYBRID_CHAIN_IDS in catalog.ts (+ scrna/spatial hubs). */
const HYBRID_SKU_IDS = new Set([
  "ngs-analysis-v1",
  "bulk-bridge-v1",
  "spatial-neighbors-v1",
  "spatial-stats-v1",
  "spatial-domains-v1",
  "spatial-comm-v1",
  "spatial-deconv-v1",
  "sc-annotation-v1",
  "sc-cellagent-v1",
  "sc-foundation-v1",
  "st-agent-v1",
  "spatial-agent-v1",
  "tooluniverse-bus-v1",
  "tme-immune-v1",
  "biogenius-v1",
  "plot-pro-v1",
  "scrna-seq-v1",
  "spatial-tx-v1",
]);

/** Network profiles that block confirm / real compute without operator setup. */
const BLOCKING_NETWORK: ReadonlySet<NetworkProfile> = new Set([
  "api_key",
  "model_download",
  "external_db",
]);

function envsOf(env: CoverageRow["env"]): string[] {
  return Array.isArray(env) ? env.map(String) : [String(env)];
}

function isLocalOnlyEnv(env: CoverageRow["env"] | string | string[] | undefined): boolean {
  if (!env) return false;
  const list = Array.isArray(env) ? env.map(String) : [String(env)];
  return list.length > 0 && list.every((e) => e === "local");
}

function hasBlockingNetwork(deps: NetworkProfile[]): boolean {
  return deps.some((d) => BLOCKING_NETWORK.has(d));
}

function maturityOfSku(id: string): "demo" | "stub" | "local-fastq" | "hybrid" | "server" {
  if (id === "plot-agent-v1" || id === "bulk-rnaseq-v1") return "demo";
  if (id === "bulk-rnaseq-fastq-v1") return "local-fastq";
  if (isServerRealRunner(id)) return "server";
  if (HYBRID_SKU_IDS.has(id)) return "hybrid";
  return "stub";
}

export function formalUseLabel(status: FormalUse): string {
  switch (status) {
    case "ready":
      return "可运行";
    case "needs_env":
      return "需环境";
    case "stub":
      return "占位";
    case "deferred":
      return "延后";
    case "blocked":
      return "不可提交";
    default:
      return status;
  }
}

/**
 * OpenClaw alias formal use.
 * `implemented` = wired (keep coverage counts); this field = runnable honesty.
 */
export function formalUseOfAlias(alias: string): FormalUse {
  const row = coverageForAlias(alias);
  if (row.status === "deferred") return "deferred";
  if (row.status === "stub") return "stub";
  if (isLocalOnlyEnv(row.env) && !hasBlockingNetwork(externalDepsOfAlias(alias))) {
    return "ready";
  }
  return "needs_env";
}

/**
 * Catalog SKU formal use from maturity + externalDeps + runtimeEnv.
 */
export function formalUseOfSku(id: string): FormalUse {
  // Interactive sessions need a queue, hourly billing, and a live partition
  // with 96 idle cores. Submit reaches the runner and fails closed otherwise.
  if (id === "sandbox-96") return "needs_env";
  // GPU + unvendored weights. Maturity may still say stub/hybrid; that is not "ready".
  if (isGpuWeightSku(id)) return "needs_env";
  const maturity = maturityOfSku(id);
  // Former catalog "stubs" now run data-driven local analyze (confirm→run→download).
  // Maturity label may still say stub for product shape; formalUse is ready.
  // Phase 1 server runners (in-process / Tianhe-orchestrated) are also ready.
  // wgs-v1 / wes-v1 stay ready: Tianhe runs BWA/GATK when the binaries and
  // reference exist, and fails closed otherwise. That is not needs_env.
  if (maturity === "stub" || maturity === "demo" || maturity === "local-fastq" || maturity === "server") return "ready";

  if (hasBlockingNetwork(externalDepsOfSku(id))) return "needs_env";
  const runtime = EXISTING_SKU_RUNTIME[id]?.runtimeEnv;
  if (runtime && !isLocalOnlyEnv(runtime)) return "needs_env";
  return "ready";
}

export function formalNeedsOfAlias(alias: string): string[] {
  const row = coverageForAlias(alias);
  const needs: string[] = [];
  for (const env of envsOf(row.env)) {
    if (env !== "local") needs.push(`conda_env:${env}`);
  }
  for (const d of externalDepsOfAlias(alias)) {
    if (d !== "none") needs.push(d);
  }
  return [...new Set(needs)];
}

export function formalNeedsOfSku(id: string): string[] {
  // Submittable, but the runner fails closed unless the public API answers.
  if (id === "literature-search-v1" || id === "structure-query-v1" || id === "pharmacology-admet-v1") return ["public_api"];
  if (id === "bioimaging-seg-v1") return ["model_download"];
  // needs_feature is live capacity (gateway + ≥96 idle cores), not a missing code path.
  if (id === "sandbox-96") return ["interactive_queue", "hourly_billing", "needs_feature"];
  if (!isGpuWeightSku(id) && (maturityOfSku(id) === "server" || maturityOfSku(id) === "demo")) return [];
  const needs: string[] = [];
  if (isGpuWeightSku(id)) needs.push("gpu", "model_download");
  const runtime = EXISTING_SKU_RUNTIME[id]?.runtimeEnv;
  if (runtime) {
    for (const env of Array.isArray(runtime) ? runtime : [runtime]) {
      if (env !== "local") needs.push(`conda_env:${env}`);
    }
  }
  for (const d of externalDepsOfSku(id)) {
    if (d !== "none") needs.push(d);
  }
  return [...new Set(needs)];
}

export type CoverageFormalRow = CoverageRow & {
  /** Wired status (implemented ≠ compute-ready). */
  coverage: CoverageStatus;
  formalUse: FormalUse;
  needs: string[];
};

/** Enrich OpenClaw coverage with formalUse for API / UI. */
export function openclawCoverageWithFormalUse(): CoverageFormalRow[] {
  return OPENCLAW_39_COVERAGE.map((row) => ({
    ...row,
    coverage: row.status,
    formalUse: formalUseOfAlias(row.alias),
    needs: formalNeedsOfAlias(row.alias),
  }));
}

export function openclawFormalCounts(): Record<FormalUse, number> {
  const counts: Record<FormalUse, number> = {
    ready: 0,
    needs_env: 0,
    stub: 0,
    deferred: 0,
    blocked: 0,
  };
  for (const row of OPENCLAW_39_COVERAGE) {
    counts[formalUseOfAlias(row.alias)] += 1;
  }
  return counts;
}
