import assert from "node:assert/strict";
import test from "node:test";
import {
  freezeSubmitBundle,
  verifySubmitBundle,
  diagnoseProtectedConfigHits,
  type NextflowBundleFile,
  type SubmitBundleRuntime,
} from "../src/lib/references/nextflow/submit-bundle";
import { preflightNextflowBundle } from "../src/lib/references/nextflow/preflight";

function fixture(extra: NextflowBundleFile[] = []): NextflowBundleFile[] {
  return [
    { path: "main.nf", content: `include { PREP } from './modules/prep'\nworkflow { PREP() }\nprocess PREP {\n  container 'docker.io/library/busybox@sha256:${"a".repeat(64)}'\n  input:\n  val x\n  output:\n  val x\n  script:\n  'echo ok'\n}\n` },
    { path: "modules/prep.nf", content: "// local module fixture\n" },
    { path: "nextflow.config", content: "process { cpus = 1 }\n" },
    { path: "conf/portable.config", content: "process.executor = 'local'\n" },
    { path: "README.md", content: "test fixture\n" },
    ...extra,
  ];
}

test("freeze then verify the same snapshot reports no drift", () => {
  const files = fixture();
  const frozen = freezeSubmitBundle(files);
  assert.equal(frozen.ok, true);
  assert.ok(frozen.bundle);
  assert.equal(frozen.bundle.bundleHash.length, 64);
  assert.equal(frozen.bundle.portableConfigHash.length, 64);
  assert.equal(frozen.bundle.submissionFiles.includes("conf/portable.config"), false);

  const drift = verifySubmitBundle(files, frozen.bundle);
  assert.equal(drift.baselineValid, true);
  assert.equal(drift.hashMatches, true);
  assert.equal(drift.portableMatches, true);
  assert.deepEqual(drift.driftedFiles, []);
  assert.deepEqual(drift.addedFiles, []);
  assert.deepEqual(drift.removedFiles, []);
});

test("a changed submitted file drifts the bundle hash and is named", () => {
  const files = fixture();
  const frozen = freezeSubmitBundle(files);
  const tampered = files.map((f) =>
    f.path === "main.nf" ? { ...f, content: f.content + "\n// tampered\n" } : f,
  );
  const drift = verifySubmitBundle(tampered, frozen.bundle);
  assert.equal(drift.hashMatches, false);
  assert.deepEqual(drift.driftedFiles, ["main.nf"]);
  assert.deepEqual(drift.addedFiles, []);
  assert.deepEqual(drift.removedFiles, []);
});

test("added and removed files are reported distinctly", () => {
  const files = fixture();
  const frozen = freezeSubmitBundle(files);
  const added = [
    ...files.filter((f) => f.path !== "README.md"),
    { path: "modules/extra.nf", content: "process EXTRA { container 'busybox' }\n" },
  ];
  const drift = verifySubmitBundle(added, frozen.bundle);
  assert.equal(drift.hashMatches, false);
  assert.deepEqual(drift.addedFiles, ["modules/extra.nf"]);
  assert.deepEqual(drift.removedFiles, ["README.md"]);
});

test("portable config drift flips portableMatches but not the bundle hash", () => {
  const files = fixture();
  const frozen = freezeSubmitBundle(files);
  const tampered = files.map((f) =>
    f.path === "conf/portable.config" ? { ...f, content: "process.executor = 'slurm'\n" } : f,
  );
  const drift = verifySubmitBundle(tampered, frozen.bundle);
  // portable config is not in the submission allowlist, so the bundle hash is stable.
  assert.equal(drift.portableMatches, false);
  assert.equal(drift.hashMatches, true);
  assert.equal(drift.submittable, false);
  assert.deepEqual(drift.driftedFiles, []);
});

test("lexical reserved-key hits are diagnosable with line/column and mask flag", () => {
  const files = fixture([
    { path: "conf/user.config", content: "// executor is reserved here\nprocess { cpus = 1 }\n" },
  ]);
  const diagnostics = diagnoseProtectedConfigHits(files);
  // "executor" appears in a comment (masked) in conf/user.config.
  const commentHit = diagnostics.find((d) => d.path === "conf/user.config" && d.key === "executor");
  assert.ok(commentHit, "expected a hit for the reserved key in user config");
  assert.equal(commentHit.masked, true);
  assert.equal(commentHit.line, 1);
  assert.ok(commentHit.column >= 1);
  assert.match(commentHit.context, /executor/);
});

test("an unmasked reserved key in user config is flagged as a real rejection", () => {
  const files = fixture([
    { path: "nextflow.config", content: "process.executor = 'local'\nprocess { cpus = 1 }\n" },
  ]);
  const diagnostics = diagnoseProtectedConfigHits(files);
  const hit = diagnostics.find((d) => d.path === "nextflow.config" && d.key === "executor");
  assert.ok(hit);
  assert.equal(hit.masked, false);
  assert.equal(hit.line, 1);
});

test("portable config is excluded from the reserved-key scan (allowlist/reserved separation)", () => {
  const files = fixture();
  const diagnostics = diagnoseProtectedConfigHits(files);
  // conf/portable.config legitimately holds platform-owned keys like `executor`.
  assert.equal(diagnostics.some((d) => d.path === "conf/portable.config"), false);
});

