import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateAtlasContract, validateAtlasContractV2, validateAtlasStructure, type AtlasContractV2 } from "../src/lib/atlas/evidence-contract";

const demo = (): AtlasContractV2 => JSON.parse(readFileSync(join(process.cwd(), "data/atlas/demo/target-atlas/atlas-evidence.json"), "utf8"));
const clone = (): AtlasContractV2 => structuredClone(demo());

/** Handcrafted v2 contract with per-dimension values, for the value-mode branches. */
function valuesFixture(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    dataset: { sourceId: "fixture-source", version: "v1", digest: "a".repeat(64), rightsHolder: "fixture", use: "test", scope: "test", licenseRef: "fixture", attribution: "fixture", termsRef: "fixture" },
    authorization: { grantId: "grant-fixture", principal: "target-atlas", purpose: "internal_validation", scopes: ["display"], issuedAt: "2026-01-01T00:00:00Z", expiresAt: "2027-01-01T00:00:00Z" },
    citations: [{ id: "c1", sourceId: "fixture", version: "v1", locator: "row-1" }],
    evidence: [{ id: "e1", targetId: "T1", dimensionId: "d1", assertion: "fixture assertion", citationIds: ["c1"], gaps: [] }],
    targets: [{ id: "T1", label: "T1", values: { d1: 0.5, d2: null }, evidenceIds: ["e1"] }, { id: "T2", label: "T2", values: { d1: null, d2: 0.25 }, evidenceIds: [] }],
    method: { kind: "project_defined", name: "fixture", version: "1", definitionRef: "fixture", inputDigest: "b".repeat(64), denominator: "fixture", missingPolicy: "exclude_missing", aggregation: "weighted_mean", normalization: "precomputed_unit", valueSource: "dimension_values", dimensions: [{ id: "d1", label: "D1", weight: 1, evidenceIds: ["e1"] }, { id: "d2", label: "D2", weight: 1, evidenceIds: ["e1"] }] },
  };
}

test("the shipped captured dataset is structurally valid and remains unverified", () => {
  assert.deepEqual(validateAtlasContractV2(demo()), { status: "structurally_valid" });
  assert.equal(demo().method.valueSource, "published_only");
  // 147 rows captured from the reference page, all with a published score.
  assert.equal(demo().targets.length, 147);
  assert.ok(demo().targets.every((target) => typeof target.publishedScore === "number"));
});

test("v1 contracts keep their original shape checks", () => {
  const v1 = {
    dataset: { sourceId: "s", version: "v", digest: "a".repeat(64), rightsHolder: "r", use: "u", scope: "s", licenseRef: "l" },
    citations: [{ id: "c", sourceId: "s", version: "v", locator: "l" }],
    evidence: [{ id: "e", assertion: "a", citationIds: ["c"], gaps: [] }],
    method: { kind: "project_defined", name: "n", version: "v", definitionRef: "d", inputDigest: "b".repeat(64), denominator: "d", missingPolicy: "m", dimensions: [{ id: "x", weight: 1, evidenceIds: ["e"] }] },
  };
  assert.deepEqual(validateAtlasStructure(v1), { status: "structurally_valid" });
  assert.deepEqual(validateAtlasContract(v1), { status: "structurally_valid" });
});

test("published_only targets must carry a score and must not smuggle values", () => {
  const noScore = clone(); delete noScore.targets[0].publishedScore;
  const withValues = clone(); (withValues.targets[0] as unknown as Record<string, unknown>).values = { surface: 0.4 };
  const badMissing = clone(); badMissing.targets[0].missing = ["not_a_column"];
  for (const value of [noScore, withValues, badMissing]) assert.equal(validateAtlasContractV2(value).status, "invalid_structure");
});

test("dangling citations, evidence and dimensions fail the v2 contract", () => {
  const danglingCitation = clone(); danglingCitation.evidence[0].citationIds = ["nope"];
  const danglingTargetEvidence = clone(); danglingTargetEvidence.targets[0].evidenceIds = ["nope"];
  const danglingDimensionEvidence = clone(); danglingDimensionEvidence.method.dimensions[0].evidenceIds = ["nope"];
  const duplicateTarget = clone(); duplicateTarget.targets.push(structuredClone(duplicateTarget.targets[0]));
  const unknownDimension = clone(); unknownDimension.targets[0].missing = ["nope"];
  const unknownTarget = clone(); unknownTarget.evidence[0].targetId = "NOPE";
  for (const value of [danglingCitation, danglingTargetEvidence, danglingDimensionEvidence, duplicateTarget, unknownDimension, unknownTarget]) {
    assert.equal(validateAtlasContractV2(value).status, "invalid_structure");
  }
});

test("values, weights and method declarations are bounded", () => {
  const base = valuesFixture();
  const mutate = (fn: (v: Record<string, any>) => void) => { const v = structuredClone(base); fn(v); return validateAtlasContractV2(v).status; };
  assert.equal(validateAtlasContractV2(base).status, "structurally_valid");
  assert.equal(mutate((v) => { v.targets[0].values.d1 = 1.5; }), "invalid_structure");
  assert.equal(mutate((v) => { v.method.dimensions[0].weight = -0.1; }), "invalid_structure");
  assert.equal(mutate((v) => { v.method.dimensions[0].weight = 3; }), "invalid_structure");
  assert.equal(mutate((v) => { v.method.dimensions.forEach((d: any) => { d.weight = 0; }); }), "invalid_structure");
  assert.equal(mutate((v) => { v.method.missingPolicy = "guess"; }), "invalid_structure");
  assert.equal(mutate((v) => { v.authorization.purpose = "everything"; }), "invalid_structure");
  assert.equal(mutate((v) => { v.method.valueSource = "everything"; }), "invalid_structure");
});

test("a value-mode dimension with no observation anywhere is rejected", () => {
  const value = valuesFixture();
  (value.targets as Array<{ values: Record<string, number | null> }>)[0].values.d1 = null;
  assert.equal(validateAtlasContractV2(value).status, "invalid_structure");
});
