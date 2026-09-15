import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  COMING_SOON,
  ComplianceBlockedError,
  HUMAN_WGS_MESSAGE,
  PIPELINES,
  assertPipelineSubmittable,
  getPipeline,
  isHumanGeneticBlocked,
  pipelinePriceFen,
} from "../src/lib/pipelines/catalog";
import { matchPipelineIntent } from "../src/lib/pipelines/intents";

const LIVE_IDS = [
  "plot-agent-v1",
  "bulk-rnaseq-v1",
  "scrna-seq-v1",
  "enrichment-v1",
  "plot-pro-v1",
  "chipseq-v1",
  "atac-bulk-v1",
  "mirna-seq-v1",
  "bulk-rnaseq-fastq-v1",
  "spatial-tx-v1",
  "scatac-multiome-v1",
  "trajectory-v1",
  "cell-comm-v1",
  "tcr-bcr-v1",
  "wes-v1",
  "wgs-v1",
  "metagenome-v1",
  "hic-v1",
  "methylation-v1",
  "sandbox-96",
  "perturb-seq-v1",
  "proteomics-v1",
  "structure-query-v1",
  "multiomics-grn-v1",
  "gwas-v1",
  "tumor-mut-pack-v1",
  "longread-v1",
];

describe("pipeline catalog", () => {
  it("exports live ids with requiresTianhe and integer fen prices", () => {
    const ids = PIPELINES.map((p) => p.id);
    for (const id of LIVE_IDS) assert.ok(ids.includes(id), `missing ${id}`);
    for (const p of PIPELINES) {
      assert.ok(["tianhe", "local", "hybrid"].includes(p.requiresTianhe), p.id);
      assert.ok(Number.isInteger(p.priceFen) && p.priceFen > 0, p.id);
      assert.ok(p.priceCopy.includes("¥") || p.priceCopy.includes("积分"), p.id);
      assert.ok(p.name.length > 1, p.id);
    }
    assert.equal(PIPELINES.find((p) => p.id === "plot-agent-v1")?.priceFen, 40);
    assert.equal(PIPELINES.find((p) => p.id === "bulk-rnaseq-v1")?.priceFen, 600);
  });

  it("does not double-list coming-soon vs live", () => {
    const live = new Set(PIPELINES.map((p) => p.id));
    for (const p of COMING_SOON) assert.equal(live.has(p.id), false);
  });

  it("getPipeline rejects unknown and coming-soon ids", () => {
    assert.equal(getPipeline("enrichment-v1").id, "enrichment-v1");
    assert.throws(() => getPipeline("not-a-pipeline"), /unknown pipeline/);
    assert.throws(() => getPipeline("sandbox-96-coming"), /unknown pipeline/);
  });

  it("pipelinePriceFen uses sample and hour modes", () => {
    assert.equal(pipelinePriceFen("enrichment-v1", 9), 150);
    assert.equal(pipelinePriceFen("scrna-seq-v1", 3), 6000);
    assert.equal(pipelinePriceFen("sandbox-96", 1, 7200), 4000);
  });

  it("blocks human WGS/WES submit and allows mouse WGS", () => {
    assert.equal(isHumanGeneticBlocked("wgs-v1", { species: "human" }), true);
    assert.equal(isHumanGeneticBlocked("wgs-v1", { species: "mouse" }), false);
    assert.equal(isHumanGeneticBlocked("enrichment-v1", { species: "human" }), false);
    assert.throws(
      () => assertPipelineSubmittable("wgs-v1", { species: "human" }),
      (e: unknown) => e instanceof ComplianceBlockedError && String(e.message).includes("合规"),
    );
    assert.equal(assertPipelineSubmittable("wgs-v1", { species: "mouse" }).id, "wgs-v1");
    assert.equal(assertPipelineSubmittable("enrichment-v1").id, "enrichment-v1");
    assert.match(HUMAN_WGS_MESSAGE, /人类遗传资源/);
  });
});

describe("pipeline intents", () => {
  it("does not route scRNA to bulk", () => {
    assert.equal(matchPipelineIntent("做单细胞 RNA-Seq")?.pipelineId, "scrna-seq-v1");
    assert.equal(matchPipelineIntent("帮我跑 scrna 聚类")?.pipelineId, "scrna-seq-v1");
    assert.equal(matchPipelineIntent("帮我做 bulk RNA-seq 差异分析")?.pipelineId, "bulk-rnaseq-v1");
    assert.equal(matchPipelineIntent("空间转录组 visium")?.pipelineId, "spatial-tx-v1");
  });

  it("routes enrichment, plot, and WGS species", () => {
    assert.equal(matchPipelineIntent("GO/KEGG 富集")?.pipelineId, "enrichment-v1");
    assert.equal(matchPipelineIntent("画一张火山图")?.pipelineId, "plot-agent-v1");
    assert.equal(matchPipelineIntent("人源 WGS 重测序")?.pipelineId, "wgs-v1");
    assert.equal(matchPipelineIntent("人源 WGS 重测序")?.params.species, "human");
    assert.equal(matchPipelineIntent("小鼠全基因组重测序")?.params.species, "mouse");
  });
});
