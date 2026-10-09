import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { billingRowsFromCatalog, catalogBillingDrift } from "../src/lib/pipelines/catalog-drift";
import {
  BIOMNI_DOMAINS,
  COMING_SOON,
  PIPELINE_DOMAIN,
  PIPELINES,
  assertPipelineSubmittable,
  catalogListItems,
  creditsCopy,
  getPipeline,
  groupCatalogItemsByDomain,
  pipelineDomain,
  pipelinePriceFen,
  pipelinesByBiomniDomain,
} from "../src/lib/pipelines/catalog";
import { matchPipelineIntent } from "../src/lib/pipelines/intents";
import { isHeavyTianheRunner, isServerRealRunner } from "../src/lib/pipelines/real/ids";
import { UPSTREAM_PROJECT_IDS } from "../src/lib/pipelines/upstream-projects";
import { INDEPENDENT_PROJECT_IDS } from "../src/lib/pipelines/independent-projects";
import {
  ANNOTATION_LAYERS,
  ARCHITECTURE_ROLES,
  CHAIN_HUBS,
  CHAIN_LAYERS,
  EXISTING_SKU_RUNTIME,
  FI_ALIAS_TO_SKU,
  NEW_CHAIN_SKU_IDS,
  OPENCLAW_39_COVERAGE,
  SIBLING_DEPLOY_ROOT,
  SPATIAL_PIPELINE_ORDER,
  coverageCounts,
} from "../src/lib/pipelines/analysis-chain";
import {
  BIOMASTER_PROPRIETARY_COUNT,
  BIOMASTER_SHIPPED_COUNT,
  BIOMASTER_SKILL_COUNT,
  BIOMNI_TOOL_COUNT,
  BIOMNI_TOOLS,
  BIOMASTER_SKILLS,
  UPSTREAM_ENTRIES,
} from "../src/lib/pipelines/upstream-map";

