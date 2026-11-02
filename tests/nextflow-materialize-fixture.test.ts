import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { freezeExecutionManifest, type ExecutionManifestInput } from "../src/lib/references/nextflow/execution-manifest";
import { materializeExecutionFixture } from "./support/nextflow-materialize-fixture";

const portable = "// trusted platform config\n";
const trusted = createHash("sha256").update(portable).digest("hex");
function candidate(): ExecutionManifestInput {
  return {
    identity: { runId: "run-1", revisionId: "rev-1", revision: 1, ownerId: "owner", projectId: "project", grantId: "grant", policyVersion: "v1", inputHash: "a".repeat(64), planHash: "b".repeat(64) },
    runtime: { nextflowVersion: "24.10.0", nextflowSha256: "c".repeat(64), javaVersion: "17", javaSha256: "d".repeat(64), runnerVersion: "v1", runnerSha256: "e".repeat(64), targetId: "test" },
    resources: { cpus: 1, cpuSeconds: 30, memoryMb: 256, timeSec: 30, maxPids: 20, diskBytes: 10000, outputBytes: 1000, maxConcurrent: 1 },
    containers: [], inputs: [], params: '{"message":"你好"}',
    files: [{ path: "main.nf", content: "workflow { println 'hello' }\n" }, { path: "conf/portable.config", content: portable }],
  };
}

test("materializes only matched bytes with fixed modes in a private Linux fixture", { skip: process.platform !== "linux" }, () => {
  const root = mkdtempSync(path.join(tmpdir(), "nf-materialize-test-"));
  try {
    const input = candidate();
    const frozen = freezeExecutionManifest(input, trusted);
    const result = materializeExecutionFixture(input, trusted, frozen.hash, root);
    assert.equal(result.manifestHash, frozen.hash);
    assert.equal(readFileSync(path.join(result.directory, "main.nf"), "utf8"), input.files[0].content);
    assert.equal(readFileSync(path.join(result.directory, "params.json"), "utf8"), input.params);
    assert.equal(readFileSync(path.join(result.directory, "conf", "portable.config"), "utf8"), portable);
    assert.equal(lstatSync(path.join(result.directory, "main.nf")).mode & 0o777, 0o444);
    assert.deepEqual(readdirSync(result.directory).sort(), ["conf", "main.nf", "params.json"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a partial write failure cleans only its own fixture", { skip: process.platform !== "linux" }, () => {
  const parent = mkdtempSync(path.join(tmpdir(), "nf-materialize-failure-"));
  const root = path.join(parent, "root");
  const sentinel = path.join(parent, "sentinel");
  try {
    mkdirSync(root, { mode: 0o700 });
    writeFileSync(sentinel, "untouched");
    const input = candidate();
    const invalidAtFilesystem = { ...input, files: [...input.files, { path: `assets/${"a".repeat(300)}`, content: "x" }] };
    const hash = freezeExecutionManifest(invalidAtFilesystem, trusted).hash;
    assert.throws(() => materializeExecutionFixture(invalidAtFilesystem, trusted, hash, root), (error: unknown) => (error as NodeJS.ErrnoException).code === "ENAMETOOLONG");
    assert.deepEqual(readdirSync(root), []);
    assert.equal(readFileSync(sentinel, "utf8"), "untouched");
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

test("rejects changed approval, unmaterialized inputs and symlink root before creating a fixture", { skip: process.platform !== "linux" }, () => {
  const parent = mkdtempSync(path.join(tmpdir(), "nf-materialize-reject-"));
  const root = path.join(parent, "root");
  const link = path.join(parent, "link");
  try {
    mkdirSync(root, { mode: 0o700 });
    symlinkSync(root, link);
    const input = candidate();
    const hash = freezeExecutionManifest(input, trusted).hash;
    assert.throws(() => materializeExecutionFixture(input, trusted, "f".repeat(64), root), /approval_mismatch/);
    assert.throws(() => materializeExecutionFixture(input, trusted, hash, link), /root_invalid/);
    const withInput: ExecutionManifestInput = { ...input, inputs: [{ fileId: "f", ownerId: "owner", projectId: "project", role: "input", alias: "a", sha256: "1".repeat(64), size: 1 }] };
    assert.throws(() => materializeExecutionFixture(withInput, trusted, freezeExecutionManifest(withInput, trusted).hash, root), /inputs_unsupported/);
    const shared = { ...input, params: new Uint8Array(new SharedArrayBuffer(1)) };
    assert.throws(() => materializeExecutionFixture(shared, trusted, freezeExecutionManifest(shared, trusted).hash, root), /shared_bytes_unsupported/);
    assert.deepEqual(readdirSync(root), []);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});
