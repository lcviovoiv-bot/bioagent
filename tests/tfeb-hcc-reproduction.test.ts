import test from "node:test";
import assert from "node:assert/strict";
import { buildTfebHccAnalysisScript, buildTfebHccReproductionSpec, TFEB_HCC_REPRODUCTION_ID } from "../src/lib/plan/tfeb-hcc-reproduction";

test("TFEB HCC reproduction declares public input and auditable outputs", () => {
  const spec = buildTfebHccReproductionSpec();
  assert.equal(TFEB_HCC_REPRODUCTION_ID, "tfeb-hcc-gse140228-v1");
  assert.equal(spec.geoAccession, "GSE140228");
  assert.ok(spec.outputs.includes("PROVENANCE.json"));
  assert.ok(spec.outputs.includes("results/tfeb_activity_by_celltype.tsv"));
});

test("TFEB HCC script is deterministic and downloads only declared GEO input", () => {
  const script = buildTfebHccAnalysisScript();
  assert.match(script, /GSE140228_series_matrix/);
  assert.match(script, /sha256/);
  assert.match(script, /SEED = 20260923/);
  assert.doesNotMatch(script, /HPC_GATEWAY_PASSWORD|BIOGENIUS_GATEWAY_TOKEN/);
});
