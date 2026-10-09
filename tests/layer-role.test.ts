import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decomposeQuery } from "../src/lib/agent/decompose-query";
import { selectPipelineFromQuery } from "../src/lib/agent/retrieve";
import { matchPipelineIntent } from "../src/lib/pipelines/intents";
import {
  ANNOTATION_LAYERS,
  FI_ALIAS_TO_SKU,
  GPU_TIERS,
  LAYER_ROLES,
  layerRoleCounts,
  layerRoleOfAlias,
  gpuTierCounts,
  gpuTierOfAlias,
  isAtomicSku,
} from "../src/lib/pipelines/analysis-chain";
import { getPipeline } from "../src/lib/pipelines/catalog";
import {
  assertExternalDepsConfigured,
  externalDepBadges,
} from "../src/lib/pipelines/external-deps";

const LUNG_QUERY =
  "帮我分析肺癌空间单细胞数据，找出免疫抑制微环境并寻找潜在生物标志物";

describe("layerRole catalog metadata", () => {
  it("tags all 39 OpenClaw aliases with layerRole", () => {
    assert.equal(FI_ALIAS_TO_SKU.length, 39);
    for (const row of FI_ALIAS_TO_SKU) {
      assert.ok(LAYER_ROLES.includes(row.layerRole), row.alias);
      assert.ok(GPU_TIERS.includes(row.gpuTier), row.alias);
    }
  });

  it("layerRole counts match confirmed baseline", () => {
    const c = layerRoleCounts();
    assert.equal(c.orchestrator, 8);
    assert.equal(c.workflow, 8);
    assert.equal(c.specialist, 3);
    assert.equal(c.atomic, 20);
    assert.equal(c.orchestrator + c.workflow + c.atomic + c.specialist, 39);
  });

  it("TCR immune repertoire is atomic not orchestrator", () => {
    assert.equal(
      layerRoleOfAlias("openclaw-tooluniverse-immune-repertoire-analysis"),
      "atomic",
    );
    assert.equal(gpuTierOfAlias("openclaw-tooluniverse-immune-repertoire-analysis"), "cpu_ok");
  });

  it("TU single-cell and spatial are orchestrators", () => {
    assert.equal(layerRoleOfAlias("openclaw-tooluniverse-single-cell"), "orchestrator");
    assert.equal(layerRoleOfAlias("openclaw-tooluniverse-spatial-transcriptomics"), "orchestrator");
  });

  it("bulk-bridge aliases are workflow; spatial-deconv is atomic", () => {
    assert.equal(layerRoleOfAlias("openclaw-bulk-to-single-deconvolution"), "workflow");
    assert.equal(layerRoleOfAlias("openclaw-bulk-trajblend-interpolation"), "workflow");
    assert.equal(layerRoleOfAlias("openclaw-spatial-deconvolution"), "atomic");
  });

  it("FM annotators are gpu_required specialists", () => {
    assert.equal(layerRoleOfAlias("openclaw-scfoundation-model-agent"), "specialist");
    assert.equal(gpuTierOfAlias("openclaw-scfoundation-model-agent"), "gpu_required");
    assert.equal(gpuTierOfAlias("openclaw-universal-single-cell-annotator"), "gpu_required");
  });

  it("annotation triad has distinct layerRole and install SKUs", () => {
    assert.deepEqual(
      ANNOTATION_LAYERS.map((l) => l.layerRole),
      ["atomic", "orchestrator", "specialist"],
    );
    assert.equal(new Set(ANNOTATION_LAYERS.map((l) => l.id)).size, 3);
    const anno = getPipeline("sc-annotation-v1");
    assert.deepEqual(anno.runtimeEnv, ["sc-base", "sc-r"]);
    assert.equal(getPipeline("sc-foundation-v1").gpuTier, "gpu_required");
  });

  it("pipeline catalog inherits layerRole and gpuTier", () => {
    assert.equal(getPipeline("tme-immune-v1").layerRole, "orchestrator");
    assert.equal(getPipeline("spatial-stats-v1").layerRole, "atomic");
    assert.equal(getPipeline("sc-foundation-v1").gpuTier, "gpu_required");
  });

  it("gpu tier counts on 39 aliases", () => {
    const g = gpuTierCounts();
    assert.equal(g.gpu_required, 2);
    assert.ok(g.gpu_helpful >= 10);
    assert.ok(g.cpu_ok >= 15);
    assert.equal(g.cpu_ok + g.gpu_helpful + g.gpu_required, 39);
  });
});

