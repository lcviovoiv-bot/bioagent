import { readFileSync } from "node:fs";
import { catalogBillingDrift, billingRowsFromCatalog } from "../src/lib/pipelines/catalog-drift";

const skuPath = new URL("../control/internal/catalog/skus.json", import.meta.url);
const skus = JSON.parse(readFileSync(skuPath, "utf8")) as unknown;
const errors = catalogBillingDrift(skus);

if (errors.length > 0) {
  console.error("Go skus.json billing fields drifted from src/lib/pipelines/catalog.ts:");
  for (const line of errors) console.error(`  ${line}`);
  console.error("Update control/internal/catalog/skus.json so id, price, priceMode, resources, and maturity match PIPELINES.");
  process.exit(1);
}

console.log(`catalog billing fields match (${billingRowsFromCatalog().length} SKUs)`);
