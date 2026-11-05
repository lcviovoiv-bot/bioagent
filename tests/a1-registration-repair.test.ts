import { test } from "node:test";
import assert from "node:assert/strict";
import {
  loadFrozenModelRouting,
  parseFrozenModelRouting,
  readApprovedRegistrationRouting,
  REGISTRATION_FAILURE_CODES,
  REGISTRATION_FAILURE_FALLBACK,
  REGISTRATION_REFUSAL_CODE,
  registrationFailureReason,
  signRegistrationReceipt,
  verifyRegistrationReceipt,
  withFrozenRouting,
  type FrozenModelRouting,
  type RegistrationBinding,
  type RegistrationReceiptPayload,
} from "../src/lib/agent/runtime/a1-model-registration";
import {
  bindingFrom,
  buildReceiptPayload,
  main,
  parseCliArgs,
} from "../scripts/a1-registration-receipt";

const secret = "a1-repair-test-signing-secret-at-least-32";
const policyHash = "a".repeat(64);
const base: RegistrationBinding = { runId: "run-1", revisionId: "rev-1", policyHash };
const routing: FrozenModelRouting = {
  provider: "deepseek", region: "cn-north", locked: true,
  organizationId: "org-1", credentialScope: "platform-only",
};
const v1 = (overrides: Partial<RegistrationReceiptPayload> = {}): RegistrationReceiptPayload => ({
  schemaVersion: 1, ...base, model: "deepseek-chat", configVersion: 3,
  issuedAt: "2026-01-01T00:00:00.000Z", validUntil: "2099-01-01T00:00:00.000Z",
  receiptId: "receipt_1", ...overrides,
});
const v2 = (): RegistrationReceiptPayload => ({
  schemaVersion: 2, ...base, model: "deepseek-chat", configVersion: 3,
  issuedAt: "2026-01-01T00:00:00.000Z", validUntil: "2099-01-01T00:00:00.000Z",
  receiptId: "receipt_2", keyId: "key-2026", ...routing,
});

test("refusal reasons are whitelisted and never echo arbitrary errors", () => {
  assert.equal(REGISTRATION_REFUSAL_CODE, "a1_model_registration_unconfirmed");
  assert.equal(registrationFailureReason(new Error("a1_model_registration_receipt_expired")), "a1_model_registration_receipt_expired");
  assert.equal(registrationFailureReason(new Error("a1_model_registration_binding_incomplete")), "a1_model_registration_binding_incomplete");
  assert.equal(registrationFailureReason(new Error("a1_model_registration_unconfirmed")), REGISTRATION_FAILURE_FALLBACK);
  assert.equal(registrationFailureReason(new Error("postgres://user:password@host/db")), REGISTRATION_FAILURE_FALLBACK);
  assert.equal(registrationFailureReason({ message: "a1_model_registration_receipt_expired" }), REGISTRATION_FAILURE_FALLBACK);
  for (const code of REGISTRATION_FAILURE_CODES) assert.equal(registrationFailureReason(new Error(code)), code);
});

test("frozen routing config is strictly parsed", () => {
  assert.deepEqual(parseFrozenModelRouting(JSON.stringify(routing)), routing);
  const bad = [
    JSON.stringify({ ...routing, extra: 1 }),
    JSON.stringify({ ...routing, locked: false }),
    JSON.stringify({ ...routing, provider: "bad provider" }),
    JSON.stringify({ ...routing, credentialScope: "line\nbreak" }),
    JSON.stringify({ provider: "deepseek" }),
    "not-json",
    "[]",
  ];
  for (const value of bad) assert.equal(parseFrozenModelRouting(value), null, value);
});

test("frozen routing loads from PlatformConfig and absent/malformed rows stay null", async () => {
  const reader = (row: unknown) => ({ findUnique: async () => row });
  assert.deepEqual(await loadFrozenModelRouting(reader({ valueJson: JSON.stringify(routing) })), routing);
  assert.equal(await loadFrozenModelRouting(undefined), null);
  assert.equal(await loadFrozenModelRouting(reader(null)), null);
  assert.equal(await loadFrozenModelRouting(reader({ valueJson: "{}" })), null);
});

test("approved-snapshot routing is the only accepted v2 binding source", () => {
  const approved = JSON.stringify({ revision: 1, inputHash: "abc", registrationRouting: routing });
  assert.deepEqual(readApprovedRegistrationRouting(approved), routing);
  // A v1 approval simply omits the field; no mutable config is consulted.
  assert.equal(readApprovedRegistrationRouting(JSON.stringify({ revision: 1 })), null);
  for (const bad of [
    "not-json",
    JSON.stringify({ registrationRouting: { ...routing, locked: false } }),
    JSON.stringify({ registrationRouting: { ...routing, provider: "bad provider" } }),
    JSON.stringify({ registrationRouting: "self-claimed" }),
    JSON.stringify({ registrationRouting: null }),
  ]) {
    assert.throws(() => readApprovedRegistrationRouting(bad), /a1_model_registration_binding_incomplete/, bad);
  }
});

