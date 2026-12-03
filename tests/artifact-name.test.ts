import test from "node:test";
import assert from "node:assert/strict";
import {
  ARTIFACT_NAME_MAX_BYTES,
  ARTIFACT_NAME_MAX_BYTES_WIDE,
  artifactNameBytes,
  isValidArtifactName,
} from "../src/lib/agent/runtime/artifact-name";
import { normalizeA1OutputFiles } from "../src/lib/agent/runtime/a1-proposal";
import { approvedContentDigest } from "../src/lib/agent/runtime/a1-approved-content";

/**
 * The filename contract has one non-obvious requirement: it must accept CJK
 * names without accepting accented Latin ones. Accented letters have two
 * canonical encodings of the same glyph (NFC vs NFD), so admitting them would
 * let one visible filename occupy two byte sequences — exactly the "ambiguous
 * encoding" the approved-content validator refuses. These tests pin both
 * halves so a future `\p{L}` "simplification" cannot reopen it.
 */

test("admits CJK, kana and Hangul names at both budgets", () => {
  for (const name of ["数据说明.txt", "研究汇总.csv", "결과.json", "ぶんせき.tsv", "结果-2026_v1.csv"]) {
    assert.equal(isValidArtifactName(name, ARTIFACT_NAME_MAX_BYTES), true, name);
    assert.equal(isValidArtifactName(name, ARTIFACT_NAME_MAX_BYTES_WIDE), true, name);
  }
});

test("still admits plain ASCII names unchanged", () => {
  for (const name of ["result.csv", "a", "study-2_v1.json", "A.B.txt"]) {
    assert.equal(isValidArtifactName(name, ARTIFACT_NAME_MAX_BYTES), true, name);
  }
});

test("rejects accented Latin, fullwidth and other decomposable scripts", () => {
  // NFC / NFD pairs of the same glyph: one visual name, two byte sequences.
  for (const name of ["résult.csv", "cafe\u0301.txt", "über.csv", "naïve.txt"]) {
    assert.equal(isValidArtifactName(name, ARTIFACT_NAME_MAX_BYTES), false, name);
  }
  // Compatibility forms that normalise to ASCII.
  for (const name of ["ａｂｃ.csv", "Ｒｅｓｕｌｔ.csv"]) {
    assert.equal(isValidArtifactName(name, ARTIFACT_NAME_MAX_BYTES), false, name);
  }
  // Cyrillic and Greek homoglyphs stay out for the same reason.
  for (const name of ["рeport.csv", "ρeport.csv"]) {
    assert.equal(isValidArtifactName(name, ARTIFACT_NAME_MAX_BYTES), false, name);
  }
});

test("rejects separators, dot segments and reserved leading characters", () => {
  for (const name of ["../secret", "/secret", "a/b.csv", "a\\b.csv", "a..b.csv", "..", ".hidden.csv", "-a.csv", "_a.csv", "数据/说明.txt"]) {
    assert.equal(isValidArtifactName(name, ARTIFACT_NAME_MAX_BYTES), false, name);
  }
});

test("rejects whitespace, controls and empty input", () => {
  for (const name of ["数据 说明.txt", " 数据.txt", "数据.txt ", "数\t据.txt", "数\u0000据.txt", ""]) {
    assert.equal(isValidArtifactName(name, ARTIFACT_NAME_MAX_BYTES), false, JSON.stringify(name));
  }
  for (const value of [undefined, null, 42, {}, ["数据.txt"]]) {
    assert.equal(isValidArtifactName(value, ARTIFACT_NAME_MAX_BYTES), false, String(value));
  }
});

test("budget is UTF-8 bytes, not code points", () => {
  // 41 CJK characters + ".csv" = 127 bytes; 42 characters = 130 bytes.
  const fits = `${"数".repeat(41)}.csv`;
  const overflows = `${"数".repeat(42)}.csv`;
  assert.equal(artifactNameBytes(fits), 127);
  assert.equal(artifactNameBytes(overflows), 130);
  assert.equal(isValidArtifactName(fits, ARTIFACT_NAME_MAX_BYTES), true);
  assert.equal(isValidArtifactName(overflows, ARTIFACT_NAME_MAX_BYTES), false);
  // The same name passes the wider budget, which is what the approval freeze uses.
  assert.equal(isValidArtifactName(overflows, ARTIFACT_NAME_MAX_BYTES_WIDE), true);
});

test("plan normalisation keeps Chinese output names instead of dropping them", () => {
  const names = normalizeA1OutputFiles(["数据说明.txt", "résult.csv", "结果.csv", "../x.csv"]);
  assert.deepEqual(names, ["数据说明.txt", "结果.csv"]);
});

test("approved content accepts Chinese output names and still rejects ambiguous ones", () => {
  const base = {
    schema: 1 as const,
    runId: "run-1", revisionId: "rev-1", revision: 1, userId: "user-1", projectId: "project-1",
    inputHash: "a".repeat(64), planDigest: "a".repeat(64), budgetDigest: "a".repeat(64),
    modelPolicyDigest: "a".repeat(64), executionPolicyDigest: "a".repeat(64), imageDigest: `sha256:${"a".repeat(64)}`,
    inputs: [{ fileId: "file-1", sizeBytes: 42, sha256: "a".repeat(64) }],
  };
  assert.doesNotThrow(() => approvedContentDigest({ ...base, outputs: ["数据说明.txt"] }));
  assert.throws(() => approvedContentDigest({ ...base, outputs: ["résult.csv"] }), /approved_content_invalid/);
});