describe("retrieve layerRole gates", () => {
  it("lung TME query chains with tme-immune primary not atomic", () => {
    const d = decomposeQuery(LUNG_QUERY);
    assert.equal(d.mode, "chain");
    assert.equal(d.primarySku, "tme-immune-v1");
    assert.equal(isAtomicSku(d.primarySku!), false);
    assert.ok(d.steps!.every((s) => s.layerRole));
  });

  it("selectPipelineFromQuery does not return atomic as primary for lung TME", () => {
    const hit = selectPipelineFromQuery(LUNG_QUERY);
    if (hit) assert.equal(isAtomicSku(hit.pipelineId), false);
    const d = decomposeQuery(LUNG_QUERY);
    assert.notEqual(d.primarySku, "spatial-stats-v1");
    assert.notEqual(d.primarySku, "tcr-bcr-v1");
  });

  it("clearly atomic Moran query may select spatial-stats-v1", () => {
    const hit = selectPipelineFromQuery("算 Moran's I 空间自相关");
    assert.equal(hit?.pipelineId, "spatial-stats-v1");
  });
});

describe("external dependency profiles", () => {
  it("biomni alias requires api_key and sandbox", () => {
    const row = FI_ALIAS_TO_SKU.find((a) => a.alias === "openclaw-biomni")!;
    assert.ok(row.externalDeps.includes("api_key"));
    assert.ok(row.externalDeps.includes("sandbox"));
    assert.ok(row.externalDeps.includes("model_download"));
  });

  it("sc-annotation does not require model_download or api_key", () => {
    assert.equal(getPipeline("sc-annotation-v1").externalDeps?.includes("model_download"), false);
    assert.equal(getPipeline("sc-annotation-v1").externalDeps?.includes("api_key"), false);
    assert.equal(getPipeline("spatial-stats-v1").externalDeps?.includes("api_key"), false);
  });

  it("literature search is public_api", () => {
    const deps = getPipeline("literature-search-v1").externalDeps;
    assert.ok(deps?.includes("public_api"));
  });

  it("tme and bulk-bridge include external_db", () => {
    assert.ok(getPipeline("tme-immune-v1").externalDeps?.includes("external_db"));
    assert.ok(getPipeline("bulk-bridge-v1").externalDeps?.includes("external_db"));
  });

  it("assertExternalDepsConfigured blocks missing api key", () => {
    const prev = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.LLM_API_KEY;
    assert.throws(
      () => assertExternalDepsConfigured("biogenius-v1", ["api_key"]),
      /LLM API Key/,
    );
    if (prev) process.env.DEEPSEEK_API_KEY = prev;
  });
});

describe("deconvolution fork", () => {
  it("bulk2single never routes to spatial-deconv", () => {
    const hit = matchPipelineIntent("bulk2single 反卷积");
    assert.equal(hit?.pipelineId, "bulk-bridge-v1");
    assert.equal(hit?.params.mode, "deconv");
  });

  it("RCTD never routes to bulk-bridge", () => {
    const hit = matchPipelineIntent("RCTD spot 反卷积");
    assert.equal(hit?.pipelineId, "spatial-deconv-v1");
    assert.equal(hit?.params.mode, "deconv");
  });

  it("trajblend stays on bulk-bridge", () => {
    const hit = matchPipelineIntent("BulkTrajBlend 轨迹插值");
    assert.equal(hit?.pipelineId, "bulk-bridge-v1");
    assert.equal(hit?.params.mode, "trajblend");
  });

  it("single2spatial mapping stays spatial-deconv mode=mapping", () => {
    const hit = matchPipelineIntent("single2spatial 映射到空间");
    assert.equal(hit?.pipelineId, "spatial-deconv-v1");
    assert.equal(hit?.params.mode, "mapping");
  });
});