test("schema-1 receipts still bind without any routing config", () => {
  const token = signRegistrationReceipt(v1(), secret);
  assert.deepEqual(verifyRegistrationReceipt(token, base, secret), v1());
  assert.deepEqual(verifyRegistrationReceipt(token, withFrozenRouting(base, routing), secret), v1());
});

test("schema-2 receipt refuses an incomplete binding with a specific code", () => {
  const token = signRegistrationReceipt(v2(), secret);
  assert.throws(
    () => verifyRegistrationReceipt(token, base, secret),
    /a1_model_registration_binding_incomplete/,
  );
  for (const field of Object.keys(routing)) {
    const partial: Record<string, unknown> = { ...base, ...routing };
    delete partial[field];
    assert.throws(
      () => verifyRegistrationReceipt(token, partial as unknown as RegistrationBinding, secret),
      /a1_model_registration_binding_incomplete/, field,
    );
  }
});

test("schema-2 receipt binds once frozen routing is supplied, and still rejects drift", () => {
  const token = signRegistrationReceipt(v2(), secret);
  const complete = withFrozenRouting(base, routing);
  assert.deepEqual(verifyRegistrationReceipt(token, complete, secret), v2());
  assert.throws(
    () => verifyRegistrationReceipt(token, { ...complete, region: "cn-south" }, secret),
    /a1_model_registration_receipt_mismatch/,
  );
});

const flags = (opts: Record<string, string | undefined>): string[] =>
  Object.entries(opts).filter(([, value]) => value !== undefined).flatMap(([key, value]) => [`--${key}`, value!]);

test("CLI parses options and only takes the secret from the environment", async () => {
  assert.deepEqual(parseCliArgs(["mint", "--run-id", "r", "--probe"]), {
    command: "mint", options: { "run-id": "r", probe: true },
  });
  assert.throws(() => parseCliArgs(["mint", "stray"]), /unexpected_argument/);
  const previous = process.env.BIOGENIUS_A1_MODEL_REGISTRATION_SECRET;
  try {
    delete process.env.BIOGENIUS_A1_MODEL_REGISTRATION_SECRET;
    assert.throws(() => buildReceiptPayload({}), /missing_argument/);
    await assert.rejects(
      main(["mint", ...flags({
        "run-id": base.runId, "revision-id": base.revisionId, "policy-hash": policyHash,
        model: "deepseek-chat", "receipt-id": "receipt_cli",
      })]),
      /secret_missing_or_weak/,
    );
  } finally {
    if (previous === undefined) delete process.env.BIOGENIUS_A1_MODEL_REGISTRATION_SECRET;
    else process.env.BIOGENIUS_A1_MODEL_REGISTRATION_SECRET = previous;
  }
});

test("CLI mint/check/doctor round-trip for schema 1 and schema 2", async () => {
  const keys = ["BIOGENIUS_A1_MODEL_REGISTRATION_SECRET", "BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT", "BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS", "BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL", "BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE"] as const;
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.BIOGENIUS_A1_MODEL_REGISTRATION_SECRET = secret;
    process.env.BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS = "no-known-revocations";
    delete process.env.BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL;
    const args = {
      "run-id": base.runId, "revision-id": base.revisionId, "policy-hash": policyHash,
      model: "deepseek-chat", "receipt-id": "receipt_roundtrip",
    };
    const payload = buildReceiptPayload(args);
    assert.equal(payload.schemaVersion, 1);
    assert.deepEqual(verifyRegistrationReceipt(signRegistrationReceipt(payload, secret), bindingFrom(args), secret), payload);

    const v2Args = { ...args, schema: "2", "key-id": "key-2026", "routing-json": JSON.stringify(routing) };
    const v2Payload = buildReceiptPayload(v2Args);
    assert.equal(v2Payload.schemaVersion, 2);
    assert.deepEqual(verifyRegistrationReceipt(signRegistrationReceipt(v2Payload, secret), bindingFrom(v2Args), secret), v2Payload);
    assert.throws(() => buildReceiptPayload({ ...args, schema: "2" }), /missing_routing_config_for_schema_2/);
    assert.throws(() => buildReceiptPayload({ ...v2Args, "routing-json": "{}" }), /invalid_routing_config/);

    process.env.BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT = signRegistrationReceipt(payload, secret);
    assert.equal(await main(["check", ...flags(args)]), 0);
    assert.equal(await main(["doctor", ...flags(args)]), 0);

    delete process.env.BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT;
    assert.equal(await main(["doctor", ...flags(args)]), 1);

    // Auto-issue mode: the per-run row written at approval is the authority, so
    // an absent env receipt is the expected state and must not read as a defect.
    process.env.BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE = "1";
    assert.equal(await main(["doctor", ...flags(args)]), 0);
    delete process.env.BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE;
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});
