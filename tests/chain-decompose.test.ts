import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LUNG_CANCER_TME_DEMO_STEPS, CHAIN_TEMPLATES } from "../src/lib/agent/chain-templates";
import { decomposeQuery } from "../src/lib/agent/decompose-query";

const LUNG_QUERY =
  "帮我分析肺癌空间单细胞数据，找出免疫抑制微环境并寻找潜在生物标志物";

describe("decomposeQuery", () => {
  it("lung spatial TME query → multi-step chain with spatial-stats and tme hubs", () => {
    const d = decomposeQuery(LUNG_QUERY);
    assert.equal(d.mode, "chain");
    assert.equal(d.templateId, "lung-cancer-tme-demo");
    assert.equal(d.primarySku, "tme-immune-v1");
    assert.ok(d.steps && d.steps.length >= 8);

    const skus = d.steps!.map((s) => s.sku);
    assert.ok(skus.includes("spatial-stats-v1"));
    assert.ok(skus.includes("tme-immune-v1"));
    assert.ok(skus.includes("spatial-deconv-v1"));
    assert.ok(skus.includes("sc-annotation-v1"));

    for (const step of d.steps!) {
      assert.ok(!step.sku.startsWith("openclaw-"), `sku must not be openclaw product id: ${step.sku}`);
      if (step.fiDir) {
        assert.ok(!step.fiDir.startsWith("openclaw-"), `fiDir must be public FI dir: ${step.fiDir}`);
      }
    }
  });

  it("simple volcano plot → single-hub plot-agent-v1", () => {
    const d = decomposeQuery("画火山图");
    assert.equal(d.mode, "single-hub");
    assert.equal(d.retrieved?.pipelineId, "plot-agent-v1");
  });

  it("explicit draw intent stays plot even with weak bulk overlap", () => {
    const d = decomposeQuery("画一张火山图");
    assert.equal(d.mode, "single-hub");
    assert.equal(d.retrieved?.pipelineId, "plot-agent-v1");
  });

  it("single-assay spatial deconv stays single-hub", () => {
    const d = decomposeQuery("空间反卷积 RCTD");
    assert.equal(d.mode, "single-hub");
    assert.equal(d.retrieved?.pipelineId, "spatial-deconv-v1");
  });

  it("chain templates have no openclaw-* SKUs", () => {
    for (const template of CHAIN_TEMPLATES) {
      for (const step of template.steps) {
        assert.ok(!step.sku.startsWith("openclaw-"), `${template.id}: ${step.sku}`);
      }
    }
  });

  it("lung demo template covers user narrative order", () => {
    const labels = LUNG_CANCER_TME_DEMO_STEPS.map((s) => s.label);
    assert.ok(labels.some((l) => /数据导入|导入/.test(l)));
    assert.ok(labels.some((l) => /质控|预处理/.test(l)));
    assert.ok(labels.some((l) => /反卷积/.test(l)));
    assert.ok(labels.some((l) => /标志物/.test(l)));
    assert.ok(labels.some((l) => /可视化/.test(l)));
  });
});
