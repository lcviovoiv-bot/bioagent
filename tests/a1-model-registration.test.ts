import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readRegistrationEvidence,
  signRegistrationReceipt,
  verifyRegistrationReceipt,
  type RegistrationReceiptPayload,
} from "../src/lib/agent/runtime/a1-model-registration";

const secret = "a1-test-registration-secret-at-least-32-bytes";
const binding = { runId: "11111111-1111-4111-8111-111111111111", revisionId: "rev_1", policyHash: "a".repeat(64) };
const payload: RegistrationReceiptPayload = {
  schemaVersion: 1,
  runId: binding.runId,
  revisionId: binding.revisionId,
  policyHash: binding.policyHash,
  model: "deepseek-chat",
  configVersion: 3,
  issuedAt: "2026-10-30T00:00:00.000Z",
  validUntil: "2099-01-01T00:00:00.000Z",
  receiptId: "receipt_1",
};
const sign = (overrides: Partial<RegistrationReceiptPayload> = {}) => signRegistrationReceipt({ ...payload, ...overrides }, secret);

test("accepts a receipt bound to this run, revision and policy", () => {
  assert.deepEqual(verifyRegistrationReceipt(sign(), binding, secret), payload);
});

test("rejects a tampered signature or a foreign key", () => {
  const [body, signature] = sign().split(".");
  // Flip a leading signature character: every 6-bit group there carries data,
  // unlike the trailing group whose low bits are padding.
  const flipped = `${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`;
  assert.throws(() => verifyRegistrationReceipt(`${body}.${flipped}`, binding, secret), /a1_model_registration_receipt_invalid/);
  assert.throws(() => verifyRegistrationReceipt(`${body}.`, binding, secret), /a1_model_registration_receipt_invalid/);
  assert.throws(() => verifyRegistrationReceipt(`${body}.${signature}`, binding, "b".repeat(40)), /a1_model_registration_receipt_invalid/);
  // A body whose signature still verifies for another secret must not settle here.
  assert.throws(() => verifyRegistrationReceipt(signRegistrationReceipt(payload, "c".repeat(40)), binding, secret), /a1_model_registration_receipt_invalid/);
});

test("rejects an expired receipt even when the signature is genuine", () => {
  assert.throws(() => verifyRegistrationReceipt(sign({ validUntil: "2020-01-01T00:00:00.000Z" }), binding, secret), /a1_model_registration_receipt_expired/);
});

test("rejects a receipt bound to another run, revision or policy", () => {
  const token = sign();
  for (const wrong of [
    { ...binding, runId: "22222222-2222-4222-8222-222222222222" },
    { ...binding, revisionId: "rev_2" },
    { ...binding, policyHash: "b".repeat(64) },
  ]) {
    assert.throws(() => verifyRegistrationReceipt(token, wrong, secret), /a1_model_registration_receipt_mismatch/);
  }
});

test("rejects an out-of-contract payload shape", () => {
  const legacy = { ...payload, schemaVersion: 2 } as unknown as RegistrationReceiptPayload;
  assert.throws(() => verifyRegistrationReceipt(signRegistrationReceipt(legacy, secret), binding, secret), /a1_model_registration_receipt_invalid/);
  const extra = { ...payload, extra: true } as unknown as RegistrationReceiptPayload;
  assert.throws(() => verifyRegistrationReceipt(signRegistrationReceipt(extra, secret), binding, secret), /a1_model_registration_receipt_invalid/);
  assert.throws(() => verifyRegistrationReceipt("not-a-token", binding, secret), /a1_model_registration_receipt_invalid/);
  assert.throws(() => verifyRegistrationReceipt(sign(), binding, "short"), /a1_model_registration_receipt_invalid/);
});

test("stays blocked unless receipt, a usable secret and a revocation source are configured", () => {
  const token = sign();
  assert.equal(readRegistrationEvidence({}), null);
  assert.equal(readRegistrationEvidence({ BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT: token }), null);
  assert.equal(readRegistrationEvidence({ BIOGENIUS_A1_MODEL_REGISTRATION_SECRET: secret }), null);
  assert.equal(readRegistrationEvidence({ BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT: "   ", BIOGENIUS_A1_MODEL_REGISTRATION_SECRET: secret }), null);
  assert.equal(readRegistrationEvidence({ BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT: token, BIOGENIUS_A1_MODEL_REGISTRATION_SECRET: "too-short" }), null);
  // A receipt without any revocation source cannot be shown to be live.
  assert.equal(readRegistrationEvidence({ BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT: token, BIOGENIUS_A1_MODEL_REGISTRATION_SECRET: secret }), null);
  const evidence = readRegistrationEvidence({
    BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT: token,
    BIOGENIUS_A1_MODEL_REGISTRATION_SECRET: secret,
    BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS: "receipt_2",
  });
  assert.ok(evidence);
  assert.equal(evidence.receipt, token);
  assert.equal(evidence.secret, secret);
  assert.deepEqual([...evidence.revokedReceiptIds], ["receipt_2"]);
  assert.equal(evidence.revocationUrl, undefined);
});
