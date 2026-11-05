import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { canonicalJson } from "../src/lib/atlas/canonical";
import { ATLAS_REQUIRED_SCOPES, signGrant, type AtlasGrant } from "../src/lib/atlas/authorization";
import { loadAtlas, methodDigest } from "../src/lib/atlas/serve";

const keyHex = randomBytes(32).toString("hex");
const key = Buffer.from(keyHex, "hex");
const root = mkdtempSync(join(tmpdir(), "atlas-serve-"));
const datasetPath = join(root, "atlas-evidence.json");
const grantPath = join(root, "atlas-grant.json");
const dataset = readFileSync(join(process.cwd(), "data/atlas/demo/target-atlas/atlas-evidence.json"));
const datasetSha = createHash("sha256").update(dataset).digest("hex");

function writeGrant(overrides: Partial<AtlasGrant> = {}) {
  const grant: AtlasGrant = {
    schemaVersion: 1,
    grantId: "grant-target-atlas-capture-parity",
    principal: "target-atlas",
    datasetSha256: datasetSha,
    purpose: "internal_validation",
    scopes: [...ATLAS_REQUIRED_SCOPES],
    issuedAt: "2026-11-01T00:00:00Z",
    expiresAt: "2027-11-01T00:00:00Z",
    revokedAt: null,
    issuedBy: "test",
    ...overrides,
  };
  const body = canonicalJson(signGrant(grant, key));
  writeFileSync(grantPath, body);
  return createHash("sha256").update(body).digest("hex");
}

function configure(grantPin: string | undefined) {
  process.env.BIOMNI_ATLAS_DATA_ROOT_TARGET_ATLAS = root;
  process.env.BIOMNI_ATLAS_DATA_SHA256_TARGET_ATLAS = datasetSha;
  process.env.BIOMNI_ATLAS_GRANT_KEY = keyHex;
  if (grantPin) process.env.BIOMNI_ATLAS_GRANT_SHA256_TARGET_ATLAS = grantPin;
  else delete process.env.BIOMNI_ATLAS_GRANT_SHA256_TARGET_ATLAS;
}

before(() => { writeFileSync(datasetPath, dataset); });
after(() => {
  delete process.env.BIOMNI_ATLAS_DATA_ROOT_TARGET_ATLAS;
  delete process.env.BIOMNI_ATLAS_DATA_SHA256_TARGET_ATLAS;
  delete process.env.BIOMNI_ATLAS_GRANT_SHA256_TARGET_ATLAS;
  delete process.env.BIOMNI_ATLAS_GRANT_KEY;
  rmSync(root, { recursive: true, force: true });
});

test("a signed grant unlocks the dataset and the payload carries the provenance chain", async () => {
  configure(writeGrant());
  const result = await loadAtlas("target-atlas", { mode: "demo" });
  assert.equal(result.status, "available");
  if (result.status !== "available") return;
  const payload = result.payload;
  assert.equal(payload.mode, "demo");
  assert.equal(payload.dataset.licenseRef, "capture-parity-internal-only");
  assert.equal(payload.methodology.valueSource, "published_only");
  assert.equal(payload.targets.length, 147);
  assert.equal(payload.targets[0].derived, false);
  assert.equal(payload.authorization.grantId, "grant-target-atlas-capture-parity");
  assert.equal(payload.provenance.datasetSha256, datasetSha);
  assert.equal(payload.provenance.grantSha256, createHash("sha256").update(readFileSync(grantPath)).digest("hex"));
  assert.equal(payload.provenance.methodDigest, methodDigest(JSON.parse(dataset.toString("utf8"))));
  assert.ok(payload.targets.length > 0);
  assert.equal(payload.targets[0].rank, 1);
  assert.ok(payload.targets.every((target) => target.score === null || (target.score >= 0 && target.score <= 1)));
  assert.ok(payload.evidence.every((item) => item.citations.length === item.citationIds.length));
  assert.match(payload.notices[0], /演示数据/);
  assert.ok(payload.notices.some((notice) => /按列重算/.test(notice)));
});

test("the same dataset cannot be served publicly with an internal-only grant", async () => {
  configure(writeGrant());
  assert.deepEqual(await loadAtlas("target-atlas", { mode: "licensed" }), {
    status: "unavailable", code: "grant_purpose_mismatch", reason: "数据来源授权校验未通过（grant_purpose_mismatch），已停止展示。",
  });
});

test("a missing, revoked or re-signed grant stops serving", async () => {
  writeGrant();
  configure(undefined);
  assert.equal((await loadAtlas("target-atlas", { mode: "demo" })).status, "unavailable");

  configure(writeGrant({ revokedAt: "2026-11-02T00:00:00Z" }));
  const revoked = await loadAtlas("target-atlas", { mode: "demo" });
  assert.equal(revoked.status, "unavailable");
  if (revoked.status === "unavailable") assert.equal(revoked.code, "grant_revoked");

  const pin = writeGrant();
  configure(pin);
  process.env.BIOMNI_ATLAS_GRANT_KEY = randomBytes(32).toString("hex");
  const forged = await loadAtlas("target-atlas", { mode: "demo" });
  assert.equal(forged.status, "unavailable");
  if (forged.status === "unavailable") assert.equal(forged.code, "grant_signature_invalid");
});

test("dataset bytes are pinned independently of the grant", async () => {
  configure(writeGrant());
  writeFileSync(datasetPath, `${dataset.toString("utf8")} `);
  const tampered = await loadAtlas("target-atlas", { mode: "demo" });
  assert.equal(tampered.status, "unavailable");
  if (tampered.status === "unavailable") assert.equal(tampered.code, "invalid");
  writeFileSync(datasetPath, dataset);
});

test("unconfigured deployments fail closed without inventing data", async () => {
  delete process.env.BIOMNI_ATLAS_DATA_ROOT_TARGET_ATLAS;
  delete process.env.BIOMNI_ATLAS_DATA_SHA256_TARGET_ATLAS;
  const result = await loadAtlas("target-atlas", { mode: "demo" });
  assert.deepEqual(result, { status: "unavailable", code: "unconfigured", reason: "数据来源尚未配置，应用暂不可用。" });
});
