import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LUNG_CANCER_TME_DEMO_STEPS,
  CHAIN_TEMPLATES,
  computeChainGroups,
  spatialIoQcNormalizeSteps,
  chainStepsToBiogeniusPlan,
} from "../src/lib/agent/chain-templates";
import { decomposeQuery } from "../src/lib/agent/decompose-query";
import { matchPipelineIntent } from "../src/lib/pipelines/intents";
import {
  isScCellPhoneQuery,
  isSpatialCommQuery,
  spatialDeconvMode,
} from "../src/lib/agent/routing-hints";
import { PIPELINE_PARENT_HUB } from "../src/lib/pipelines/catalog";

const LUNG_QUERY =
  "帮我分析肺癌空间单细胞数据，找出免疫抑制微环境并寻找潜在生物标志物";

describe("decomposeQuery", () => {
  it("lung spatial TME query → multi-step chain with spatial-stats and tme hubs", () => {
    const d = decomposeQuery(LUNG_QUERY);
    assert.equal(d.mode, "chain");
    assert.equal(d.templateId, "lung-cancer-tme-demo");
    assert.equal(d.primarySku, "tme-immune-v1");
    assert.ok(d.steps && d.steps.length >= 10);

    const skus = d.steps!.map((s) => s.sku);
    assert.ok(skus.includes("spatial-stats-v1"));
    assert.ok(skus.includes("tme-immune-v1"));
    assert.ok(skus.includes("spatial-deconv-v1"));
    assert.ok(skus.includes("sc-annotation-v1"));

    assert.ok(d.chainGroups?.includes("Spatial"));
    assert.ok(d.chainGroups?.includes("TME"));

    for (const step of d.steps!) {
      assert.ok(!step.sku.startsWith("openclaw-"), `sku must not be openclaw product id: ${step.sku}`);
    }
  });

  it("lung chain shows spatial io → qc → normalize sub-steps", () => {
    const d = decomposeQuery(LUNG_QUERY);
    const spatial = d.steps!.filter((s) => s.group === "Spatial" && s.sku === "spatial-tx-v1");
    const steps = spatial.map((s) => s.spatialStep);
    assert.ok(steps.includes("io"));
    assert.ok(steps.includes("qc"));
    assert.ok(steps.includes("normalize"));
  });

  it("Visium ST query → spatial-agent umbrella with st-agent delegate", () => {
    const d = decomposeQuery("分析这个 Visium 空间转录组，找免疫浸润区");
    assert.equal(d.mode, "chain");
    assert.equal(d.delegateSku, "st-agent-v1");
    assert.equal(d.parentSku, "spatial-agent-v1");
    assert.ok(d.steps!.some((s) => s.sku === "st-agent-v1"));
  });

  it("simple volcano plot → single-hub plot-agent-v1", () => {
    const d = decomposeQuery("画火山图");
    assert.equal(d.mode, "single-hub");
    assert.equal(d.retrieved?.pipelineId, "plot-agent-v1");
  });

  it("single-assay spatial deconv RCTD → single-hub with mode=deconv", () => {
    const d = decomposeQuery("空间反卷积 RCTD");
    assert.equal(d.mode, "single-hub");
    assert.equal(d.retrieved?.pipelineId, "spatial-deconv-v1");
    assert.equal(d.retrieved?.params.mode, "deconv");
  });

  it("mapping intent → spatial-deconv mode=mapping", () => {
    const hit = matchPipelineIntent("single2spatial 映射到空间");
    assert.equal(hit?.pipelineId, "spatial-deconv-v1");
    assert.equal(hit?.params.mode, "mapping");
  });

  it("chain templates have no openclaw-* SKUs", () => {
    for (const template of CHAIN_TEMPLATES) {
      for (const step of template.steps) {
        assert.ok(!step.sku.startsWith("openclaw-"), `${template.id}: ${step.sku}`);
      }
    }
  });

  it("scrna template includes #14+#16 QC roles on same hub", () => {
    const template = CHAIN_TEMPLATES.find((t) => t.id === "scrna-only")!;
    const qc = template.steps.filter((s) => s.sku === "scrna-seq-v1" && s.qcRole);
    assert.equal(qc.length, 2);
    assert.ok(qc.some((s) => s.qcRole === "tool"));
    assert.ok(qc.some((s) => s.qcRole === "expert"));
  });
});

