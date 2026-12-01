/**
 * `/mnt/results/` path normalisation — the single place that decides whether a
 * string is a downloadable artifact.
 *
 * Every case below is a shape that has actually appeared in a tool log or in a
 * message body: `sandbox:` prefixes, `file://` links, doubled slashes, tool-relative
 * `results/...`, and bare filenames. The refusals matter more than the accepts: a
 * wrong normalisation points a download route at the host filesystem.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  PROJECT_FILES_ROOT,
  RESULTS_ROOT,
  UPLOADS_ROOT,
  harvestResultPaths,
  isResultPath,
  normalizeResultPath,
  parseTailParam,
  resultFileName,
  resultRelativePath,
  tailLines,
} from "../../src/lib/hpc/results-path";
import {
  assertResultsPath,
  pipelineResultsPathFor,
  pipelineWorkDirFor,
  resultFileIn,
  resultsPathFor,
  workDirFor,
} from "../../src/lib/hpc/paths";

describe("results path: normalisation", () => {
  it("collapses every equivalent spelling to one canonical path", () => {
    const expected = "/mnt/results/job_1/out.pdb";
    for (const raw of [
      "/mnt/results/job_1/out.pdb",
      "sandbox:/mnt/results/job_1/out.pdb",
      "file:///mnt/results/job_1/out.pdb",
      "file://mnt/results/job_1/out.pdb",
      "file:/mnt/results/job_1/out.pdb",
      "/mnt/results//job_1//out.pdb",
      "results/job_1/out.pdb",
      "./results/job_1/out.pdb",
      "  /mnt/results/job_1/out.pdb  ",
      '"/mnt/results/job_1/out.pdb"',
    ]) {
      assert.equal(normalizeResultPath(raw), expected, `未能归一化：${raw}`);
    }
  });

  it("keeps the root the caller actually used", () => {
    assert.equal(normalizeResultPath("sandbox:/mnt/user-uploads/a.fastq"), "/mnt/user-uploads/a.fastq");
    assert.equal(normalizeResultPath("/mnt/project-files/ref/genome.fa"), "/mnt/project-files/ref/genome.fa");
  });

  it("treats a bare relative name as an output of the default root", () => {
    assert.equal(normalizeResultPath("predictions/model.cif"), "/mnt/results/predictions/model.cif");
    assert.equal(normalizeResultPath("top.bin"), "/mnt/results/top.bin");
  });

  it("refuses traversal, foreign absolute paths, URLs and non-strings", () => {
    for (const raw of [
      "../../etc/passwd",
      "/mnt/results/../etc/passwd",
      "results/../../etc/passwd",
      "/etc/passwd",
      "/root/.ssh/id_ed25519",
      "https://example.com/a.pdb",
      "s3://bucket/a.pdb",
      "",
      "   ",
      "bad\0name",
      null,
      undefined,
      42,
      { path: "/mnt/results/x" },
    ]) {
      assert.equal(normalizeResultPath(raw), null, `不应接受：${JSON.stringify(raw)}`);
    }
  });

  it("exposes the three sandbox roots and nothing else", () => {
    assert.equal(RESULTS_ROOT, "/mnt/results/");
    assert.equal(UPLOADS_ROOT, "/mnt/user-uploads/");
    assert.equal(PROJECT_FILES_ROOT, "/mnt/project-files/");
  });

  it("answers the derived predicates consistently", () => {
    assert.equal(isResultPath("/mnt/results/a/b.cif"), true);
    assert.equal(isResultPath("/mnt/user-uploads/a.fastq"), false);
    assert.equal(resultRelativePath("/mnt/results/a/b.cif"), "a/b.cif");
    assert.equal(resultRelativePath("/mnt/user-uploads/a.fastq"), null);
    assert.equal(resultFileName("sandbox:/mnt/results/a/b.cif"), "b.cif");
    assert.equal(resultFileName("/mnt/results/"), null);
  });
});

describe("results path: harvesting from a log tail", () => {
  it("picks only /mnt/results/ paths, in first-seen order, de-duplicated", () => {
    const log = [
      "[mock] boltz-2 done",
      "wrote /mnt/results/hpj_1/predictions/model.cif",
      "wrote sandbox:/mnt/results/hpj_1/predictions/model.cif",
      "cache /mnt/project-files/hpc-jobs/hpj_1/tmp.bin",
      "upload /mnt/user-uploads/in.fasta",
      "also /mnt/results/hpj_1/confidence.json",
    ].join("\n");
    assert.deepEqual(harvestResultPaths(log), [
      "/mnt/results/hpj_1/predictions/model.cif",
      "/mnt/results/hpj_1/confidence.json",
    ]);
  });

  it("never returns the bare root and respects the cap", () => {
    assert.deepEqual(harvestResultPaths("see /mnt/results/ for outputs"), []);
    const many = Array.from({ length: 20 }, (_, i) => `/mnt/results/x/f${i}.txt`).join("\n");
    assert.equal(harvestResultPaths(many, 5).length, 5);
  });

  it("returns an empty list for non-text input", () => {
    assert.deepEqual(harvestResultPaths(null), []);
    assert.deepEqual(harvestResultPaths(123 as unknown as string), []);
  });
});

describe("results path: tail helpers", () => {
  it("defaults to 200 lines, clamps to 5000 and ignores nonsense", () => {
    assert.equal(parseTailParam(null), 200);
    assert.equal(parseTailParam("50"), 50);
    assert.equal(parseTailParam("0"), 200);
    assert.equal(parseTailParam("-5"), 200);
    assert.equal(parseTailParam("abc"), 200);
    assert.equal(parseTailParam("999999"), 5000);
    assert.equal(parseTailParam("12.9"), 12);
  });

  it("keeps the last N lines and does not count a trailing newline", () => {
    const text = "l1\nl2\nl3\n";
    assert.equal(tailLines(text, 2), "l2\nl3");
    assert.equal(tailLines(text, 10), "l1\nl2\nl3");
    assert.equal(tailLines("", 5), "");
    assert.equal(tailLines("only", 1), "only");
  });
});

describe("results path: builders", () => {
  it("builds job and pipeline output directories under /mnt/results/", () => {
    assert.equal(resultsPathFor("hpj_abc"), "/mnt/results/hpj_abc/");
    assert.equal(resultFileIn("hpj_abc", "predictions/model.cif"), "/mnt/results/hpj_abc/predictions/model.cif");
    assert.equal(workDirFor("hpj_abc"), "/mnt/project-files/hpc-jobs/hpj_abc");
    assert.equal(pipelineResultsPathFor("hpl_abc"), "/mnt/results/hpl_abc/");
    assert.equal(pipelineWorkDirFor("hpl_abc"), "/mnt/project-files/hpc-pipelines/hpl_abc");
  });

  it("refuses an id that could escape the directory", () => {
    for (const bad of ["..", ".", "a/b", "a\\b", "", "x".repeat(200)]) {
      assert.throws(() => resultsPathFor(bad), /unsafe_path_segment|empty_result_file/, `应拒绝 id：${bad}`);
    }
    assert.throws(() => resultFileIn("hpj_abc", "../escape.txt"), /unsafe_path_segment/);
    assert.throws(() => resultFileIn("hpj_abc", ""), /empty_result_file/);
  });

  it("assertResultsPath is the last line of defence before a response", () => {
    assert.equal(assertResultsPath("/mnt/results/a/b.bin"), "/mnt/results/a/b.bin");
    assert.throws(() => assertResultsPath("/etc/passwd"), /not_a_results_path/);
    assert.throws(() => assertResultsPath("/mnt/results/../etc/passwd"), /not_a_results_path/);
  });
});
