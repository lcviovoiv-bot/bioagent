import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { canonicalJson } from "../src/lib/atlas/canonical";
import { ATLAS_REQUIRED_SCOPES, signGrant, type AtlasGrant } from "../src/lib/atlas/authorization";
import { buildLicensedContract } from "../src/lib/atlas/import";
import { loadAtlas } from "../src/lib/atlas/serve";
import type { AtlasContractV2 } from "../src/lib/atlas/evidence-contract";

const keyHex = randomBytes(32).toString("hex");
const key = Buffer.from(keyHex, "hex");
const root = mkdtempSync(join(tmpdir(), "atlas-licensed-"));
const grantPath = join(root, "atlas-grant.json");

const manifest = {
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
    kind: "externally_verified" as const,
    name: "Publisher weighted mean",
    version: "1.0",
    definitionRef: "https://example.invalid/methods",
    denominator: "Sum of weights of the columns present.",
    missingPolicy: "exclude_missing" as const,
  },
};

const matrixText = [
  "id,label,proteinClass,genetics,expression,tractability",
  "LRRK2,LRRK2,Kinase,0.9,0.4,0.8",
  "GBA1,GBA1,Enzyme,0.8,,0.6",
].join("\n");

type Built = { contract: AtlasContractV2; sha: string; grantSha: string };

function write(input = manifest, matrix = matrixText): Built {
  const matrixSha = createHash("sha256").update(matrix).digest("hex");
  const result = buildLicensedContract({ manifest: input, matrixText: matrix, matrixSha256: matrixSha, appId: "mjff" });
  if (!result.ok) throw new Error(`${result.error}: ${result.detail}`);
  const bytes = `${JSON.stringify(result.contract, null, 2)}\n`;
  writeFileSync(join(root, "atlas-evidence.json"), bytes);
  const datasetSha = createHash("sha256").update(bytes).digest("hex");

  const grant: AtlasGrant = {
    schemaVersion: 1,
    grantId: "grant-mjff-licensed-2026",
    principal: "mjff",
    datasetSha256: datasetSha,
    purpose: "public_display",
    scopes: [...ATLAS_REQUIRED_SCOPES],
    issuedAt: "2026-11-01T00:00:00Z",
    expiresAt: "2027-11-01T00:00:00Z",
    revokedAt: null,
    issuedBy: "test",
  };
  const body = canonicalJson(signGrant(grant, key));
  writeFileSync(grantPath, body);

  process.env.BIOMNI_ATLAS_DATA_ROOT_MJFF = root;
  process.env.BIOMNI_ATLAS_DATA_SHA256_MJFF = datasetSha;
  process.env.BIOMNI_ATLAS_GRANT_SHA256_MJFF = createHash("sha256").update(body).digest("hex");
  process.env.BIOMNI_ATLAS_GRANT_KEY = keyHex;
  return { contract: result.contract, sha: datasetSha, grantSha: process.env.BIOMNI_ATLAS_GRANT_SHA256_MJFF };
}

after(() => {
  for (const name of ["BIOMNI_ATLAS_DATA_ROOT_MJFF", "BIOMNI_ATLAS_DATA_SHA256_MJFF", "BIOMNI_ATLAS_GRANT_SHA256_MJFF", "BIOMNI_ATLAS_GRANT_KEY", "BIOMNI_ATLAS_APP_MODE_MJFF"]) {
    delete process.env[name];
  }
  rmSync(root, { recursive: true, force: true });
});

before(() => { write(); });

test("licensed data with a public-display grant serves on the licensed surface", async () => {
  write();
  const result = await loadAtlas("mjff", { mode: "licensed" });
  assert.equal(result.status, "available");
  if (result.status !== "available") return;
  const payload = result.payload;
  assert.equal(payload.mode, "licensed");
  assert.equal(payload.dataset.licenseRef, "licence-ref-1");
  assert.equal(payload.methodology.valueSource, "dimension_values");
  assert.equal(payload.methodology.decode, null);
  assert.equal(payload.targets.length, 2);
  assert.equal(payload.targets[0].derived, true);
  assert.equal(payload.targets[0].rank, 1);
  const lrrk2 = payload.targets.find((target) => target.label === "LRRK2");
  assert.equal(lrrk2?.score, 0.7167);
  const gba1 = payload.targets.find((target) => target.label === "GBA1");
  assert.deepEqual(gba1?.missing, ["expression"]);
  assert.equal(gba1?.score, 0.75);
  assert.ok(payload.notices.every((notice) => !/演示数据/.test(notice)));
});

test("the same file is refused when the manifest only claims internal use", async () => {
  const internal = { ...manifest, dataset: { ...manifest.dataset, distribution: "internal_only" as const } };
  write(internal);
  const result = await loadAtlas("mjff", { mode: "licensed" });
  assert.equal(result.status, "unavailable");
  if (result.status === "unavailable") assert.equal(result.code, "not_licensed_for_display");
  const demo = await loadAtlas("mjff", { mode: "demo" });
  assert.equal(demo.status, "unavailable");
  if (demo.status === "unavailable") assert.equal(demo.code, "grant_purpose_mismatch");
  write();
});

test("a licensed dataset is still refused when its grant has expired", async () => {
  const built = write();
  const expired: AtlasGrant = {
    schemaVersion: 1,
    grantId: "grant-mjff-licensed-2026",
    principal: "mjff",
    datasetSha256: built.sha,
    purpose: "public_display",
    scopes: [...ATLAS_REQUIRED_SCOPES],
    issuedAt: "2025-01-01T00:00:00Z",
    expiresAt: "2025-02-01T00:00:00Z",
    revokedAt: null,
    issuedBy: "test",
  };
  writeFileSync(grantPath, canonicalJson(signGrant(expired, key)));
  process.env.BIOMNI_ATLAS_GRANT_SHA256_MJFF = createHash("sha256").update(canonicalJson(signGrant(expired, key))).digest("hex");
  const result = await loadAtlas("mjff", { mode: "licensed" });
  assert.equal(result.status, "unavailable");
  if (result.status === "unavailable") assert.equal(result.code, "grant_expired");
  write();
});
