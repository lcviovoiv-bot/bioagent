import { test } from "node:test";
import assert from "node:assert/strict";

import {
  freezeSubmission,
  assertSubmittable,
  type FrozenSubmission,
} from "@/lib/references/nextflow/submit-gate";
import type { NextflowBundleFile } from "@/lib/references/nextflow/preflight";

/* ------------------------------------------------------------------ *
 * fixture：一个最小合法 Nextflow bundle
 * ------------------------------------------------------------------ */

function validBundle(): NextflowBundleFile[] {
  return [
    { path: "main.nf", content: `process ALIGN {\n  container 'quay.io/biocontainers/star@sha256:${"b".repeat(64)}'\n  script: "true"\n}\nworkflow { ALIGN() }\n` },
    { path: "nextflow.config", content: "params.input = 'reads/*.fastq'\n" },
    { path: "conf/portable.config", content: "workDir = 's3://scratch'\n" },
  ];
}

function clone(bundle: NextflowBundleFile[]): NextflowBundleFile[] {
  return bundle.map((f) => ({ ...f }));
}

/* ------------------------------------------------------------------ *
 * 冻结
 * ------------------------------------------------------------------ */

test("合法 bundle 冻结成功，产出 hash 事实源", () => {
  const r = freezeSubmission(validBundle());
  assert.equal(r.ok, true);
  assert.equal(r.compatibilityErrors.length, 0);
  assert.equal(r.securityErrors.length, 0);
  assert.equal(r.containerErrors.length, 0);
  assert.ok(r.frozen.bundleHash.length === 64);
  assert.ok(r.frozen.submissionFiles.includes("main.nf"));
});

/* ------------------------------------------------------------------ *
 * 提交前对齐
 * ------------------------------------------------------------------ */

test("未漂移 → submittable=true", () => {
  const { frozen } = freezeSubmission(validBundle());
  const gate = assertSubmittable(validBundle(), frozen);
  assert.equal(gate.submittable, true);
  assert.equal(gate.driftedFiles.length, 0);
  assert.equal(gate.addedFiles.length, 0);
  assert.equal(gate.removedFiles.length, 0);
});

test("文件内容漂移 → submittable=false 且报告 drifted", () => {
  const { frozen } = freezeSubmission(validBundle());
  const tampered = clone(validBundle());
  tampered.find((f) => f.path === "main.nf")!.content = "process ALIGN {\n  script: \"echo hacked\"\n}\nworkflow { ALIGN() }\n";
  const gate = assertSubmittable(tampered, frozen);
  assert.equal(gate.submittable, false);
  assert.ok(gate.driftedFiles.includes("main.nf"));
});

test("新增文件 → submittable=false 且报告 added", () => {
  const { frozen } = freezeSubmission(validBundle());
  const withExtra = [...clone(validBundle()), { path: "bin/evil.sh", content: "#!/bin/sh\n", mode: 0o755 }];
  const gate = assertSubmittable(withExtra, frozen);
  assert.equal(gate.submittable, false);
  assert.ok(gate.addedFiles.includes("bin/evil.sh"));
});

test("文件消失 → submittable=false 且报告 removed", () => {
  const { frozen } = freezeSubmission(validBundle());
  const dropped = clone(validBundle()).filter((f) => f.path !== "nextflow.config");
  const gate = assertSubmittable(dropped, frozen);
  assert.equal(gate.submittable, false);
  assert.ok(gate.removedFiles.includes("nextflow.config"));
});

test("preflight 不过（如缺 main.nf）→ 即使 hash 偶合也不可提交", () => {
  const { frozen } = freezeSubmission(validBundle());
  const broken = clone(validBundle()).filter((f) => f.path !== "main.nf");
  const gate = assertSubmittable(broken, frozen);
  assert.equal(gate.preflightOk, false);
  assert.equal(gate.submittable, false);
});

test("portable.config 漂移 → portableMatches=false 且不可提交", () => {
  const { frozen } = freezeSubmission(validBundle());
  const tampered = clone(validBundle());
  tampered.find((f) => f.path === "conf/portable.config")!.content = "workDir = 's3://attacker'\n";
  const gate = assertSubmittable(tampered, frozen);
  assert.equal(gate.portableMatches, false);
  assert.equal(gate.submittable, false);
});

test("冻结自洽后原样重放 → 稳定（幂等）", () => {
  const a = freezeSubmission(validBundle());
  const b = freezeSubmission(validBundle());
  assert.equal(a.frozen.bundleHash, b.frozen.bundleHash);
});
