import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildAllowance,
  extractNumbers,
  factsFromDataReport,
  guard,
  STRUCTURAL_MAX,
  type Fact,
} from "../src/lib/agent/grounding";
import type { FileProfile } from "../src/lib/data/profile";

const f = (label: string, value: number): Fact => ({ label, value });

describe("grounding / extractNumbers", () => {
  it("reads plain, comma-grouped and decimal numbers", () => {
    assert.deepEqual(
      extractNumbers("共 63677 行").map((h) => h.value),
      [63677],
    );
    assert.deepEqual(
      extractNumbers("共 63,677 行").map((h) => h.value),
      [63677],
    );
    assert.deepEqual(
      extractNumbers("p = 0.05").map((h) => h.value),
      [0.05],
    );
  });

  it("applies CJK magnitude suffixes", () => {
    assert.deepEqual(
      extractNumbers("约 6.4 万").map((h) => h.value),
      [64000],
    );
    assert.deepEqual(
      extractNumbers("640 千").map((h) => h.value),
      [640000],
    );
  });

  it("ignores digits inside identifiers, so gene/sample IDs are not numbers", () => {
    // This is what keeps a reply about ENSG…/SRR…/log2FC from being rejected.
    assert.deepEqual(extractNumbers("ENSG00000000003 SRR1039508 log2FC MACS2"), []);
    assert.deepEqual(extractNumbers("gene_id 与 padj 列"), []);
  });
});

describe("grounding / guard", () => {
  it("accepts a reply whose numbers are all computed facts", () => {
    const facts = [f("rows", 5731), f("cols", 9), f("samples", 8)];
    const v = guard("该矩阵 5731 行 × 9 列，共 8 个样本。", facts);
    assert.equal(v.ok, true);
  });

  it("rejects a memorised dataset size that contradicts the computed facts", () => {
    // The reported failure mode: profiler counted 5731 rows, but the summary
    // restated a different memorised figure (63677) instead of the counted rows.
    const facts = [f("airway_rawcounts.csv.rows", 5731), f("airway_rawcounts.csv.cols", 9)];
    const v = guard("airway_rawcounts.csv 包含 63677 个基因，9 个样本。", facts);
    assert.equal(v.ok, false);
    if (v.ok) throw new Error("unreachable");
    assert.deepEqual(
      v.orphans.map((o) => o.raw),
      ["63677"],
    );
    assert.match(v.reason, /63677/);
  });

  it("accepts numbers derivable from facts (sums, differences, percentages)", () => {
    const facts = [f("samples", 8), f("ctrl", 4), f("treat", 4)];
    // 50% is ctrl/samples — an arithmetic combination, not a fabrication.
    assert.equal(guard("对照组占 50%，共 8 个样本。", facts).ok, true);
    // 12 is 8 + 4.
    assert.equal(guard("合计需要处理 12 个样本。", facts).ok, true);
  });

  it("accepts structural indices and statistical constants", () => {
    const facts = [f("rows", 5731)];
    assert.equal(guard("第 2 列之后是表达量，第 3 个文件缺失。", facts).ok, true);
    assert.equal(guard(`前 ${STRUCTURAL_MAX} 行仅用于预览。`, facts).ok, true);
    assert.equal(guard("显著性阈值取 p < 0.05。", facts).ok, true);
  });

  it("treats numbers quoted back from the user as grounded", () => {
    const facts = [f("rows", 5731)];
    // 57 is above the structural band, so it is only legal because the user said it.
    assert.equal(guard("已按你说的 57 个样本重新分组。", facts, { query: "样本数改成 57 个" }).ok, true);
    assert.equal(guard("已按你说的 57 个样本重新分组。", facts).ok, false);
  });

  it("allows rounding but not drift", () => {
    const facts = [f("rows", 63677)];
    assert.equal(guard("约 6.4 万条记录。", facts).ok, true);
    assert.equal(guard("约 7 万条记录。", facts).ok, false);
  });

  it("requires a fully-precise number to be exact", () => {
    // Five written digits buy no slack: a derived ratio near the truth cannot
    // be used as cover for an unrelated memorised figure.
    const facts = [f("rows", 63677), f("cols", 9)];
    assert.equal(guard("矩阵为 63677 × 9。", facts).ok, true);
    assert.equal(guard("矩阵为 63678 × 9。", facts).ok, false);
  });

  it("passes an empty reply and reports how much was checked", () => {
    assert.deepEqual(guard("", [f("rows", 1)]), { ok: true, checked: 0, allowed: 0 });
  });
});

describe("grounding / factsFromDataReport", () => {
  const profile = {
    name: "airway_rawcounts.csv",
    declaredKind: "counts",
    detectedKind: "counts",
    kindChanged: false,
    rows: 63677,
    cols: 9,
    headers: ["gene"],
    samples: ["a", "b"],
    groups: { ctrl: 1, treat: 1 },
    issues: [
      { level: "error", code: "x", message: "e" },
      { level: "warn", code: "y", message: "w" },
    ],
    suggestedPipeline: "bulk-rnaseq-v1",
    summary: "s",
  } as unknown as FileProfile;

  it("collects only what the profiler counted", () => {
    const facts = factsFromDataReport({ profiles: [profile], crossIssues: [], readyFor: [] });
    const map = Object.fromEntries(facts.map((x) => [x.label, x.value]));
    assert.equal(map["airway_rawcounts.csv.rows"], 63677);
    assert.equal(map["airway_rawcounts.csv.cols"], 9);
    assert.equal(map["airway_rawcounts.csv.samples"], 2);
    assert.equal(map["airway_rawcounts.csv.errors"], 1);
    assert.equal(map["airway_rawcounts.csv.warns"], 1);
    assert.equal(map["files"], 1);
  });

  it("produces an allowance that admits the profiler's own numbers", () => {
    const facts = factsFromDataReport({ profiles: [profile], crossIssues: [], readyFor: [] });
    assert.equal(guard("63677 行、9 列、2 个样本。", facts).ok, true);
    assert.equal(guard("2 万个基因。", facts).ok, false);
    assert.ok(buildAllowance(facts).size > facts.length);
  });
});