describe("confusion pair routing (intents.ts)", () => {
  it("CellPhoneDB → cell-comm-v1", () => {
    const hit = matchPipelineIntent("CellPhoneDB 单细胞配体受体分析");
    assert.equal(hit?.pipelineId, "cell-comm-v1");
    assert.ok(isScCellPhoneQuery("CellPhoneDB 分析"));
  });

  it("COMMOT → spatial-comm-v1", () => {
    const hit = matchPipelineIntent("COMMOT 空间细胞通讯");
    assert.equal(hit?.pipelineId, "spatial-comm-v1");
    assert.ok(isSpatialCommQuery("COMMOT 空间通讯"));
  });

  it("Bulk2Single → bulk-bridge-v1 mode=deconv", () => {
    const hit = matchPipelineIntent("bulk2single 反卷积");
    assert.equal(hit?.pipelineId, "bulk-bridge-v1");
    assert.equal(hit?.params.mode, "deconv");
  });

  it("RCTD → spatial-deconv-v1 mode=deconv", () => {
    assert.equal(spatialDeconvMode("RCTD spot 反卷积"), "deconv");
    const hit = matchPipelineIntent("RCTD 空间反卷积");
    assert.equal(hit?.pipelineId, "spatial-deconv-v1");
    assert.equal(hit?.params.mode, "deconv");
  });

  it("Visium → st-agent-v1 with parentHub", () => {
    const hit = matchPipelineIntent("Visium 空间转录组分析");
    assert.equal(hit?.pipelineId, "st-agent-v1");
    assert.equal(hit?.params.parentHub, "spatial-agent-v1");
    assert.equal(PIPELINE_PARENT_HUB["st-agent-v1"], "spatial-agent-v1");
  });

  it("hypothesis query → spatial-agent-v1", () => {
    const hit = matchPipelineIntent("为什么巨噬细胞在肿瘤边界？空间机制假说");
    assert.equal(hit?.pipelineId, "spatial-agent-v1");
    assert.equal(hit?.params.hypothesisSynthesis, true);
  });
});

describe("chain group helpers", () => {
  it("spatialIoQcNormalizeSteps has three visible sub-steps", () => {
    assert.equal(spatialIoQcNormalizeSteps().length, 3);
  });

  it("lung demo groups include Spatial and TME", () => {
    const groups = computeChainGroups(LUNG_CANCER_TME_DEMO_STEPS);
    assert.ok(groups.includes("Spatial"));
    assert.ok(groups.includes("TME"));
    assert.ok(groups.includes("Mapping"));
  });
});

describe("chainStepsToBiogeniusPlan", () => {
  it("emits output_filename for every chain step", () => {
    const plan = chainStepsToBiogeniusPlan(LUNG_CANCER_TME_DEMO_STEPS, LUNG_QUERY);
    assert.ok(plan.plan.length >= 10);
    for (const step of plan.plan) {
      assert.ok(Array.isArray(step.output_filename), `step ${step.step_number} missing output_filename`);
      assert.ok(step.output_filename.length > 0, `step ${step.step_number} has empty output_filename`);
    }
  });

  it("maps spatial-stats to spatial_autocorrelation and scrna cluster to clusters", () => {
    const lungPlan = chainStepsToBiogeniusPlan(LUNG_CANCER_TME_DEMO_STEPS, LUNG_QUERY);
    const stats = lungPlan.plan.find((s) => (s.tools as string).includes("spatial-stats-v1"));
    assert.ok(stats?.output_filename.some((f) => f.includes("spatial_autocorrelation")));

    const scrnaTemplate = CHAIN_TEMPLATES.find((t) => t.id === "scrna-only")!;
    const scrnaPlan = chainStepsToBiogeniusPlan(scrnaTemplate.steps, "单细胞分析");
    const cluster = scrnaPlan.plan.find((s) => (s.tools as string).includes("scrna-seq-v1") && s.spatial_step === "cluster");
    assert.ok(cluster?.output_filename.some((f) => f.includes("clusters")));
  });
});
