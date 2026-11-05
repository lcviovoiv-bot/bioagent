import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateAtlasContract, validateAtlasContractV2, validateAtlasStructure, type AtlasContractV2 } from "../src/lib/atlas/evidence-contract";

const demo = (): AtlasContractV2 => JSON.parse(readFileSync(join(process.cwd(), "data/atlas/demo/target-atlas/atlas-evidence.json"), "utf8"));
const clone = (): AtlasContractV2 => structuredClone(demo());

test("the shipped demo contract is structurally valid and remains unverified", () => {
  assert.deepEqual(validateAtlasContractV2(demo()), { status: "structurally_valid" });
  // Structure never claims authorization or availability.
  assert.equal("authorization" in demo(), true);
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

test("dangling citations, evidence and dimensions fail the v2 contract", () => {
  const danglingCitation = clone(); danglingCitation.evidence[0].citationIds = ["nope"];
  const danglingTargetEvidence = clone(); danglingTargetEvidence.targets[0].evidenceIds = ["nope"];
  const danglingDimensionEvidence = clone(); danglingDimensionEvidence.method.dimensions[0].evidenceIds = ["nope"];
  const duplicateTarget = clone(); duplicateTarget.targets.push(structuredClone(duplicateTarget.targets[0]));
  const unknownDimension = clone(); unknownDimension.targets[0].values.unknown_dimension = 0.5;
  const unknownTarget = clone(); unknownTarget.evidence[0].targetId = "NOPE";
  for (const value of [danglingCitation, danglingTargetEvidence, danglingDimensionEvidence, duplicateTarget, unknownDimension, unknownTarget]) {
    assert.equal(validateAtlasContractV2(value).status, "invalid_structure");
  }
});

test("values, weights and method declarations are bounded", () => {
  const outOfRange = clone(); outOfRange.targets[0].values[outOfRange.method.dimensions[0].id] = 1.5;
  const negativeWeight = clone(); negativeWeight.method.dimensions[0].weight = -0.1;
  const tooHeavy = clone(); tooHeavy.method.dimensions[0].weight = 3;
  const allZero = clone(); for (const dimension of allZero.method.dimensions) dimension.weight = 0;
  const badPolicy = clone(); (badPolicy.method as unknown as Record<string, unknown>).missingPolicy = "guess";
  const badPurpose = clone(); (badPurpose.authorization as unknown as Record<string, unknown>).purpose = "everything";
  for (const value of [outOfRange, negativeWeight, tooHeavy, allZero, badPolicy, badPurpose]) {
    assert.equal(validateAtlasContractV2(value).status, "invalid_structure");
  }
});

test("a dimension with no observation anywhere is rejected", () => {
  const value = clone();
  const dimension = value.method.dimensions[0];
  for (const target of value.targets) target.values[dimension.id] = null;
  assert.equal(validateAtlasContractV2(value).status, "invalid_structure");
});
