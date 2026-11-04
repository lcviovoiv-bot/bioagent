import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { freezeExecutionManifest, manifestMatchesApproval, type ExecutionManifestInput } from "../src/lib/references/nextflow/execution-manifest";

const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const portable = "// platform-owned config\n";
const trusted = hash(portable);
function candidate(): ExecutionManifestInput {
  return {
    identity: { runId: "run-1", revisionId: "revision-1", revision: 1, ownerId: "owner-1", projectId: "project-1", grantId: "grant-1", policyVersion: "v1", inputHash: "a".repeat(64), planHash: "b".repeat(64) },
    runtime: { nextflowVersion: "24.10.0", nextflowSha256: "c".repeat(64), javaVersion: "17", javaSha256: "d".repeat(64), runnerVersion: "v1", runnerSha256: "e".repeat(64), targetId: "tianhe-test" },
    resources: { cpus: 2, cpuSeconds: 600, memoryMb: 1024, timeSec: 300, maxPids: 100, diskBytes: 10000, outputBytes: 5000, maxConcurrent: 2 },
    files: [
      { path: "main.nf", content: "process X {\n  container 'busybox@sha256:" + "a".repeat(64) + "'\n  script: 'echo ok'\n}\nworkflow { X() }\n" },
      { path: "conf/portable.config", content: portable },
    ],
    params: '{"x":1}',
    containers: [{ process: "X", image: `docker.io/library/busybox@sha256:${"f".repeat(64)}`, objectSha256: "1".repeat(64) }],
    inputs: [{ fileId: "file-1", ownerId: "owner-1", projectId: "project-1", role: "input", alias: "reads/sample.fastq", sha256: "2".repeat(64), size: 123 }],
  };
}

test("trusted approval digest binds bytes, execution identity, resources and immutable objects", () => {
  const original = candidate();
  const frozen = freezeExecutionManifest(original, trusted);
  assert.equal(manifestMatchesApproval(candidate(), trusted, frozen.hash), true);
  const variants: ExecutionManifestInput[] = [
    { ...candidate(), identity: { ...candidate().identity, grantId: "grant-2" } },
    { ...candidate(), runtime: { ...candidate().runtime, nextflowSha256: "3".repeat(64) } },
    { ...candidate(), resources: { ...candidate().resources, cpus: 3 } },
    { ...candidate(), params: '{"x":2}' },
    { ...candidate(), containers: [{ ...candidate().containers[0], objectSha256: "4".repeat(64) }] },
    { ...candidate(), inputs: [{ ...candidate().inputs[0], size: 124 }] },
    { ...candidate(), files: [{ path: "main.nf", content: "workflow { println 'changed' }\n" }, candidate().files[1]] },
  ];
  for (const changed of variants) assert.equal(manifestMatchesApproval(changed, trusted, frozen.hash), false);
  assert.equal(manifestMatchesApproval(original, trusted, "5".repeat(64)), false);
  const mutable = candidate();
  const detached = freezeExecutionManifest(mutable, trusted);
  mutable.identity.ownerId = "other-owner";
  assert.equal(detached.manifest.identity.ownerId, "owner-1");
  assert.equal(manifestMatchesApproval(mutable, trusted, detached.hash), false);
  assert.equal(freezeExecutionManifest({ ...candidate(), params: "汉" }, trusted).manifest.params.size, 3);
});

test("rejects caller-controlled portable config, unaccounted files, mutable tags and invalid bounds", () => {
  const base = candidate();
  assert.throws(() => freezeExecutionManifest(base, "0".repeat(64)), /bundle_invalid/);
  assert.throws(() => freezeExecutionManifest({ ...base, files: [...base.files, { path: "ignored.log", content: "x" }] }, trusted), /unaccounted_file/);
  assert.throws(() => freezeExecutionManifest({ ...base, containers: [{ ...base.containers[0], image: "busybox:latest" }] }, trusted), /invalid_containers/);
  assert.throws(() => freezeExecutionManifest({ ...base, resources: { ...base.resources, memoryMb: 0 } }, trusted), /invalid_resource/);
  assert.throws(() => freezeExecutionManifest({ ...base, files: [{ ...base.files[0], mode: 0o777 }, base.files[1]] }, trusted), /invalid_mode/);
  assert.throws(() => freezeExecutionManifest({ ...base, inputs: [{ ...base.inputs[0], role: "reference" }] }, trusted), /invalid_inputs/);
});

test("manifest sorting is stable but duplicate and escaping aliases fail closed", () => {
  const base = candidate();
  const another = { ...base.inputs[0], fileId: "file-2", alias: "reads/second.fastq", sha256: "6".repeat(64), size: 2 };
  const a = { ...base, inputs: [...base.inputs, another] };
  const b = { ...base, inputs: [another, ...base.inputs], files: [...base.files].reverse() };
  assert.equal(freezeExecutionManifest(a, trusted).hash, freezeExecutionManifest(b, trusted).hash);
  assert.throws(() => freezeExecutionManifest({ ...base, inputs: [base.inputs[0], base.inputs[0]] }, trusted), /invalid_inputs/);
  assert.throws(() => freezeExecutionManifest({ ...base, inputs: [{ ...base.inputs[0], alias: "../escape" }] }, trusted), /invalid_inputs/);
  const paths = ["reads/a", "reads/a-b", "reads/a/b"].map((alias, i) => ({ ...base.inputs[0], fileId: `file-${i}`, alias }));
  assert.throws(() => freezeExecutionManifest({ ...base, inputs: paths }, trusted), /path_conflict/);
  assert.throws(() => freezeExecutionManifest({ ...base, containers: new Array(1) }, trusted), /invalid_containers/);
  assert.throws(() => freezeExecutionManifest({ ...base, inputs: new Array(1) }, trusted), /invalid_inputs/);
  assert.throws(() => freezeExecutionManifest({ ...base, files: [{ ...base.files[0], content: "x".repeat(1_000_001) }, base.files[1]] }, trusted), /invalid_files/);
  assert.throws(() => freezeExecutionManifest({ ...base, files: [base.files[0], base.files[1], ...Array.from({ length: 5 }, (_, i) => ({ path: `assets/${i}`, content: "x".repeat(900_000) }))] }, trusted), /invalid_files/);
  assert.throws(() => freezeExecutionManifest({ ...base, containers: [null as never] }, trusted), /invalid_shape/);
  const extraInput = { ...base.inputs[0], extra: "ignored" } as typeof base.inputs[0];
  assert.throws(() => freezeExecutionManifest({ ...base, inputs: [extraInput] }, trusted), /invalid_shape/);
  assert.throws(() => freezeExecutionManifest({ ...base, inputs: [{ ...base.inputs[0], alias: `${"a/".repeat(33)}x` }] }, trusted), /invalid_path/);
  assert.throws(() => freezeExecutionManifest({ ...base, files: [...base.files, { path: `assets/${"a".repeat(1024)}`, content: "x" }] }, trusted), /invalid_path/);
});
