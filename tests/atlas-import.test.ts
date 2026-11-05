import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildLicensedContract, parseCsv } from "../src/lib/atlas/import";
import { validateAtlasContractV2 } from "../src/lib/atlas/evidence-contract";

const digest = createHash("sha256").update("matrix").digest("hex");

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    appId: "mjff",
    dataset: {
      sourceId: "mjff-t2t-licensed",
      version: "2026-11",
      rightsHolder: "Rights holder",
      licenseRef: "licence-ref-1",
      attribution: "Attribution text required by the licence.",
      termsRef: "https://example.invalid/terms",
      scope: "Parkinson target scores",
      use: "public_display",
      distribution: "public_display",
    },
    authorization: {
      grantId: "grant-mjff-licensed-2026",
      principal: "mjff",
      purpose: "public_display",
      scopes: ["display", "derive_scores", "show_evidence"],
      issuedAt: "2026-11-01T00:00:00Z",
      expiresAt: "2027-11-01T00:00:00Z",
    },
    citations: [{ id: "cite-1", sourceId: "publisher", version: "1", locator: "https://example.invalid/data" }],
    evidence: [{ id: "ev-1", assertion: "Publisher states the column definition.", citationIds: ["cite-1"], gaps: [] }],
    dimensions: [
      { id: "genetics", label: "Genetics", weight: 1.5, evidenceIds: ["ev-1"] },
      { id: "expression", label: "Expression", weight: 1 },
      { id: "tractability", label: "Tractability", weight: 0.5 },
    ],
    method: {
      kind: "externally_verified",
      name: "Publisher weighted mean",
      version: "1.0",
      definitionRef: "https://example.invalid/methods",
      denominator: "Sum of weights of the columns present.",
      missingPolicy: "exclude_missing",
    },
    ...overrides,
  };
}

const matrix = [
  "id,label,proteinClass,genetics,expression,tractability",
  "LRRK2,LRRK2,Kinase,0.9,0.4,0.8",
  "GBA1,GBA1,Enzyme,0.8,,0.6",
].join("\n");

test("a licensed export becomes a contract that passes v2 validation", () => {
  const result = buildLicensedContract({ manifest: manifest(), matrixText: matrix, matrixSha256: digest, appId: "mjff" });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.stats.targets, 2);
  assert.equal(result.stats.values, 5);
  assert.equal(result.stats.missing, 1);
  assert.equal(result.contract.dataset.distribution, "public_display");
  assert.equal(result.contract.dataset.digest, digest);
  assert.equal(result.contract.method.valueSource, "dimension_values");
  assert.equal(validateAtlasContractV2(result.contract).status, "structurally_valid");
  const gba1 = result.contract.targets.find((target) => target.id === "GBA1");
  assert.deepEqual(gba1?.missing, ["expression"]);
  assert.equal(gba1?.values?.expression, undefined);
});

test("a valuesScale normalises a 0..100 export and still lands on 0..1", () => {
  const scaled = ["id,label,genetics,expression,tractability", "SNCA,SNCA,87,42,61"].join("\n");
  const result = buildLicensedContract({
    manifest: manifest({ valuesScale: 100 }), matrixText: scaled, matrixSha256: digest, appId: "mjff",
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.contract.targets[0].values?.genetics, 0.87);
  assert.equal(result.contract.targets[0].values?.expression, 0.42);
});

test("imports are refused when they cannot be vouched for", () => {
  const cases: Array<[unknown, string, string]> = [
    [manifest({ appId: "target-atlas" }), matrix, "app_mismatch"],
    [manifest({ authorization: { ...manifest().authorization, purpose: "whatever" } }), matrix, "purpose_invalid"],
    [manifest({ dimensions: [{ id: "genetics", label: "G", weight: 1 }, { id: "genetics", label: "G", weight: 1 }, { id: "tractability", label: "T", weight: 1 }] }), matrix, "dimension_duplicate"],
    [manifest({ dimensions: [{ id: "genetics", label: "G", weight: 3 }] }), matrix, "dimensions_invalid"],
    [manifest(), "id,genetics,expression,tractability\nA,1,1,1", "matrix_header_invalid"],
    [manifest(), "id,label,proteinClass,genetics,expression,tractability,extra\nA,A,X,1,1,1,1", "matrix_unknown_column"],
    [manifest(), "id,label,genetics,expression\nA,A,1,1", "matrix_missing_columns"],
    [manifest(), "id,label,proteinClass,genetics,expression,tractability\nA,A,X,1,1,1\nA,A,X,1,1,1", "matrix_duplicate_target"],
    [manifest(), "id,label,proteinClass,genetics,expression,tractability\nA,A,X,1.4,1,1", "matrix_value_out_of_range"],
    [manifest(), "id,label,proteinClass,genetics,expression,tractability\nA,A,X,abc,1,1", "matrix_value_invalid"],
    [manifest(), "id,label,proteinClass,genetics,expression,tractability\nA,A,X,,,", "matrix_missing_values"],
    [manifest({ valuesScale: 0 }), matrix, "matrix_scale_invalid"],
  ];
  for (const [manifestValue, matrixText, expected] of cases) {
    const result = buildLicensedContract({ manifest: manifestValue, matrixText, matrixSha256: digest, appId: "mjff" });
    assert.equal(result.ok, false, `expected ${expected}`);
    if (!result.ok) assert.equal(result.error, expected);
  }
});

test("an internal_only manifest still imports but announces the demo-only path", () => {
  const internal = manifest({ dataset: { ...manifest().dataset, distribution: "internal_only" } });
  const result = buildLicensedContract({ manifest: internal, matrixText: matrix, matrixSha256: digest, appId: "mjff" });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.contract.dataset.distribution, "internal_only");
});

test("the csv reader keeps quoted commas and doubled quotes", () => {
  const rows = parseCsv('id,label,note\r\nA,"Alpha, beta","say ""hi"""\r\n');
  assert.deepEqual(rows, [["id", "label", "note"], ["A", "Alpha, beta", 'say "hi"']]);
});
