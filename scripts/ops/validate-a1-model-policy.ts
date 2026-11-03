/**
 * Dry-run validator for PlatformConfig model-routing/a1-platform-model-policy.
 * Does not write any database. Usage:
 *   node --import tsx scripts/ops/validate-a1-model-policy.ts path/to/policy.json
 */
import { readFileSync } from "node:fs";
import { parseA1ModelPolicy } from "../../src/lib/agent/runtime/a1-model-policy";

const path = process.argv[2];
if (!path) {
  console.error("usage: node --import tsx scripts/ops/validate-a1-model-policy.ts <policy.json>");
  process.exit(2);
}
const raw = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
const policy = parseA1ModelPolicy(raw);
console.log(JSON.stringify({ ok: true, model: policy.model, rateVersion: policy.rateVersion, validUntil: policy.validUntil }, null, 2));