test("freeze surfaces the lexical diagnostics alongside the result", () => {
  const files = fixture([
    { path: "conf/user.config", content: "// queue is reserved\n" },
  ]);
  const frozen = freezeSubmitBundle(files);
  assert.equal(frozen.ok, false);
  assert.ok(frozen.lexicalDiagnostics.some((d) => d.key === "queue" && d.masked));
});

test("failed freeze cannot mint a usable baseline, including the missing-portable repro", () => {
  const filesWithoutPortable = fixture().filter((file) => file.path !== "conf/portable.config");
  const failed = freezeSubmitBundle(filesWithoutPortable);
  assert.equal(failed.ok, false);
  assert.equal(failed.bundle, null);

  const fullFiles = fixture();
  const drift = verifySubmitBundle(fullFiles, failed.bundle);
  assert.equal(drift.baselineValid, false);
  assert.equal(drift.hashMatches, false);
  assert.equal(drift.portableMatches, false);
  assert.equal(drift.submittable, false);
  assert.ok(drift.addedFiles.includes("main.nf"), "diagnostics should still name files without a valid baseline");
});

const RUNTIME: SubmitBundleRuntime = {
  nextflowVersion: "24.10.0",
  nextflowSha256: "1".repeat(64),
  javaVersion: "17",
  javaSha256: "2".repeat(64),
  runnerVersion: "v1",
  runnerSha256: "3".repeat(64),
  targetId: "tianhe-test",
};

function withConfig(content: string): NextflowBundleFile[] {
  return fixture().map((file) => file.path === "nextflow.config" ? { ...file, content } : file);
}

test("a changed nextflow runtime digest is rejected even with identical submitted bytes", () => {
  const files = fixture();
  const frozen = freezeSubmitBundle(files, { runtime: RUNTIME });
  assert.ok(frozen.bundle);
  assert.deepEqual(frozen.bundle.runtime, RUNTIME);
  assert.deepEqual(frozen.bundle.containers, [{
    process: "PREP",
    image: `docker.io/library/busybox@sha256:${"a".repeat(64)}`,
    objectSha256: "a".repeat(64),
  }]);
  assert.deepEqual(frozen.bundle.inputs, []);
  assert.deepEqual(frozen.bundle.mounts, []);
  assert.equal(verifySubmitBundle(files, frozen.bundle, { runtime: RUNTIME }).submittable, true);

  const swapped = verifySubmitBundle(files, frozen.bundle, { runtime: { ...RUNTIME, nextflowSha256: "4".repeat(64) } });
  assert.equal(swapped.hashMatches, true);
  assert.equal(swapped.runtimeMatches, false);
  assert.equal(swapped.submittable, false);
  // Omitting the runtime evidence must not silently mean "same as frozen".
  assert.equal(verifySubmitBundle(files, frozen.bundle).submittable, false);
});

test("an absolute path in a submitted config is rejected", () => {
  const result = preflightNextflowBundle({ files: withConfig("params.ref = '/etc/passwd'\n") });
  assert.equal(result.ok, false);
  assert.ok(result.securityErrors.some((error) => error.includes("absolute path '/etc/passwd'")));
});

test("a mount reference must be present in the approved mount snapshot", () => {
  const files = withConfig("params.ref = '/mnt/biomni-refs/star/v2'\n");
  const rejected = preflightNextflowBundle({ files });
  assert.equal(rejected.ok, false);
  assert.ok(rejected.securityErrors.some((error) => error.includes("is not in the approved mount snapshot")));

  const approved = preflightNextflowBundle({ files, approvedMounts: ["/mnt//biomni-refs/star/v2/"] });
  assert.equal(approved.ok, true, JSON.stringify(approved.securityErrors));
  assert.deepEqual(approved.mounts, ["/mnt/biomni-refs/star/v2"]);

  const escaping = preflightNextflowBundle({
    files: withConfig("params.ref = '/mnt/biomni-refs/star/v2/../../etc/passwd'\n"),
    approvedMounts: ["/mnt/biomni-refs/star/v2"],
  });
  assert.equal(escaping.ok, false);
  assert.ok(escaping.securityErrors.some((error) => error.includes("is not in the approved mount snapshot")));
});

test("aliases that differ only by case are rejected", () => {
  const result = preflightNextflowBundle({ files: fixture([{ path: "Main.nf", content: "workflow {}\n" }]) });
  assert.equal(result.ok, false);
  assert.ok(result.securityErrors.some((error) => error.includes("differs only by case")));
});

test("verify rejects malformed baseline hashes and reports portable.config changes", () => {
  const files = fixture();
  const frozen = freezeSubmitBundle(files);
  assert.ok(frozen.bundle);

  const nullPortable = verifySubmitBundle(files, { ...frozen.bundle, portableConfigHash: null as unknown as string });
  assert.equal(nullPortable.baselineValid, false);
  assert.equal(nullPortable.portableMatches, false);
  assert.equal(nullPortable.submittable, false);

  const addedPortable = verifySubmitBundle(files, { ...frozen.bundle, portableConfigHash: "" });
  assert.equal(addedPortable.baselineValid, false);
  assert.equal(addedPortable.submittable, false);

  const missingPortable = files.filter((file) => file.path !== "conf/portable.config");
  const drift = verifySubmitBundle(missingPortable, frozen.bundle);
  assert.equal(drift.hashMatches, false);
  assert.equal(drift.portableMatches, false);
  assert.equal(drift.submittable, false);
});
