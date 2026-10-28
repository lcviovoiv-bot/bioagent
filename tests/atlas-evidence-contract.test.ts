import { test } from "node:test";
import assert from "node:assert/strict";
import { validateAtlasStructure, type AtlasEvidenceContract } from "../src/lib/atlas/evidence-contract";

// Synthetic identifiers, citations and values are deliberately not scientific data.
function fixture(): AtlasEvidenceContract {
  return {
    dataset: { sourceId: "synthetic-source", version: "test-1", digest: "a".repeat(64), rightsHolder: "fixture", use: "test", scope: "test", licenseRef: "fixture-license" },
    citations: [{ id: "citation-1", sourceId: "synthetic-source", version: "test-1", locator: "fixture-location" }],
    evidence: [{ id: "evidence-1", assertion: "synthetic assertion", citationIds: ["citation-1"], gaps: ["synthetic gap"] }],
    method: { kind: "project_defined", name: "fixture method", version: "1", definitionRef: "fixture-definition", inputDigest: "b".repeat(64), denominator: "defined in fixture", missingPolicy: "defined in fixture", dimensions: [{ id: "dimension-1", weight: 1, evidenceIds: ["evidence-1"] }] },
  };
}
test("complete synthetic metadata yields structural result only", () => {
  const value = fixture();
  assert.deepEqual(validateAtlasStructure(value), { status: "structurally_valid" });
  value.method.kind = "externally_verified";
  // A client label is not a verification or authorization decision.
  assert.deepEqual(validateAtlasStructure(value), { status: "structurally_valid" });
});
test("missing source, version, license and digests fail structural validation", () => {
  for (const mutate of [
    (v: AtlasEvidenceContract) => { v.dataset.licenseRef = ""; },
    (v: AtlasEvidenceContract) => { v.dataset.version = ""; },
    (v: AtlasEvidenceContract) => { v.dataset.digest = "unknown"; },
    (v: AtlasEvidenceContract) => { v.method.inputDigest = ""; },
    (v: AtlasEvidenceContract) => { v.method.denominator = ""; },
    (v: AtlasEvidenceContract) => { v.method.missingPolicy = ""; },
  ]) { const v = fixture(); mutate(v); assert.equal(validateAtlasStructure(v).status, "invalid_structure"); }
});
test("unresolved or duplicated citations and evidence cannot pass", () => {
  const unresolvedCitation = fixture(); unresolvedCitation.evidence[0].citationIds = ["absent"];
  const unresolvedEvidence = fixture(); unresolvedEvidence.method.dimensions[0].evidenceIds = ["absent"];
  const duplicateCitation = fixture(); duplicateCitation.citations.push({ ...duplicateCitation.citations[0] });
  for (const v of [unresolvedCitation, unresolvedEvidence, duplicateCitation]) assert.equal(validateAtlasStructure(v).status, "invalid_structure");
});
test("weights must be finite, nonnegative and include a positive weight", () => {
  for (const weight of [NaN, Infinity, -1, 0]) {
    const v = fixture(); v.method.dimensions[0].weight = weight;
    assert.equal(validateAtlasStructure(v).status, "invalid_structure");
  }
  assert.equal(validateAtlasStructure(null).status, "invalid_structure");
});
