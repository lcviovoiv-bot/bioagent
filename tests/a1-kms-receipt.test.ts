import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import {
  KMS_RECEIPT_PROTOCOL,
  signKmsReceipt,
  verifyKmsReceipt,
  type KmsKeyRegistry,
  type KmsReceiptBinding,
  type KmsReceiptPayload,
} from "../src/lib/agent/runtime/a1-kms-receipt";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const signerFor = (key: typeof privateKey) => (data: Buffer) => Promise.resolve(cryptoSign("sha256", data, { key, dsaEncoding: "der" }));

const kid = "projects/p/locations/global/keyRings/a1/cryptoKeys/receipt/cryptoKeyVersions/1";
const key2 = "projects/p/locations/global/keyRings/a1/cryptoKeys/receipt/cryptoKeyVersions/2";
const routing = { provider: "deepseek", region: "cn-north", locked: true as const, organizationId: "org_1", credentialScope: "model:chat" };
const payload: KmsReceiptPayload = {
  schemaVersion: 2, kid, alg: "ES256",
  runId: "11111111-1111-4111-8111-111111111111", revisionId: "rev_1", policyHash: "a".repeat(64),
  model: "deepseek-chat", configVersion: 3, ...routing,
  issuedAt: "2026-10-30T00:00:00.000Z", validUntil: "2099-01-01T00:00:00.000Z", receiptId: "receipt_1",
};
const binding: KmsReceiptBinding = { runId: payload.runId, revisionId: payload.revisionId, policyHash: payload.policyHash, model: payload.model, configVersion: payload.configVersion, ...routing };
const keys = (entries: Array<[string, { pem: string; status: "active" | "retired"; notBefore?: Date; notAfter?: Date }]>): KmsKeyRegistry => new Map(entries);
const registry = keys([[kid, { pem, status: "active" }]]);
const now = new Date("2026-10-30T01:00:00.000Z");

const codeOf = (run: () => unknown) => {
  try { run(); return null; } catch (error) { return error instanceof Error ? error.message : String(error); }
};

test("signs and verifies a bga1k1 receipt", async () => {
  const token = await signKmsReceipt(payload, kid, signerFor(privateKey));
  assert.equal(token.split(".")[0], KMS_RECEIPT_PROTOCOL);
  assert.equal(token.split(".").length, 3);
  assert.deepEqual(verifyKmsReceipt(token, binding, registry, now), payload);
});

test("refuses tampered payload or signature", async () => {
  const token = await signKmsReceipt(payload, kid, signerFor(privateKey));
  const [prefix, body, signature] = token.split(".");
  const decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  const tampered = Buffer.from(JSON.stringify({ ...decoded, region: "us-east" }), "utf8").toString("base64url");
  assert.equal(codeOf(() => verifyKmsReceipt(`${prefix}.${tampered}.${signature}`, binding, registry, now)), "a1_kms_receipt_signature_invalid");
  const flipped = `${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`;
  assert.equal(codeOf(() => verifyKmsReceipt(`${prefix}.${body}.${flipped}`, binding, registry, now)), "a1_kms_receipt_signature_invalid");
  assert.equal(codeOf(() => verifyKmsReceipt(`${prefix}.${body}.`, binding, registry, now)), "a1_kms_receipt_format_invalid");
});

test("refuses unknown, retired and expired keys", async () => {
  const token = await signKmsReceipt(payload, kid, signerFor(privateKey));
  assert.equal(codeOf(() => verifyKmsReceipt(token, binding, new Map(), now)), "a1_kms_receipt_key_unknown");
  assert.equal(codeOf(() => verifyKmsReceipt(token, binding, keys([[kid, { pem, status: "retired" }]]), now)), "a1_kms_receipt_key_inactive");
  assert.equal(codeOf(() => verifyKmsReceipt(token, binding, keys([[kid, { pem, status: "active", notAfter: new Date("2026-10-01T00:00:00.000Z") }]]), now)), "a1_kms_receipt_key_expired");
  assert.equal(codeOf(() => verifyKmsReceipt(token, binding, keys([[kid, { pem, status: "active", notBefore: new Date("2026-11-01T00:00:00.000Z") }]]), now)), "a1_kms_receipt_key_inactive");
});

test("the algorithm is fixed at ES256 and never falls back", async () => {
  const wrongAlg = { ...payload, alg: "HS256" } as unknown as KmsReceiptPayload;
  await assert.rejects(() => signKmsReceipt(wrongAlg, kid, signerFor(privateKey)), /a1_kms_receipt_alg_invalid/);
  await signKmsReceipt(payload, kid, signerFor(privateKey)).then(async (token) => {
    const [prefix, body, signature] = token.split(".");
    const decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    const swapped = Buffer.from(JSON.stringify({ ...decoded, alg: "HS256" }), "utf8").toString("base64url");
    assert.equal(codeOf(() => verifyKmsReceipt(`${prefix}.${swapped}.${signature}`, binding, registry, now)), "a1_kms_receipt_alg_invalid");
    const missing = { ...decoded } as Record<string, unknown>;
    delete missing.alg;
    const stripped = Buffer.from(JSON.stringify(missing), "utf8").toString("base64url");
    assert.equal(codeOf(() => verifyKmsReceipt(`${prefix}.${stripped}.${signature}`, binding, registry, now)), "a1_kms_receipt_payload_invalid");
  });
  // A legacy HMAC receipt is two segments and can never be read here.
  assert.equal(codeOf(() => verifyKmsReceipt("eyJhIjoxfQ.c2ln", binding, registry, now)), "a1_kms_receipt_format_invalid");
});