const LIVE_IDS = [
  "plot-agent-v1",
  "biogenius-v1",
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
      assert.ok(p.priceCopy.includes("积分"), p.id);
      assert.equal(p.priceCopy.includes("¥"), false, p.id);
      assert.ok(p.name.length > 1, p.id);
    }
    assert.equal(PIPELINES.find((p) => p.id === "plot-agent-v1")?.priceFen, 40);
    assert.equal(PIPELINES.find((p) => p.id === "bulk-rnaseq-v1")?.priceFen, 600);
    assert.equal(PIPELINES.find((p) => p.id === "biogenius-v1")?.priceFen, 800);
    assert.equal(PIPELINES.find((p) => p.id === "biogenius-v1")?.priceMode, "per_run");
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

  it("Go catalog snapshot matches billing fields", () => {
    const raw = readFileSync(new URL("../control/internal/catalog/skus.json", import.meta.url), "utf8");
    const errors = catalogBillingDrift(JSON.parse(raw));
    assert.deepEqual(errors, [], errors.join("\n"));
    assert.equal(billingRowsFromCatalog().length, PIPELINES.length);
  });

  it("catalog drift reporter names the billing field that moved", () => {
    const rows = billingRowsFromCatalog().map((row) => ({ ...row }));
    rows[0] = { ...rows[0], priceFen: Number(rows[0].priceFen) + 1 };
    const errors = catalogBillingDrift(rows);
    assert.match(errors.join("\n"), /priceFen/);
    assert.match(catalogBillingDrift({}).join("\n"), /JSON array/);
  });

  it("maps every live pipeline 1:1 onto Biomni's 22 domains", () => {
    assert.deepEqual([...BIOMNI_DOMAINS], [
      "literature",
      "biochemistry",
      "bioimaging",
      "bioengineering",
      "biophysics",
      "glycoengineering",
      "cancer_biology",
      "cell_biology",
      "molecular_biology",
      "genetics",
      "genomics",
      "immunology",
      "microbiology",
      "pathology",
      "pharmacology",
      "physiology",
      "synthetic_biology",
      "systems_biology",
      "support_tools",
      "database",
      "lab_automation",
      "protocols",
    ]);
    assert.equal(BIOMNI_DOMAINS.length, 22);
    const ids = PIPELINES.map((p) => p.id).sort();
    assert.deepEqual(Object.keys(PIPELINE_DOMAIN).sort(), ids);
    for (const p of PIPELINES) {
      assert.equal(p.domain, PIPELINE_DOMAIN[p.id], p.id);
      assert.equal(pipelineDomain(p.id), p.domain, p.id);
      assert.ok((BIOMNI_DOMAINS as readonly string[]).includes(p.domain), p.id);
    }
    assert.equal(pipelineDomain("scrna-seq-v1"), "genomics");
    assert.equal(pipelineDomain("chipseq-v1"), "genomics");
    assert.equal(pipelineDomain("wgs-v1"), "genetics");
    assert.equal(pipelineDomain("tcr-bcr-v1"), "immunology");
    assert.equal(pipelineDomain("metagenome-v1"), "microbiology");
    assert.equal(pipelineDomain("plot-agent-v1"), "support_tools");
    assert.equal(pipelineDomain("biogenius-v1"), "support_tools");
    assert.equal(pipelineDomain("sandbox-96"), "lab_automation");
    const grouped = pipelinesByBiomniDomain();
    assert.deepEqual(
      grouped.map((g) => g.domain),
      [...BIOMNI_DOMAINS],
    );
    assert.equal(
      grouped.reduce((n, g) => n + g.items.length, 0),
      PIPELINES.length,
    );
    const chatGroups = groupCatalogItemsByDomain(catalogListItems());
    assert.ok(chatGroups.every((g) => g.items.length > 0));
    assert.equal(chatGroups.length, BIOMNI_DOMAINS.length);
    assert.equal(
      chatGroups.reduce((n, g) => n + g.items.length, 0),
      PIPELINES.length,
    );
    for (const id of UPSTREAM_PROJECT_IDS) {
      assert.ok(ids.includes(id), `missing upstream project ${id}`);
      if (!isServerRealRunner(id)) assert.notEqual(getPipeline(id).requiresTianhe, "tianhe", id);
    }
    for (const id of INDEPENDENT_PROJECT_IDS) {
      assert.ok(ids.includes(id), `missing chain project ${id}`);
      if (!isHeavyTianheRunner(id)) assert.notEqual(getPipeline(id).requiresTianhe, "tianhe", id);
      assert.equal(id.startsWith("openclaw-"), false, id);
    }
    assert.equal(INDEPENDENT_PROJECT_IDS.length, NEW_CHAIN_SKU_IDS.length);
    assert.equal(PIPELINES.map((p) => p.id).length, new Set(PIPELINES.map((p) => p.id)).size);
  });

  it("maps every Biomni tool and BioMaster skill onto Biomni domains", () => {
    assert.equal(BIOMNI_TOOL_COUNT, 224);
    assert.equal(BIOMASTER_SKILL_COUNT, 185);
    assert.equal(BIOMASTER_PROPRIETARY_COUNT, 39);
    assert.equal(BIOMASTER_SHIPPED_COUNT, 146);
    const live = new Set(PIPELINES.map((p) => p.id));
    for (const e of UPSTREAM_ENTRIES) {
      assert.ok((BIOMNI_DOMAINS as readonly string[]).includes(e.domain), e.id);
      assert.ok(live.has(e.pipelineId), `${e.id} -> ${e.pipelineId}`);
    }
    assert.equal(BIOMNI_TOOLS.length, 224);
    assert.equal(BIOMASTER_SKILLS.filter((s) => s.id.startsWith("openclaw-")).every((s) => s.proprietary && !s.shipped), true);
    assert.equal(PIPELINES.some((p) => p.id.startsWith("openclaw-")), false);
    assert.equal(FI_ALIAS_TO_SKU.length, 39);
    assert.equal(ARCHITECTURE_ROLES.length, 12);
    assert.deepEqual([...CHAIN_LAYERS], [
      "agent",
      "ngs",
      "bulk",
      "single_cell",
      "multiomics",
      "single_to_spatial",
      "spatial",
      "tme",
    ]);
    for (const a of FI_ALIAS_TO_SKU) {
      assert.equal(a.sku, BIOMASTER_SKILLS.find((s) => s.id === a.alias)?.pipelineId, a.alias);
      assert.ok(live.has(a.sku), a.alias);
    }
    const newIds = new Set<string>(NEW_CHAIN_SKU_IDS);
    assert.equal(FI_ALIAS_TO_SKU.filter((a) => newIds.has(a.sku)).length, 16);
    assert.equal(FI_ALIAS_TO_SKU.filter((a) => !newIds.has(a.sku)).length, 23);
    assert.equal(NEW_CHAIN_SKU_IDS.length, 13);
    for (const id of Object.values(CHAIN_HUBS)) {
      assert.ok(live.has(id), id);
    }
    for (const id of NEW_CHAIN_SKU_IDS) {
      if (!isHeavyTianheRunner(id)) assert.notEqual(getPipeline(id).requiresTianhe, "tianhe", id);
    }
  });

  it("accepts human WGS/WES and allows explicit mouse", () => {
    assert.equal(assertPipelineSubmittable("wgs-v1", { species: "human" }).id, "wgs-v1");
    assert.equal(assertPipelineSubmittable("wes-v1").id, "wes-v1");
    assert.equal(assertPipelineSubmittable("ngs-analysis-v1", { species: "human", assay: "wes" }).id, "ngs-analysis-v1");
    assert.equal(assertPipelineSubmittable("ngs-analysis-v1", { species: "mouse", assay: "rna" }).id, "ngs-analysis-v1");
    assert.equal(assertPipelineSubmittable("enrichment-v1").id, "enrichment-v1");
    assert.equal(creditsCopy(2000, "样本"), "20 积分 / 样本");
  });

  it("does not describe stub catalog as scientifically live", () => {
    const items = catalogListItems();
    const wgs = items.find((p) => p.id === "wgs-v1");
    assert.match(wgs?.description ?? "", /已呼叫的 VCF|BWA/);
    const plot = items.find((p) => p.id === "plot-agent-v1");
    assert.ok(plot?.description.includes("演示分析"));
    assert.equal(plot?.description.includes("禁网沙箱"), false);
    const fastq = items.find((p) => p.id === "bulk-rnaseq-fastq-v1");
    assert.ok(fastq?.description.includes("本地执行"));
    assert.equal(fastq?.description.includes("天河"), false);
    assert.equal(fastq?.description.includes("本期模板占位交付"), false);
    const anno = items.find((p) => p.id === "sc-annotation-v1");
    assert.ok(anno?.description.includes("CellTypist"));
    assert.match(anno?.description ?? "", /失败|不下载/);
    assert.equal(anno?.description.includes("联网"), false);
    const tme = items.find((p) => p.id === "tme-immune-v1");
    assert.ok(tme?.description.includes("Phase 6"));
    const bus = items.find((p) => p.id === "tooluniverse-bus-v1");
    assert.ok(bus?.description.includes("Scanpy"));
  });
});

