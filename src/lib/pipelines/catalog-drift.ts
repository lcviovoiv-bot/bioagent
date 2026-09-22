import { PIPELINES, pipelineMaturity, type PipelineDef } from "@/lib/pipelines/catalog";

/**
 * Billing columns copied into control/internal/catalog/skus.json.
 * Add a field here when Go starts billing on a new catalog column.
 * Presentation-only fields (domain, retrieval, honesty copy) stay out.
 */
export const CATALOG_BILLING_FIELDS = [
  "id",
  "name",
  "description",
  "priceFen",
  "priceMode",
  "defaultCpus",
  "defaultMemMb",
  "defaultTimeSec",
  "maturity",
] as const;

export type CatalogBillingField = (typeof CATALOG_BILLING_FIELDS)[number];
export type CatalogBillingRow = Record<CatalogBillingField, string | number>;

export function billingRowsFromCatalog(): CatalogBillingRow[] {
  return PIPELINES.map((pipeline) => billingRow(pipeline));
}

function billingRow(pipeline: PipelineDef): CatalogBillingRow {
  return {
    id: pipeline.id,
    name: pipeline.name,
    description: pipeline.description,
    priceFen: pipeline.priceFen,
    priceMode: pipeline.priceMode,
    defaultCpus: pipeline.defaultCpus,
    defaultMemMb: pipeline.defaultMemMb,
    defaultTimeSec: pipeline.defaultTimeSec,
    maturity: pipelineMaturity(pipeline.id),
  };
}

/**
 * Structural compare of Go skus.json against Next PIPELINES.
 * Order is part of the contract: Go List() follows catalog.ts order.
 * Returns human-readable drift lines. Empty means the snapshots match.
 */
export function catalogBillingDrift(skus: unknown): string[] {
  if (!Array.isArray(skus)) return ["skus.json must be a JSON array"];
  const live = billingRowsFromCatalog();
  const errors: string[] = [];
  if (skus.length !== live.length) {
    errors.push(`count: skus.json=${skus.length} catalog.ts=${live.length}`);
  }
  const n = Math.max(skus.length, live.length);
  for (let i = 0; i < n; i++) {
    const sku = skus[i];
    const row = live[i];
    if (!sku || typeof sku !== "object" || !row) {
      errors.push(`index ${i}: ${label(sku)} vs ${row?.id ?? "missing pipeline"}`);
      continue;
    }
    const got = sku as Record<string, unknown>;
    for (const field of CATALOG_BILLING_FIELDS) {
      if (got[field] !== row[field]) {
        errors.push(
          `${row.id}.${field}: skus.json=${JSON.stringify(got[field])} catalog.ts=${JSON.stringify(row[field])}`,
        );
      }
    }
  }
  return errors;
}

function label(sku: unknown): string {
  if (sku && typeof sku === "object" && "id" in sku && typeof (sku as { id: unknown }).id === "string") {
    return (sku as { id: string }).id;
  }
  return "missing sku";
}
