import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guardianModelBindingDigest, guardianModelRegistrationDigest } from "../src/lib/agent/runtime/a1-guardian-model-registration";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/a1-model-registration-v1.json", import.meta.url), "utf8"));

test("Node matches Python registration and public binding UTF-8 vectors", () => {
  assert.equal(guardianModelBindingDigest(fixture.binding), fixture.bindingDigest);
  assert.equal(guardianModelBindingDigest(fixture.reorderedBinding), fixture.bindingDigest);
  assert.equal(guardianModelRegistrationDigest(fixture.registration), fixture.registrationDigest);
  assert.equal(guardianModelRegistrationDigest(Object.fromEntries(Object.entries(fixture.registration).reverse())), fixture.registrationDigest);
});

test("shared malformed binding vectors cannot produce registration identity", () => {
  for (const sample of fixture.invalidBindings) {
    assert.throws(() => guardianModelBindingDigest(sample.value), /model_binding_invalid/, sample.case);
  }
});

test("identity changes invalidate binding; schema and unknown registration fields reject", () => {
  for (const field of Object.keys(fixture.binding)) {
    const old = fixture.binding[field];
    const changed = typeof old === "number" ? old + 1 : old.length === 64 ? "f".repeat(64) : old + "-other";
    assert.notEqual(guardianModelBindingDigest({ ...fixture.binding, [field]: changed }), fixture.bindingDigest, field);
  }
  for (const bad of [
    { ...fixture.registration, schema: true },
    { ...fixture.registration, ledgerSchemaId: "legacy" },
    { ...fixture.registration, extra: "untrusted" },
    { ...fixture.registration, ledgerInstanceId: "A".repeat(64) },
    { ...fixture.registration, bindingDigest: null },
  ]) assert.throws(() => guardianModelRegistrationDigest(bad), /model_registration_invalid/);
});

test("Node objects cannot inject getters or silently substitute UTF-8 replacement characters", () => {
  const getter = { ...fixture.binding };
  Object.defineProperty(getter, "runId", { enumerable: true, get() { throw Error("getter executed"); } });
  assert.throws(() => guardianModelBindingDigest(getter), /model_binding_invalid/);
  for (const runId of ["\ud800", "\udc00", "a".repeat(257)]) {
    assert.throws(() => guardianModelBindingDigest({ ...fixture.binding, runId }), /model_binding_invalid/);
  }
  // Python len counts Unicode code points, not JavaScript UTF-16 code units.
  assert.match(guardianModelBindingDigest({ ...fixture.binding, runId: "🧬".repeat(256) }), /^[a-f0-9]{64}$/);
});
