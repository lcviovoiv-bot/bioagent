#!/usr/bin/env tsx
/**
 * Build JSON cache from upstream/biomaster/.opencode/bioskills (185 SKILL.md).
 * Upstream equivalent: `make -C upstream/biomaster knowledge-seed` (SQLite).
 */
import {
  BIOSKILLS_INDEX_PATH,
  verifyBioskillsRegistryAlignment,
  writeBioskillsIndexJson,
} from "../src/lib/pipelines/bioskills";

const report = verifyBioskillsRegistryAlignment();
if (!report.ok) {
  console.error("Registry/filesystem mismatch:", report);
  process.exit(1);
}

const count = writeBioskillsIndexJson();
console.log(`Wrote ${count} bioskills to ${BIOSKILLS_INDEX_PATH}`);
console.log(`  shipped: ${report.shippedOnDisk}, proprietary (catalog-only): ${report.proprietaryOnDisk}`);
