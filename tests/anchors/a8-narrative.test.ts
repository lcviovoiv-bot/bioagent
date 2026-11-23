import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { assertManifestConsistent, buildManifest } from "../../src/lib/runs/manifest";

/**
 * Anchor A8 — the narrative must not contradict the numbers it sits beside.
 *
 * Three copies of one answer in a report (body, table, manifest) is the failure:
 * "n = 2" in prose, three rows in the table, and a metric the run never measured
 * all look equally authoritative until something compares them.
 */

const SHA = "c".repeat(64);

function manifestWith(text: string, metrics: Record<string, number>) {
  return buildManifest({
    engine: { name: "DESeq2", version: "1.42.0", versionSensitive: true },
    inputs: [{ name: "counts.tsv", sha256: SHA, rows: 3, cols: 2 }],
    metrics,
    artifacts: [{ name: "deg.tsv", sha256: SHA, bytes: 64 }],
    narrativeText: text,
  });
}

describe("anchor A8: narrative vs measured metrics", () => {
  it("reports n = 2 in the body against n = 3 in the metrics", () => {
    const problems = assertManifestConsistent(manifestWith("共 n = 2 个样本。", { n: 3 })).join("\n");
    assert.match(problems, /narrative\.claims\.n=2 与指标 3 不一致/);
  });

  it("reports 0.3515 in the body against 0.3565 in the metrics", () => {
    const problems = assertManifestConsistent(manifestWith("p_value: 0.3515", { p_value: 0.3565 })).join("\n");
    assert.match(problems, /p_value=0\.3515 与指标 0\.3565 不一致/);
  });

  it("accepts a body that quotes the measured numbers (rounding included)", () => {
    const manifest = manifestWith("n = 3，p_value = 0.3565，另有 12 个基因未通过过滤。", {
      n: 3,
      p_value: 0.3565,
    });
    assert.deepEqual(assertManifestConsistent(manifest), []);
  });

  it("does not invent a claim from a bare number", () => {
    // "共 3 个样本" has no assignment, so nothing is compared — and nothing is reported.
    assert.deepEqual(assertManifestConsistent(manifestWith("共 3 个样本。", { n: 3 })), []);
  });

  it("returns issues rather than throwing, so a caller can decide fatality", () => {
    const manifest = manifestWith("n = 2，p_value: 0.3515", { n: 3, p_value: 0.3565 });
    const problems = assertManifestConsistent(manifest);
    assert.ok(Array.isArray(problems));
    assert.equal(problems.length, 2);
  });
});
