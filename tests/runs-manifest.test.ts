import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertManifestConsistent,
  buildManifest,
  diffClaims,
  duplicateClaimKeys,
  emptyManifest,
  extractNumericClaims,
  normalizeClaimKey,
  RUN_MANIFEST_VERSION,
  type RunManifestV1,
} from "../src/lib/runs/manifest";

const SHA = "a".repeat(64);

function manifest(overrides: Partial<RunManifestV1> = {}): RunManifestV1 {
  return {
    ...emptyManifest({ name: "DESeq2", version: "1.42.0", versionSensitive: true }),
    inputs: [{ name: "counts.tsv", sha256: SHA, rows: 3, cols: 2 }],
    metrics: { n: 3, p_value: 0.3565 },
    artifacts: [{ name: "deg.tsv", sha256: SHA, bytes: 128 }],
    ...overrides,
  };
}

describe("RunManifestV1 structure", () => {
  it("accepts a complete manifest", () => {
    assert.deepEqual(assertManifestConsistent(manifest()), []);
  });

  it("rejects a manifest with no inputs", () => {
    assert.match(assertManifestConsistent(manifest({ inputs: [] })).join("\n"), /inputs 不能为空/);
  });

  it("rejects a bad sha256, a non-positive column count and a non-finite metric", () => {
    const problems = assertManifestConsistent(
      manifest({
        inputs: [{ name: "counts.tsv", sha256: "not-a-hash", rows: 3, cols: 0 }],
        metrics: { n: Number.NaN },
      }),
    ).join("\n");
    assert.match(problems, /sha256 不是 64 位小写十六进制/);
    assert.match(problems, /cols 必须是正整数/);
    assert.match(problems, /metrics\.n 必须是有限数字/);
  });

  it("refuses a future schema version outright", () => {
    const problems = assertManifestConsistent({ ...manifest(), version: 2 as typeof RUN_MANIFEST_VERSION });
    assert.deepEqual(problems, ["manifest.version 必须为 1"]);
  });

  it("requires an engine version, because a bare engine name cannot be reproduced", () => {
    const problems = assertManifestConsistent(manifest({ engine: { name: "DESeq2", version: " " } }));
    assert.match(problems.join("\n"), /engine\.version 不能为空/);
  });
});

describe("narrative claim consistency", () => {
  it("flags a body number that disagrees with the measured metric", () => {
    const mismatches = diffClaims([{ key: "p_value", value: 0.3515, text: "p_value = 0.3515" }], { p_value: 0.3565 });
    assert.equal(mismatches.length, 1);
    assert.equal(mismatches[0].claimed, 0.3515);
    assert.equal(mismatches[0].actual, 0.3565);
    assert.equal(mismatches[0].ok, false);
    assert.ok(mismatches[0].relative > 0.014, `relative ${mismatches[0].relative}`);
  });

  it("`all: true` gives one row per claim with `{ key, claimed, actual, ok }`", () => {
    const rows = diffClaims(
      [
        { key: "n", value: 2 },
        { key: "p_value", value: 0.3515 },
        { key: "runtime_seconds", value: 12 },
      ],
      { n: 3, p_value: 0.3565 },
      { all: true },
    );
    assert.deepEqual(
      rows.map((row) => [row.key, row.claimed, row.actual, row.ok]),
      [
        ["n", 2, 3, false],
        ["p_value", 0.3515, 0.3565, false],
        ["runtime_seconds", 12, null, true],
      ],
    );
  });

  it("does not flag rounding noise", () => {
    assert.deepEqual(diffClaims([{ key: "p_value", value: 0.35149 }], { p_value: 0.3515 }), []);
    assert.deepEqual(diffClaims([{ key: "n", value: 3 }], { n: 3 }), []);
  });

  it("skips keys the manifest does not track, and honours an explicit ignore list", () => {
    assert.deepEqual(diffClaims([{ key: "runtime_seconds", value: 12 }], { n: 3 }), []);
    assert.deepEqual(
      diffClaims([{ key: "p_value", value: 0.3515 }], { p_value: 0.3565 }, { ignoreKeys: ["P-Value"] }),
      [],
    );
  });

  it("treats the same key with two different values as a conflict", () => {
    const conflicts = duplicateClaimKeys([
      { key: "n", value: 2 },
      { key: "N ", value: 3 },
    ]);
    assert.deepEqual(conflicts, ["n"]);
    assert.deepEqual(duplicateClaimKeys([{ key: "n", value: 3 }, { key: "n", value: 3 }]), []);
  });

  it("normalizes key spellings so one metric has one key", () => {
    assert.equal(normalizeClaimKey("P-value"), "p_value");
    assert.equal(normalizeClaimKey("  p value "), "p_value");
    assert.equal(normalizeClaimKey("样本数"), "样本数");
    assert.equal(normalizeClaimKey("--"), "");
  });
});

