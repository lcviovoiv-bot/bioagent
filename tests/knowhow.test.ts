import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatCitations, loadKnowHowDocs, searchKnowHow } from "../src/lib/agent/knowhow";

describe("knowhow corpus", () => {
  it("loads markdown docs from data/knowledge", () => {
    const docs = loadKnowHowDocs(true);
    const ids = docs.map((d) => d.id).sort();
    assert.deepEqual(ids, [
      "compliance-human-genetics",
      "qc-standards",
      "report-checklist",
      "species-defaults",
    ]);
  });

  it("retrieves QC / DEG guidance for bulk RNA-seq queries", () => {
    const hits = searchKnowHow("帮我做 bulk RNA-seq 差异分析 padj", 2);
    assert.ok(hits.length >= 1);
    assert.equal(hits[0]?.id, "qc-standards");
    assert.match(formatCitations(hits), /Bulk RNA-Seq 质控标准/);
  });

  it("retrieves compliance guidance for human WGS refusals", () => {
    const hits = searchKnowHow("人类全基因组重测序 合规 WGS", 2);
    assert.ok(hits.some((h) => h.id === "compliance-human-genetics"));
  });

  it("retrieves species defaults for mouse / arabidopsis phrasing", () => {
    const mouse = searchKnowHow("小鼠 RNA-seq 差异分析", 2);
    assert.ok(mouse.some((h) => h.id === "species-defaults"));
    const plant = searchKnowHow("拟南芥 转录组", 2);
    assert.ok(plant.some((h) => h.id === "species-defaults"));
  });

  it("retrieves report checklist for volcano / 交付 phrasing", () => {
    const hits = searchKnowHow("画一张火山图 报告 checklist", 2);
    assert.ok(hits.some((h) => h.id === "report-checklist" || h.id === "qc-standards"));
  });
});
