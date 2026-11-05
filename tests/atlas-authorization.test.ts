import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { canonicalJson } from "../src/lib/atlas/canonical";
import { ATLAS_REQUIRED_SCOPES, parseGrantKey, signGrant, verifyAtlasGrant, type AtlasGrant } from "../src/lib/atlas/authorization";

const keyHex = randomBytes(32).toString("hex");
const key = parseGrantKey(keyHex)!;
const datasetSha = createHash("sha256").update("dataset").digest("hex");
const now = Date.parse("2026-11-05T00:00:00Z");

function grant(overrides: Partial<AtlasGrant> = {}): AtlasGrant {
  return {
    schemaVersion: 1,
    grantId: "grant-test-1",
    principal: "target-atlas",
    datasetSha256: datasetSha,
    purpose: "public_display",
    scopes: [...ATLAS_REQUIRED_SCOPES],
    issuedAt: "2026-10-01T00:00:00Z",
    expiresAt: "2027-10-01T00:00:00Z",
    revokedAt: null,
    issuedBy: "operator",
    ...overrides,
  };
}

function bytes(value: unknown): Uint8Array {
  return Buffer.from(JSON.stringify(value), "utf8");
}

function check(value: unknown, overrides: { pin?: string; purpose?: "public_display" | "internal_validation"; appId?: string; datasetSha256?: string } = {}) {
  const payload = bytes(value);
  return verifyAtlasGrant({
    bytes: payload,
    pin: overrides.pin ?? createHash("sha256").update(payload).digest("hex"),
    key: keyHex,
    appId: overrides.appId ?? "target-atlas",
    datasetSha256: overrides.datasetSha256 ?? datasetSha,
    purpose: overrides.purpose ?? "public_display",
    now,
  });
}

test("a correctly signed grant verifies", () => {
  const result = check(signGrant(grant(), key));
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.grant.grantId, "grant-test-1");
});

test("the grant file must match its independently configured pin", () => {
  const result = check(signGrant(grant(), key), { pin: "0".repeat(64) });
  assert.deepEqual(result, { ok: false, code: "grant_pin_mismatch" });
});

test("any field change invalidates the signature", () => {
  const envelope = signGrant(grant(), key);
  envelope.grant.expiresAt = "2030-01-01T00:00:00Z";
  assert.deepEqual(check(envelope), { ok: false, code: "grant_signature_invalid" });
});

test("a grant signed by a different key is rejected", () => {
  const other = signGrant(grant(), parseGrantKey(randomBytes(32).toString("hex"))!);
  assert.deepEqual(check(other), { ok: false, code: "grant_signature_invalid" });
});

test("validity window, revocation and subject binding are enforced", () => {
  assert.deepEqual(check(signGrant(grant({ issuedAt: "2027-01-01T00:00:00Z" }), key)), { ok: false, code: "grant_not_yet_valid" });
  assert.deepEqual(check(signGrant(grant({ expiresAt: "2026-10-02T00:00:00Z", issuedAt: "2026-10-01T00:00:00Z" }), key)), { ok: false, code: "grant_expired" });
  assert.deepEqual(check(signGrant(grant({ revokedAt: "2026-10-20T00:00:00Z" }), key)), { ok: false, code: "grant_revoked" });
  assert.deepEqual(check(signGrant(grant(), key), { appId: "mjff" }), { ok: false, code: "grant_principal_mismatch" });
  assert.deepEqual(check(signGrant(grant(), key), { datasetSha256: "f".repeat(64) }), { ok: false, code: "grant_dataset_mismatch" });
  assert.deepEqual(check(signGrant(grant(), key), { purpose: "internal_validation" }), { ok: false, code: "grant_purpose_mismatch" });
});

test("scope reduction and malformed configuration fail closed", () => {
  assert.deepEqual(check(signGrant(grant({ scopes: ["display"] }), key)), { ok: false, code: "grant_scope_missing" });
  const payload = bytes(signGrant(grant(), key));
  const result = verifyAtlasGrant({ bytes: payload, pin: createHash("sha256").update(payload).digest("hex"), key: "", appId: "target-atlas", datasetSha256: datasetSha, purpose: "public_display", now });
  assert.deepEqual(result, { ok: false, code: "grant_key_invalid" });
  assert.equal(parseGrantKey("not-a-key"), null);
});

test("canonical serialization is stable across key order", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
});