describe("extracting claims from prose", () => {
  it("reads explicit assignments only", () => {
    const claims = extractNumericClaims("共 n = 3 个样本，p_value: 0.3515，另有 12 个基因未通过过滤。");
    assert.deepEqual(
      claims.map((c) => [c.key, c.value]),
      [
        ["n", 3],
        ["p_value", 0.3515],
      ],
    );
  });

  it("ignores a bare number in a sentence", () => {
    assert.deepEqual(extractNumericClaims("共 3 个样本通过了质控。"), []);
  });

  it("keeps a percentage as written", () => {
    // `名称：35%` is an assignment in Chinese prose, so it counts as a claim.
    assert.deepEqual(
      extractNumericClaims("细胞存活率：35%").map((c) => [c.key, c.value]),
      [["细胞存活率", 35]],
    );
    const [claim] = extractNumericClaims("存活率 = 35%");
    assert.equal(claim.value, 35);
  });

  it("returns nothing for empty input", () => {
    assert.deepEqual(extractNumericClaims(""), []);
  });
});

describe("building a manifest from a finished run", () => {
  it("normalizes keys, drops non-finite metrics and collapses repeated identical claims", () => {
    const manifest = buildManifest({
      engine: { name: "DESeq2", version: "1.42.0" },
      metrics: { N: 3, "P-value": 0.3565, broken: Number.NaN },
      narrativeText: "共 n = 3 个样本，n = 3 复查一致。",
    });
    assert.deepEqual(manifest.metrics, { n: 3, p_value: 0.3565 });
    assert.deepEqual(manifest.narrative.claims.map((claim) => [claim.key, claim.value]), [["n", 3]]);
  });

  it("keeps artifacts and inputs verbatim, and produces a {version, engine, inputs, metrics, artifacts, narrative} shape", () => {
    const built = buildManifest({
      engine: { name: "edgeR", version: "4.0.0", versionSensitive: true },
      inputs: [{ name: "counts.tsv", sha256: SHA, rows: 3, cols: 2 }],
      artifacts: [{ name: "deg.tsv", sha256: SHA, bytes: 10, mediaType: "text/tab-separated-values" }],
      metrics: { n: 3 },
    });
    assert.equal(built.version, RUN_MANIFEST_VERSION);
    assert.deepEqual(Object.keys(built).sort(), ["artifacts", "engine", "inputs", "metrics", "narrative", "version"]);
    assert.deepEqual(assertManifestConsistent(built), []);
  });

  it("turns a stated-but-unmeasured number into a consistency issue, not a thrown error", () => {
    const built = buildManifest({
      engine: { name: "DESeq2", version: "1.42.0" },
      inputs: [{ name: "counts.tsv", sha256: SHA, rows: 3, cols: 2 }],
      metrics: { n: 3, p_value: 0.3565 },
      narrativeText: "共 n = 2 个样本，p_value: 0.3515。",
    });
    const problems = assertManifestConsistent(built).join("\n");
    assert.match(problems, /narrative\.claims\.n=2 与指标 3 不一致/);
    assert.match(problems, /narrative\.claims\.p_value=0\.3515 与指标 0\.3565 不一致/);
  });

  it("flags two different values for one key and a row/column count that disagrees with the profile", () => {
    const problems = assertManifestConsistent(
      manifest({
        inputs: [{ name: "counts.tsv", sha256: SHA, rows: 3, cols: 2, profile: { rows: 4, cols: 2 } }],
        narrative: { claims: [{ key: "n", value: 2 }, { key: "N", value: 3 }] },
      }),
    ).join("\n");
    assert.match(problems, /inputs\[0\]\.rows=3 与 profile\.rows=4 不一致/);
    assert.match(problems, /narrative\.claims 的 n 出现了不同数值/);
  });

  it("is silent when the body agrees with the metrics", () => {
    const built = buildManifest({
      engine: { name: "DESeq2", version: "1.42.0" },
      inputs: [{ name: "counts.tsv", sha256: SHA, rows: 3, cols: 2, profile: { rows: 3, cols: 2 } }],
      metrics: { n: 3, p_value: 0.3565 },
      narrativeText: "n = 3，p_value = 0.3565。",
    });
    assert.deepEqual(assertManifestConsistent(built), []);
  });
});
