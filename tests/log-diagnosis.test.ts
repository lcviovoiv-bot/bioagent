import test from "node:test";
import assert from "node:assert/strict";
import { classifyFailure, isFailureCategory, FAILURE_CATEGORIES } from "../src/lib/hpc/log-diagnosis";
import { diagnoseFailure } from "../src/lib/agent/revise";

test("classifyFailure detects OOM from a kernel kill line", () => {
  const diagnosis = classifyFailure({
    error: "adapter exited 137",
    logTail: "slurmstepd: error: Detected 1 oom-kill event(s)\nOut of memory: Killed process 12345 (java)",
  });
  assert.equal(diagnosis.category, "oom");
  assert.equal(diagnosis.source, "rule");
  assert.match(diagnosis.matchedPatterns.join(","), /oom_killed/);
  assert.match(diagnosis.remediation, /内存/);
});

test("classifyFailure detects walltime expiry", () => {
  const diagnosis = classifyFailure({ logTail: "slurmstepd: error: *** JOB 42 CANCELLED DUE TO TIME LIMIT ***" });
  assert.equal(diagnosis.category, "timeout");
  assert.match(diagnosis.remediation, /超时|timeSec/);
});

test("classifyFailure detects missing tool/module dependencies", () => {
  const python = classifyFailure({ logTail: "ModuleNotFoundError: No module named 'scanpy'" });
  assert.equal(python.category, "dependency_missing");

  const conda = classifyFailure({ logTail: "ResolvePackageNotFound: - r-base=4.3" });
  assert.equal(conda.category, "dependency_missing");

  const command = classifyFailure({ logTail: "line 3: cellranger: command not found" });
  assert.equal(command.category, "dependency_missing");
});

test("classifyFailure detects segfault, container and GPU failures", () => {
  assert.equal(classifyFailure({ logTail: "Segmentation fault (core dumped)" }).category, "segfault");
  assert.equal(
    classifyFailure({ logTail: "ERROR  : Failed to create container: singularity failed" }).category,
    "container_error",
  );
  assert.equal(
    classifyFailure({ logTail: "RuntimeError: CUDA out of memory. Tried to allocate 2.00 GiB" }).category,
    "gpu_error",
  );
});

test("classifyFailure returns unknown rather than guessing", () => {
  const diagnosis = classifyFailure({ error: "something entirely unexpected happened" });
  assert.equal(diagnosis.category, "unknown");
  assert.equal(diagnosis.confidence, "low");
  assert.deepEqual(diagnosis.matchedPatterns, []);
  assert.equal(diagnosis.source, "rule");
});

test("isFailureCategory rejects invented categories", () => {
  assert.equal(isFailureCategory("oom"), true);
  assert.equal(isFailureCategory("cosmic_ray_bitflip"), false);
  assert.equal(FAILURE_CATEGORIES.includes("unknown"), true);
});

test("high-confidence patterns win over medium ones", () => {
  // Both disc-space and io patterns could apply; disk_full is listed first and is high confidence.
  const diagnosis = classifyFailure({ logTail: "OSError: [Errno 28] No space left on device" });
  assert.equal(diagnosis.category, "disk_full");
  assert.equal(diagnosis.confidence, "high");
});

test("diagnoseFailure keeps domain rules ahead of generic HPC patterns", () => {
  const proposal = diagnoseFailure({
    id: "job-1",
    pipelineId: "bulk-rnaseq-v1",
    error: "每个分组至少 2 个样本：treat",
    logTail: "",
    params: {},
  });
  assert.match(proposal.reason, /分组/);
  assert.equal(proposal.params.failureCategory, undefined);
});

test("diagnoseFailure falls through to the HPC classifier when no domain rule matches", () => {
  const proposal = diagnoseFailure({
    id: "job-2",
    pipelineId: "bulk-rnaseq-v1",
    error: "exit 1",
    logTail: "Out of memory: Killed process 999 (star)",
    params: {},
  });
  assert.equal(proposal.params.failureCategory, "oom");
  assert.match(proposal.reason, /内存溢出|OOM/);
  assert.equal(proposal.stepsHint[0], "处理内存溢出 (OOM)");
  assert.equal(proposal.source, "rule");
});
