import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildE2EClosure,
  canClaimScientificSuccess,
  assertNoStageRegression,
  classifyEvidenceKind,
  e2eDigest,
  stableJson,
  validateRecompute,
  type E2EClosureInput,
  type E2EEvidence,
  type E2EStage,
} from "@/lib/agent/biomni/e2e-closure";

function ev(stage: E2EStage, kind: string, detail: unknown): E2EEvidence {
  return { stage, kind, detail };
}

/** 构造一条「全部阶段自洽 + 终态 completed」的合法输入。 */
function happyPathInput(): E2EClosureInput {
  return {
    runId: "run-e2e-0001",
    stages: {
      upload: {
        evidence: [
          ev("upload", "input_manifest", { files: ["counts.tsv", "colData.tsv"] }),
          ev("upload", "file_hash", { sha256: "a".repeat(64) }),
          ev("upload", "quota_check", { withinQuota: true }),
        ],
      },
      review: {
        evidence: [
          ev("review", "plan_approved", { planId: "plan-1", revision: 2 }),
          ev("review", "budget_frozen", { fen: 820 }),
          ev("review", "acceptance_criteria", { criteria: ["rows>=1"] }),
        ],
      },
      execute: {
        evidence: [
          ev("execute", "worker_dispatched", { workerId: "w1" }),
          ev("execute", "step_artifact", { name: "deseq2_results.tsv", rows: 8, cols: 7 }),
          ev("execute", "tool_observation", { tool: "run_deseq2" }),
          ev("execute", "usage_record", { tokens: 12345 }),
        ],
      },
      check: {
        evidence: [
          ev("check", "gate_report", { overallStatus: "pass" }),
          ev("check", "statistic_table", { name: "padj_table.tsv" }),
          ev("check", "recompute", { claim: "padj DE genes" }),
        ],
      },
      download: {
        evidence: [
          ev("download", "artifact_manifest", { artifacts: ["results.zip"] }),
          ev("download", "download_grant", { artifactIds: ["a1"] }),
          ev("download", "report_reference", { artifactId: "a1" }),
        ],
      },
    },
    recomputes: [
      {
        claim: "padj DE genes",
        source: { table: "padj_table.tsv", columns: ["gene", "padj", "log2FoldChange"], rows: 8 },
        command: "Rscript -e 'res <- read.delim(\"padj_table.tsv\"); sum(res$padj < 0.05)'",
        value: 5,
      },
    ],
    terminal: "completed",
    terminalReason: "independent recompute matched",
  };
}

test("stableJson 键序无关、数组保序", () => {
  assert.equal(stableJson({ a: 1, b: 2 }), stableJson({ b: 2, a: 1 }));
  assert.equal(stableJson([1, 2, 3]), "[1,2,3]");
  assert.equal(stableJson(null), "null");
});

test("e2eDigest 对键序无关的对象产生相同摘要", () => {
  assert.equal(e2eDigest({ x: 1, y: 2 }), e2eDigest({ y: 2, x: 1 }));
  assert.notEqual(e2eDigest({ x: 1 }), e2eDigest({ x: 2 }));
});

test("classifyEvidenceKind 只接受本阶段允许的 kind", () => {
  assert.equal(classifyEvidenceKind("upload", "file_hash"), "file_hash");
  assert.equal(classifyEvidenceKind("upload", "step_artifact"), null);
  assert.equal(classifyEvidenceKind("check", "recompute"), "recompute");
});

test("五阶段全部自洽 → pass，且可宣称科研成功", () => {
  const report = buildE2EClosure(happyPathInput());
  assert.equal(report.overall, "pass");
  assert.equal(report.stages.every((s) => s.status === "satisfied"), true);
  assert.equal(report.recomputes[0].ok, true);
  assert.equal(report.terminalEvidence.ok, true);
  const claim = canClaimScientificSuccess(report);
  assert.equal(claim.ok, true);
  assert.match(report.chainHash, /^[a-f0-9]{64}$/);
});

