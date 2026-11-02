import test from "node:test";
import assert from "node:assert/strict";
import { approvedContentDigest, approvedContentJson, validateApprovedContent } from "../src/lib/agent/runtime/a1-approved-content";

const hash = "a".repeat(64);
const fixture = () => ({ schema: 1, runId: "run-1", revisionId: "rev-1", revision: 1, userId: "user-1", projectId: "project-1", inputHash: hash, planDigest: hash, budgetDigest: hash, modelPolicyDigest: hash, executionPolicyDigest: hash, imageDigest: `sha256:${hash}`, inputs: [{ fileId: "file-1", sizeBytes: 42, sha256: hash }], outputs: ["result.csv"] });
test("canonical binding ignores object insertion order, not approved content", () => {
  const value = fixture();
  assert.equal(approvedContentDigest(value), approvedContentDigest(Object.fromEntries(Object.entries(value).reverse())));
  for (const key of ["inputHash", "planDigest", "budgetDigest", "modelPolicyDigest", "executionPolicyDigest"]) {
    assert.notEqual(approvedContentDigest(value), approvedContentDigest({ ...value, [key]: "b".repeat(64) }));
  }
  for (const key of ["runId", "revisionId", "userId", "projectId"]) {
    assert.notEqual(approvedContentDigest(value), approvedContentDigest({ ...value, [key]: "other" }));
  }
  assert.notEqual(approvedContentDigest(value), approvedContentDigest({ ...value, inputs: [{ ...value.inputs[0], sizeBytes: 43 }] }));
  assert.notEqual(approvedContentDigest(value), approvedContentDigest({ ...value, outputs: ["other.csv"] }));
});
test("rejects extra authority, transport fields and ambiguous encoding", () => {
  for (const key of ["organizationId", "receipt", "approved", "hostPath"]) assert.throws(() => approvedContentDigest({ ...fixture(), [key]: "anything" }));
  for (const sizeBytes of [-1, -0, 1.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => approvedContentDigest({ ...fixture(), inputs: [{ ...fixture().inputs[0], sizeBytes }] }));
  for (const output of ["../secret", "/secret", "a/b", "a\\b", "", "résult.csv"]) assert.throws(() => approvedContentDigest({ ...fixture(), outputs: [output] }));
  assert.throws(() => approvedContentDigest({ ...fixture(), inputHash: hash.toUpperCase() }));
  assert.throws(() => approvedContentDigest({ ...fixture(), inputs: [fixture().inputs[0], fixture().inputs[0]] }));
  assert.throws(() => approvedContentDigest({ ...fixture(), outputs: ["x", "x"] }));
  assert.throws(() => approvedContentDigest({ ...fixture(), inputs: new Array(1) }));
  const getter = fixture(); Object.defineProperty(getter, "runId", { get() { throw new Error("must not execute getter"); }, enumerable: true });
  assert.throws(() => approvedContentDigest(getter), /approved_content_invalid/);
});
test("returns independent validated snapshot and round-trips exact JSON", () => {
  const value = fixture(); const checked = validateApprovedContent(value); value.inputs[0].sizeBytes = 99;
  assert.equal(checked.inputs[0].sizeBytes, 42);
  assert.equal(approvedContentJson(checked), approvedContentJson(JSON.parse(approvedContentJson(checked))));
});
test("preserves the existing 180-character scientific output alias boundary", () => {
  assert.doesNotThrow(() => approvedContentDigest({ ...fixture(), outputs: ["a".repeat(176) + ".csv"] }));
  assert.throws(() => approvedContentDigest({ ...fixture(), outputs: ["a".repeat(177) + ".csv"] }));
});
test("binds revision, image, input identities and approved list order", () => {
  const v = fixture(); const digest = approvedContentDigest(v);
  for (const changed of [
    { ...v, revision: 2 }, { ...v, imageDigest: `sha256:${"b".repeat(64)}` },
    { ...v, inputs: [{ ...v.inputs[0], fileId: "file-2" }] },
    { ...v, inputs: [{ ...v.inputs[0], sha256: "b".repeat(64) }] },
  ]) assert.notEqual(approvedContentDigest(changed), digest);
  assert.equal(approvedContentDigest({ ...v, inputs: [{ sha256: hash, sizeBytes: 42, fileId: "file-1" }] }), digest);
  const inputs = [...v.inputs, { ...v.inputs[0], fileId: "file-2" }];
  assert.notEqual(approvedContentDigest({ ...v, inputs }), approvedContentDigest({ ...v, inputs: [...inputs].reverse() }));
  assert.notEqual(approvedContentDigest({ ...v, outputs: ["a.csv", "b.csv"] }), approvedContentDigest({ ...v, outputs: ["b.csv", "a.csv"] }));
});
test("validates structural and encoding boundaries without inventing execution policy", () => {
  assert.doesNotThrow(() => approvedContentDigest({ ...fixture(), inputs: [], outputs: [] }));
  assert.doesNotThrow(() => approvedContentDigest({ ...fixture(), userId: "a".repeat(256) }));
  for (const userId of ["a".repeat(257), "u\0x", "u\nx", "用户", "\ud800"]) assert.throws(() => approvedContentDigest({ ...fixture(), userId }));
  for (const revision of [0, true, "1", null, 1.1]) assert.throws(() => approvedContentDigest({ ...fixture(), revision }));
  const missing: Record<string, unknown> = fixture(); delete missing.planDigest;
  assert.throws(() => approvedContentDigest(missing));
  assert.throws(() => approvedContentDigest({ ...fixture(), inputs: {} }));
  const outputs = Array.from({ length: 1024 }, (_, i) => `file-${i}.csv`);
  assert.doesNotThrow(() => approvedContentDigest({ ...fixture(), outputs }));
  assert.throws(() => approvedContentDigest({ ...fixture(), outputs: [...outputs, "extra.csv"] }));
});
