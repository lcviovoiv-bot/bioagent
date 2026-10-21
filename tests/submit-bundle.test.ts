import assert from "node:assert/strict";
import test from "node:test";
import {
  freezeSubmitBundle,
  verifySubmitBundle,
  diagnoseProtectedConfigHits,
  type NextflowBundleFile,
} from "../src/lib/references/nextflow/submit-bundle";

function fixture(extra: NextflowBundleFile[] = []): NextflowBundleFile[] {
  return [
    { path: "main.nf", content: `include { PREP } from './modules/prep'\nworkflow { PREP() }\nprocess PREP {\n  container 'docker.io/library/busybox:1.36'\n  input:\n  val x\n  output:\n  val x\n  script:\n  'echo ok'\n}\n` },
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