describe("deploy-phase chain", () => {
  it("keeps annotation as three install units", () => {
    assert.equal(ANNOTATION_LAYERS.length, 3);
    const ids = ANNOTATION_LAYERS.map((l) => l.id);
    assert.deepEqual(ids, ["sc-annotation-v1", "sc-cellagent-v1", "sc-foundation-v1"]);
    assert.equal(new Set(ids).size, 3);
    assert.ok(getPipeline("sc-annotation-v1").networkDeps?.some((d) => /celltypist/i.test(d)));
    assert.equal(getPipeline("sc-foundation-v1").installPhase, 4);
    assert.equal(getPipeline("sc-cellagent-v1").runtimeEnv, "env-biomni");
  });

  it("fixes spatial expert order and runtime isolates", () => {
    assert.deepEqual(
      SPATIAL_PIPELINE_ORDER.map((s) => s.step),
      ["io", "preprocessing", "neighbors", "statistics", "domains", "visualization", "communication"],
    );
    assert.equal(getPipeline("spatial-deconv-v1").runtimeEnv, "spatial-r");
    assert.equal(getPipeline("ngs-analysis-v1").runtimeEnv, "ngs-cli");
    assert.equal(getPipeline("spatial-agent-v1").runtimeEnv, "env-biomni");
    assert.equal(getPipeline("tme-immune-v1").installPhase, 6);
    for (const p of PIPELINES.filter((x) => INDEPENDENT_PROJECT_IDS.includes(x.id))) {
      assert.ok(p.installPhase, p.id);
      assert.ok(p.runtimeEnv, p.id);
      if (!isHeavyTianheRunner(p.id)) assert.notEqual(p.requiresTianhe, "tianhe", p.id);
    }
    const phases = INDEPENDENT_PROJECT_IDS.map((id) => getPipeline(id).installPhase!);
    assert.equal(Math.max(...phases), 6);
    assert.equal(getPipeline("tme-immune-v1").installPhase, Math.max(...phases));
    assert.equal(SIBLING_DEPLOY_ROOT, "deploy/sc-spatial-tme");
    assert.ok(EXISTING_SKU_RUNTIME["sc-annotation-v1"].networkDeps?.[0].includes("celltypist"));
    for (const [id, meta] of Object.entries(EXISTING_SKU_RUNTIME)) {
      const p = getPipeline(id);
      assert.deepEqual(p.runtimeEnv, meta.runtimeEnv, id);
      assert.equal(p.installPhase, meta.installPhase, id);
    }
  });

  it("records FI dirs that differ from aliases", () => {
    const anno = FI_ALIAS_TO_SKU.find((a) => a.alias === "openclaw-single-annotation");
    assert.equal(anno?.fiDir, "bio-single-cell-cell-annotation");
    const neigh = FI_ALIAS_TO_SKU.find((a) => a.alias === "openclaw-spatial-neighbors");
    assert.equal(neigh?.fiDir, "bio-spatial-transcriptomics-spatial-neighbors");
    assert.equal(neigh?.sku, "spatial-neighbors-v1");
    const tu = FI_ALIAS_TO_SKU.find((a) => a.alias === "openclaw-tooluniverse-single-cell");
    assert.equal(tu?.sku, "tooluniverse-bus-v1");
  });

  it("covers all 39 proprietary aliases with status matrix", () => {
    assert.equal(OPENCLAW_39_COVERAGE.length, 39);
    assert.equal(FI_ALIAS_TO_SKU.length, 39);
    const counts = coverageCounts();
    assert.equal(counts.total, 39);
    assert.equal(counts.implemented + counts.stub + counts.deferred, 39);
    assert.equal(counts.implemented, 26);
    assert.equal(counts.stub, 11);
    assert.equal(counts.deferred, 2);
    const live = new Set(PIPELINES.map((p) => p.id));
    for (const row of OPENCLAW_39_COVERAGE) {
      assert.ok(live.has(row.sku), row.alias);
      assert.equal(row.sku.startsWith("openclaw-"), false, row.alias);
      assert.ok(row.publicBasis.length > 8, row.alias);
      const alias = FI_ALIAS_TO_SKU.find((a) => a.alias === row.alias);
      assert.equal(alias?.sku, row.sku, row.alias);
      if (row.status === "deferred") {
        assert.ok(row.deferredReason && row.deferredReason.length > 12, row.alias);
      }
    }
    assert.equal(
      OPENCLAW_39_COVERAGE.find((r) => r.alias === "openclaw-lobster-bioinformatics")?.status,
      "deferred",
    );
    assert.equal(
      OPENCLAW_39_COVERAGE.find((r) => r.alias === "openclaw-deep-visual-proteomics-agent")?.status,
      "deferred",
    );
  });
});

