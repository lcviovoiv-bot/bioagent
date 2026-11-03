/**
 * Public scale numbers for the marketing pages.
 *
 * Every number here is derived from a source of truth inside the repo, never
 * typed into the copy. If the capability matrix grows a row or the locked
 * Biomni projection is regenerated, the page follows on the next build — the
 * site cannot drift into advertising a count it no longer ships.
 *
 * Sources:
 *   - 已上线通路 / 输入上限   docs/sku-capability-matrix.md（stage 1 + runner=real）
 *   - 官方工具描述 / 学科模块  data/biomni-runtime/official-source.json（Apache-2.0 锁定投影）
 *   - 数据湖数据集            src/lib/agent/biomni/data-lake-catalog.json
 *   - 实验方案索引            upstream/biomaster/.opencode/bioskills（185 条，39 条 proprietary）
 */

import officialSource from "../../../data/biomni-runtime/official-source.json";
import dataLakeCatalog from "@/lib/agent/biomni/data-lake-catalog.json";
import { loadStage1RealSkus } from "@/lib/geo/public-skus";
import { BIOMASTER_SHIPPED_COUNT, BIOMASTER_SKILL_COUNT } from "@/lib/pipelines/upstream-map";

export type PublicScale = {
  /** Stage-1 pipelines whose runner is real — the same set /capabilities publishes. */
  skus: number;
  /** Of those, the ones that reject oversized input instead of degrading silently. */
  capped: number;
  /** Tool descriptions locked from the official Biomni source. */
  officialTools: number;
  /** Distinct scientific modules those tools belong to. */
  officialModules: number;
  /** Reference datasets described by the data lake catalog. */
  dataLakeFiles: number;
  /** Experimental-protocol index entries (index only, not runnable skills). */
  bioskills: number;
  /** The subset of those that ship in the public index. */
  bioskillsShipped: number;
};

export function publicScale(): PublicScale {
  const skus = loadStage1RealSkus();
  return {
    skus: skus.length,
    capped: skus.filter((sku) => sku.capped).length,
    officialTools: officialSource.tools.length,
    officialModules: new Set(officialSource.tools.map((tool) => tool.module)).size,
    dataLakeFiles: dataLakeCatalog.length,
    bioskills: BIOMASTER_SKILL_COUNT,
    bioskillsShipped: BIOMASTER_SHIPPED_COUNT,
  };
}