test("缺少 upload.file_hash → review 阶段 blocked，整体 blocked", () => {
  const input = happyPathInput();
  input.stages.upload!.evidence = input.stages.upload!.evidence.filter((e) => e.kind !== "file_hash");
  const report = buildE2EClosure(input);
  assert.equal(report.overall, "blocked");
  const review = report.stages.find((s) => s.stage === "review")!;
  assert.equal(review.status, "blocked");
  assert.match(review.reason ?? "", /file_hash/);
});

test("阶段无证据 → pending（不是 blocked/failed）", () => {
  const input = happyPathInput();
  delete input.stages.download;
  const report = buildE2EClosure(input);
  const download = report.stages.find((s) => s.stage === "download")!;
  assert.equal(download.status, "pending");
  // 下载阶段 pending 不影响上游已满足的 execute/check，但整体仍应 blocked（链路不完整）
  assert.equal(report.overall, "blocked");
});

test("check 阶段混入非 check 的 kind → failed（fail-closed）", () => {
  const input = happyPathInput();
  input.stages.check!.evidence = [
    ...input.stages.check!.evidence,
    ev("check", "download_grant", { artifactIds: ["a1"] }), // 不属于 check 阶段
  ];
  const report = buildE2EClosure(input);
  assert.equal(report.overall, "failed");
  const check = report.stages.find((s) => s.stage === "check")!;
  assert.equal(check.status, "failed");
});

test("终态 failed 但未记录原因 → 终态证据不合格，整体 failed", () => {
  const input = happyPathInput();
  input.terminal = "failed";
  input.terminalReason = "";
  const report = buildE2EClosure(input);
  assert.equal(report.overall, "failed");
  assert.equal(report.terminalEvidence.ok, false);
});

test("终态 revised 必须指向旧 run，否则不合格", () => {
  const input = happyPathInput();
  input.terminal = "revised";
  input.terminalReason = "revised input set";
  input.revisedFromRunId = undefined;
  const report = buildE2EClosure(input);
  assert.equal(report.terminalEvidence.ok, false);
  assert.equal(report.overall, "failed");

  input.revisedFromRunId = "run-e2e-0000";
  const okReport = buildE2EClosure(input);
  assert.equal(okReport.terminalEvidence.ok, true);
});

test("validateRecompute 拒绝缺 source/command 的声明", () => {
  assert.equal(validateRecompute({ claim: "x", source: { table: "t" }, command: "c", value: 1 }).ok, true);
  assert.equal(validateRecompute({ claim: "", source: { table: "t" }, command: "c", value: 1 }).ok, false);
  assert.equal(validateRecompute({ claim: "x", source: { table: "" }, command: "c", value: 1 }).ok, false);
  assert.equal(validateRecompute({ claim: "x", source: { table: "t" }, command: "", value: 1 }).ok, false);
});

test("阶段状态单调推进：无回退", () => {
  const report = buildE2EClosure(happyPathInput());
  assert.equal(assertNoStageRegression(report).ok, true);
});

test("canClaimScientificSuccess 拒绝非 completed 终态", () => {
  const input = happyPathInput();
  input.terminal = "cancelled";
  input.terminalReason = "user cancelled";
  const report = buildE2EClosure(input);
  const claim = canClaimScientificSuccess(report);
  assert.equal(claim.ok, false);
  assert.match(claim.reason, /cancelled/);
});

test("canClaimScientificSuccess 拒绝缺 recompute 证据", () => {
  const input = happyPathInput();
  input.stages.check!.evidence = input.stages.check!.evidence.filter((e) => e.kind !== "recompute");
  input.recomputes = [];
  const report = buildE2EClosure(input);
  assert.equal(report.overall, "pass"); // 阶段仍满足
  const claim = canClaimScientificSuccess(report);
  assert.equal(claim.ok, false);
  assert.match(claim.reason, /recompute/);
});