test("refuses a different binding, unlocked receipt or expired window", async () => {
  const token = await signKmsReceipt(payload, kid, signerFor(privateKey));
  for (const drift of [{ provider: "other" }, { region: "us-east" }, { organizationId: "org_2" }, { credentialScope: "model:admin" }, { runId: "22222222-2222-4222-8222-222222222222" }]) {
    assert.equal(codeOf(() => verifyKmsReceipt(token, { ...binding, ...drift }, registry, now)), "a1_kms_receipt_binding_mismatch");
  }
  const expired = await signKmsReceipt({ ...payload, validUntil: "2026-10-30T00:30:00.000Z" }, kid, signerFor(privateKey));
  assert.equal(codeOf(() => verifyKmsReceipt(expired, binding, registry, now)), "a1_kms_receipt_expired");
  const unlocked = { ...payload, locked: false } as unknown as KmsReceiptPayload;
  await assert.rejects(() => signKmsReceipt(unlocked, kid, signerFor(privateKey)), /a1_kms_receipt_payload_invalid/);
});

test("a rotation window keeps the old key until notAfter, then refuses it", async () => {
  const oldPem = other.publicKey.export({ type: "spki", format: "pem" }).toString();
  const window = keys([
    [kid, { pem, status: "active", notAfter: new Date("2026-11-01T00:00:00.000Z") }],
    [key2, { pem: oldPem, status: "active", notBefore: new Date("2026-10-15T00:00:00.000Z") }],
  ]);
  const oldToken = await signKmsReceipt(payload, kid, signerFor(privateKey));
  const newToken = await signKmsReceipt({ ...payload, kid: key2, receiptId: "receipt_2" }, key2, signerFor(other.privateKey));
  assert.equal(verifyKmsReceipt(oldToken, binding, window, new Date("2026-10-30T01:00:00.000Z")).kid, kid);
  assert.equal(codeOf(() => verifyKmsReceipt(oldToken, binding, window, new Date("2026-11-02T00:00:00.000Z"))), "a1_kms_receipt_key_expired");
  assert.equal(verifyKmsReceipt(newToken, binding, window, new Date("2026-10-30T01:00:00.000Z")).kid, key2);
});

test("a retired key verifies only inside its rotation window", async () => {
  const token = await signKmsReceipt(payload, kid, signerFor(privateKey));
  const window = keys([[kid, { pem, status: "retired", notAfter: new Date("2026-11-01T00:00:00.000Z") }]]);
  assert.equal(verifyKmsReceipt(token, binding, window, now).kid, kid);
  assert.equal(codeOf(() => verifyKmsReceipt(token, binding, window, new Date("2026-11-01T00:00:00.000Z"))), "a1_kms_receipt_key_expired");
  // A retired key with no bound is not a key at all.
  const unbounded = keys([[kid, { pem, status: "retired" }]]);
  assert.equal(codeOf(() => verifyKmsReceipt(token, binding, unbounded, now)), "a1_kms_receipt_key_inactive");
});

test("an oversized signature is refused when signing and when verifying", async () => {
  const bloated = () => Promise.resolve(Buffer.alloc(513, 1));
  await assert.rejects(() => signKmsReceipt(payload, kid, bloated), /a1_kms_receipt_signature_invalid/);
  const token = await signKmsReceipt(payload, kid, signerFor(privateKey));
  const [prefix, body] = token.split(".");
  assert.equal(codeOf(() => verifyKmsReceipt(`${prefix}.${body}.${"A".repeat(800)}`, binding, registry, now)), "a1_kms_receipt_signature_invalid");
});
test("every refusal is a stable code with no sensitive value", async () => {
  const token = await signKmsReceipt(payload, kid, signerFor(privateKey));
  const cases: Array<() => unknown> = [
    () => verifyKmsReceipt("not-a-token", binding, registry, now),
    () => verifyKmsReceipt(token, binding, new Map(), now),
    () => verifyKmsReceipt(token, binding, keys([[kid, { pem, status: "retired" }]]), now),
    () => verifyKmsReceipt(token, { ...binding, region: "us-east" }, registry, now),
    () => verifyKmsReceipt(`${token}tampered`, binding, registry, now),
  ];
  for (const run of cases) {
    const code = codeOf(run);
    assert.ok(code);
    assert.match(code, /^a1_kms_receipt_[a-z_]+$/);
    for (const value of [pem.slice(30, 60), kid, "deepseek", "cn-north", "org_1", "model:chat", token.slice(0, 24)]) {
      assert.equal(code.includes(value), false, "refusals must not echo sensitive values");
    }
  }
});

