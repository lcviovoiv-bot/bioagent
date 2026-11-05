import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseRegistrationKeys,
  receiptKeyId,
  selectRegistrationKey,
  signRegistrationReceipt,
  verifyRegistrationReceipt,
  type RegistrationBinding,
  type RegistrationReceiptPayloadV1,
  type RegistrationReceiptPayloadV2,
} from "../src/lib/agent/runtime/a1-model-registration";

const keyA = "a1-receipt-key-a-at-least-32-bytes-long";
const keyB = "a1-receipt-key-b-at-least-32-bytes-long";
const base = { runId: "11111111-1111-4111-8111-111111111111", revisionId: "rev_1", policyHash: "a".repeat(64) };
const v1: RegistrationReceiptPayloadV1 = {
  schemaVersion: 1, ...base, model: "deepseek-chat", configVersion: 3,
  issuedAt: "2026-10-30T00:00:00.000Z", validUntil: "2099-01-01T00:00:00.000Z", receiptId: "receipt_v1",
};
const routing = { provider: "deepseek", region: "cn-north", locked: true as const, organizationId: "org_1", credentialScope: "model:chat" };
const v2: RegistrationReceiptPayloadV2 = { ...v1, ...routing, schemaVersion: 2, keyId: "kid-2026-10", receiptId: "receipt_v2" };
const bindingV2: RegistrationBinding = { ...base, ...routing };

test("schema 1 receipts keep verifying unchanged", () => {
  const token = signRegistrationReceipt(v1, keyA);
  assert.deepEqual(verifyRegistrationReceipt(token, base, keyA), v1);
  assert.equal(receiptKeyId(token), null);
});

test("schema 2 receipts verify only against the same routing facts", () => {
  const token = signRegistrationReceipt(v2, keyA);
  assert.deepEqual(verifyRegistrationReceipt(token, bindingV2, keyA), v2);
  assert.equal(receiptKeyId(token), "kid-2026-10");
});

test("schema 2 refuses a different provider, region, organisation or credential scope", () => {
  const token = signRegistrationReceipt(v2, keyA);
  for (const drift of [{ provider: "other" }, { region: "us-east" }, { organizationId: "org_2" }, { credentialScope: "model:admin" }]) {
    assert.throws(() => verifyRegistrationReceipt(token, { ...bindingV2, ...drift }, keyA), /_receipt_mismatch$/);
  }
  // 绑定缺字段（base 仅三字段）与上面的字段值漂移是两种不同拒绝原因。
  assert.throws(() => verifyRegistrationReceipt(token, base, keyA), /a1_model_registration_binding_incomplete$/);
});

test("the lock flag must be both claimed and frozen", () => {
  const unlocked = { ...v2, locked: false } as unknown as RegistrationReceiptPayloadV2;
  assert.throws(() => verifyRegistrationReceipt(signRegistrationReceipt(unlocked, keyA), bindingV2, keyA), /_receipt_invalid$/);
  const token = signRegistrationReceipt(v2, keyA);
  // 绑定缺字段：locked 置为 undefined 属于 binding_incomplete，而非字段值漂移的 mismatch。
  assert.throws(() => verifyRegistrationReceipt(token, { ...bindingV2, locked: undefined as unknown as true }, keyA), /a1_model_registration_binding_incomplete$/);
});

test("the rotation map parses both shapes and rejects weak entries", () => {
  const keys = parseRegistrationKeys(JSON.stringify({ a: keyA, b: { secret: keyB, retiredAt: "2026-11-01T00:00:00.000Z" } }));
  assert.ok(keys);
  assert.equal(keys.size, 2);
  assert.equal(parseRegistrationKeys("[]"), null);
  assert.equal(parseRegistrationKeys("{}"), null);
  assert.equal(parseRegistrationKeys(JSON.stringify({ a: "short" })), null);
  assert.equal(parseRegistrationKeys(JSON.stringify({ "bad key!": keyA })), null);
  assert.equal(parseRegistrationKeys(JSON.stringify({ a: { secret: keyA, retiredAt: "not-a-date" } })), null);
});

test("key selection refuses unknown, missing and retired ids", () => {
  const now = new Date("2026-10-30T00:00:00.000Z");
  const keys = parseRegistrationKeys(JSON.stringify({ old: { secret: keyB, retiredAt: "2026-10-01T00:00:00.000Z" }, current: keyA }));
  assert.ok(keys);
  assert.equal(selectRegistrationKey(keys, "missing", keyB, now), null);
  assert.equal(selectRegistrationKey(keys, null, keyB, now), null);
  assert.equal(selectRegistrationKey(keys, "old", keyB, now), null);
  assert.equal(selectRegistrationKey(keys, "current", keyB, now), keyA);
  // Inside the rotation window the previous key still verifies.
  assert.equal(selectRegistrationKey(keys, "old", null, new Date("2026-09-30T00:00:00.000Z")), keyB);
  // No map means the single configured secret, and only when it is usable.
  assert.equal(selectRegistrationKey(null, null, keyB, now), keyB);
  assert.equal(selectRegistrationKey(null, "kid", keyB, now), keyB);
  assert.equal(selectRegistrationKey(null, null, "short", now), null);
});

test("a rotation window keeps the previous key valid until it retires", () => {
  const keys = parseRegistrationKeys(JSON.stringify({ previous: keyB, current: keyA }));
  assert.ok(keys);
  const oldToken = signRegistrationReceipt({ ...v2, keyId: "previous" }, keyB);
  const newToken = signRegistrationReceipt({ ...v2, keyId: "current" }, keyA);
  const secretFor = (token: string, at: Date) => selectRegistrationKey(keys, receiptKeyId(token), null, at);
  const at = new Date("2026-10-30T00:00:00.000Z");
  assert.equal(secretFor(oldToken, at), keyB);
  assert.equal(secretFor(newToken, at), keyA);
  // An unknown key id never falls back to another key.
  const stranger = signRegistrationReceipt({ ...v2, keyId: "retired" }, keyB);
  assert.equal(secretFor(stranger, at), null);
});

test("failures expose stable codes and never echo secrets or payload values", () => {
  const token = signRegistrationReceipt(v2, keyA);
  const cases: Array<() => unknown> = [
    () => verifyRegistrationReceipt(token, base, keyA),
    () => verifyRegistrationReceipt(signRegistrationReceipt(v1, keyA), base, keyB),
    () => verifyRegistrationReceipt(token, { ...bindingV2, region: "us-east" }, keyA),
    () => verifyRegistrationReceipt(signRegistrationReceipt({ ...v1, validUntil: "2020-01-01T00:00:00.000Z" }, keyA), base, keyA),
    () => verifyRegistrationReceipt("not-a-token", base, keyA),
  ];
  for (const run of cases) {
    try {
      run();
      assert.fail("expected a refusal");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      assert.match(message, /^a1_model_registration_[a-z_]+$/);
      for (const secret of [keyA, keyB, "deepseek", "cn-north", "org_1", "model:chat", token.slice(0, 24)]) {
        assert.equal(message.includes(secret), false, "refusals must not echo sensitive values");
      }
    }
  }
});
