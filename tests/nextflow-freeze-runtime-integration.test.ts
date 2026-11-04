import assert from "node:assert/strict";
import { test } from "node:test";
import { freezeRuntimeSubmission, verifyRuntimeSubmission } from "../src/lib/agent/runtime/preflight";
import { preflightNextflowBundle } from "../src/lib/references/nextflow/preflight";
import { composeNfCore, getNfCoreComponent, pinNfCoreComponent } from "../src/lib/references/nextflow/nf-core";

function files() {
  return [
    { path: "main.nf", content: "process X {\n  container 'docker.io/library/busybox@sha256:" + "a".repeat(64) + "'\n  script: 'echo ok'\n}\nworkflow { X() }\n" },
    { path: "nextflow.config", content: "process { cpus = 1 }\n" },
    { path: "conf/portable.config", content: "process.executor = 'local'\n" },
  ];
}

test("runtime freeze and submit verification reject file and frozen-list tampering", () => {
  const input = { nextflowFiles: files() };
  const preflight = preflightNextflowBundle({ files: input.nextflowFiles });
  assert.equal(preflight.ok, true);
  const frozen = freezeRuntimeSubmission(input);
  assert.ok(frozen);
  assert.equal(frozen.bundleHash, preflight.bundleHash);
  assert.doesNotThrow(() => verifyRuntimeSubmission(input, frozen));
  const changed = { nextflowFiles: files().map(file => file.path === "main.nf" ? { ...file, content: file.content + "// tampered\n" } : file) };
  assert.throws(() => verifyRuntimeSubmission(changed, frozen), /nextflow_approved_bundle_changed/);
  const forged = { ...frozen, submissionFiles: ["assets/unapproved.txt"] };
  assert.throws(() => verifyRuntimeSubmission(input, forged), /nextflow_approved_bundle_changed/);
  for (const submissionFiles of [
    [], ["../escape"], [null],
    [...frozen.submissionFiles, frozen.submissionFiles[0]],
    frozen.submissionFiles.slice(1),
    [...frozen.submissionFiles, "assets/extra.txt"],
  ]) {
    assert.throws(() => verifyRuntimeSubmission(input, { ...frozen, submissionFiles }), /nextflow_approved_bundle_changed/);
  }
  assert.doesNotThrow(() => verifyRuntimeSubmission(input, { ...frozen, submissionFiles: [...frozen.submissionFiles].reverse() }));
  assert.doesNotThrow(() => verifyRuntimeSubmission(input, JSON.parse(JSON.stringify(frozen))));
  assert.throws(() => verifyRuntimeSubmission(input, { ...frozen, fileHashes: { ...frozen.fileHashes, "assets/extra.txt": "a".repeat(64) } }), /nextflow_approved_bundle_changed/);
  assert.throws(() => verifyRuntimeSubmission(input, { ...frozen, fileHashes: { ...frozen.fileHashes, "main.nf": "a".repeat(64) } }), /nextflow_approved_bundle_changed/);
  const portableChanged = { nextflowFiles: files().map(file => file.path === "conf/portable.config" ? { ...file, content: "process.executor = 'other'\n" } : file) };
  assert.throws(() => verifyRuntimeSubmission(portableChanged, frozen), /nextflow_approved_bundle_changed/);
});

test("compose refuses an unlocked component revision", () => {
  const component = getNfCoreComponent("modules/nf-core/fastqc")!;
  assert.equal(composeNfCore({ components: [component], files: files() }).ok, false);
  assert.equal(pinNfCoreComponent(component.id, "not-a-full-sha")!.pinState, "unpinned");
});

test("a pinned compose manifest passed into runtime freeze is bound to the approved bytes", () => {
  const id = "modules/nf-core/fastqc";
  const compose = (sha: string) => composeNfCore({ components: [pinNfCoreComponent(id, sha)!] });
  const first = compose("a".repeat(40));
  const second = compose("b".repeat(40));
  assert.equal(first.ok, true);
  assert.equal(first.sourceVerification, "unverified");
  assert.ok(first.modulesJson);
  assert.ok(second.modulesJson);
  // This baseline does not return a bundle from compose. The caller explicitly
  // includes the manifest; this test does not claim automatic submit wiring.
  const input = { nextflowFiles: [...files(), { path: "modules.json", content: JSON.stringify(first.modulesJson) }] };
  const frozen = freezeRuntimeSubmission(input);
  assert.ok(frozen);
  assert.ok(frozen.submissionFiles.includes("modules.json"));
  assert.doesNotThrow(() => verifyRuntimeSubmission(input, frozen));
  const changed = { nextflowFiles: [...files(), { path: "modules.json", content: JSON.stringify(second.modulesJson) }] };
  assert.throws(() => verifyRuntimeSubmission(changed, frozen), /nextflow_approved_bundle_changed/);
});