test("binds model and configuration version independently of policy hash", async () => {
  const token = await signKmsReceipt(payload, kid, signerFor(privateKey));
  for (const drift of [{ model: "other-model" }, { configVersion: 4 }]) {
    assert.equal(codeOf(() => verifyKmsReceipt(token, { ...binding, ...drift }, registry, now)), "a1_kms_receipt_binding_mismatch");
  }
});

test("rejects other EC curves and RSA despite an ES256 label", async () => {
  for (const pair of [generateKeyPairSync("ec", { namedCurve: "secp384r1" }), generateKeyPairSync("rsa", { modulusLength: 2048 })]) {
    const token = await signKmsReceipt(payload, kid, signerFor(pair.privateKey));
    const wrong = keys([[kid, { pem: pair.publicKey.export({ type: "spki", format: "pem" }).toString(), status: "active" }]]);
    assert.equal(codeOf(() => verifyKmsReceipt(token, binding, wrong, now)), "a1_kms_receipt_signature_invalid");
  }
});

test("enforces issuedAt, strict calendar dates, ordered windows and finite clocks", async () => {
  const token = await signKmsReceipt(payload, kid, signerFor(privateKey));
  assert.equal(codeOf(() => verifyKmsReceipt(token, binding, registry, new Date("2026-10-29T23:59:59.999Z"))), "a1_kms_receipt_not_yet_valid");
  assert.equal(codeOf(() => verifyKmsReceipt(token, binding, registry, new Date(NaN))), "a1_kms_receipt_payload_invalid");
  for (const change of [{ issuedAt: "2026-02-30T00:00:00.000Z" }, { validUntil: payload.issuedAt }, { issuedAt: "2099-02-01T00:00:00.000Z" }]) {
    await assert.rejects(() => signKmsReceipt({ ...payload, ...change }, kid, signerFor(privateKey)), /a1_kms_receipt_payload_invalid/);
  }
  assert.equal(verifyKmsReceipt(token, binding, registry, new Date(payload.issuedAt)).receiptId, payload.receiptId);
});

test("rejects unknown key state and invalid rotation dates", async () => {
  const token = await signKmsReceipt(payload, kid, signerFor(privateKey));
  for (const change of [{ status: "disabled" }, { notBefore: new Date(NaN) }, { notAfter: new Date(NaN) },
    { notBefore: new Date("2026-10-30T00:30:00.000Z") },
    { notBefore: new Date("2026-11-01T00:00:00.000Z"), notAfter: new Date("2026-10-01T00:00:00.000Z") }]) {
    const malformed = new Map([[kid, { pem, status: "active", ...change }]]) as unknown as KmsKeyRegistry;
    assert.equal(codeOf(() => verifyKmsReceipt(token, binding, malformed, now)), "a1_kms_receipt_key_inactive");
  }
});

test("requires a concrete CryptoKeyVersion and refuses extra signed fields", async () => {
  for (const badKid of ["key1", kid.replace("/1", "/latest"), kid.replace("/1", "/0")]) {
    await assert.rejects(() => signKmsReceipt({ ...payload, kid: badKid }, badKid, signerFor(privateKey)), /a1_kms_receipt_payload_invalid/);
  }
  await assert.rejects(() => signKmsReceipt({ ...payload, extra: "ignored?" } as KmsReceiptPayload, kid, signerFor(privateKey)), /a1_kms_receipt_payload_invalid/);
  const reordered = Object.fromEntries(Object.entries(payload).reverse()) as KmsReceiptPayload;
  assert.deepEqual(verifyKmsReceipt(await signKmsReceipt(reordered, kid, signerFor(privateKey)), binding, registry, now), payload);
});

test("rejects signed noncanonical JSON, duplicate keys and oversized bodies", async () => {
  for (const json of [JSON.stringify(payload, null, 1), JSON.stringify(payload).replace('"schemaVersion":2', '"schemaVersion":1,"schemaVersion":2')]) {
    const body = Buffer.from(json).toString("base64url");
    const sig = await signerFor(privateKey)(Buffer.from(`bga1k1.${body}`, "ascii"));
    assert.equal(codeOf(() => verifyKmsReceipt(`bga1k1.${body}.${sig.toString("base64url")}`, binding, registry, now)), "a1_kms_receipt_payload_invalid");
  }
  assert.equal(codeOf(() => verifyKmsReceipt(`bga1k1.${"A".repeat(8192)}.AA`, binding, registry, now)), "a1_kms_receipt_format_invalid");
});

test("redacts failures from injected signer", async () => {
  await assert.rejects(() => signKmsReceipt(payload, kid, async () => { throw new Error("provider token PRIVATE"); }),
    { message: "a1_kms_receipt_signing_failed" });
});