describe("pipeline intents", () => {
  it("does not route scRNA to bulk", () => {
    assert.equal(matchPipelineIntent("做单细胞 RNA-Seq")?.pipelineId, "scrna-seq-v1");
    assert.equal(matchPipelineIntent("帮我跑 scrna 聚类")?.pipelineId, "scrna-seq-v1");
    assert.equal(matchPipelineIntent("帮我做 bulk RNA-seq 差异分析")?.pipelineId, "bulk-rnaseq-v1");
    assert.equal(matchPipelineIntent("空间转录组 visium")?.pipelineId, "st-agent-v1");
    assert.equal(matchPipelineIntent("空间转录组 visium")?.params.parentHub, "spatial-agent-v1");
    assert.equal(matchPipelineIntent("空间组学机制假说")?.pipelineId, "spatial-agent-v1");
    assert.equal(matchPipelineIntent("空间反卷积 RCTD")?.pipelineId, "spatial-deconv-v1");
    assert.equal(matchPipelineIntent("肿瘤微环境免疫刻画")?.pipelineId, "tme-immune-v1");
    assert.equal(matchPipelineIntent("bulk 反卷积")?.pipelineId, "bulk-bridge-v1");
    assert.equal(matchPipelineIntent("scGPT 基础模型注释")?.pipelineId, "sc-foundation-v1");
    assert.equal(matchPipelineIntent("CellAgent 注释")?.pipelineId, "sc-cellagent-v1");
    assert.equal(matchPipelineIntent("空间邻域图")?.pipelineId, "spatial-neighbors-v1");
    assert.equal(matchPipelineIntent("ST 工作流 stagent")?.pipelineId, "st-agent-v1");
    assert.equal(matchPipelineIntent("跑一下 NGS 管线")?.pipelineId, "ngs-analysis-v1");
  });

  it("routes enrichment, plot, and WGS species", () => {
    assert.equal(matchPipelineIntent("GO/KEGG 富集")?.pipelineId, "enrichment-v1");
    assert.equal(matchPipelineIntent("画一张火山图")?.pipelineId, "plot-agent-v1");
    assert.equal(matchPipelineIntent("人源 WGS 重测序")?.pipelineId, "wgs-v1");
    assert.equal(matchPipelineIntent("人源 WGS 重测序")?.params.species, "human");
    assert.equal(matchPipelineIntent("小鼠全基因组重测序")?.params.species, "mouse");
    assert.equal(matchPipelineIntent("单细胞注释 CellTypist")?.pipelineId, "sc-annotation-v1");
    assert.equal(matchPipelineIntent("文献检索 pubmed")?.pipelineId, "literature-search-v1");
    assert.equal(matchPipelineIntent("ADMET 药物安全")?.pipelineId, "pharmacology-admet-v1");
  });
});
