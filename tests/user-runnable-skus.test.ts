import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  USER_RUNNABLE_PIPELINE_IDS,
  catalogListItems,
  pipelineIsBillable,
  productionComputeWired,
  userFacingPipelineId,
} from "../src/lib/pipelines/catalog";

describe("user-runnable SKUs", () => {
  it("first-class hubs remain listed and billable", () => {
    assert.deepEqual([...USER_RUNNABLE_PIPELINE_IDS].sort(), [
      "biogenius-v1",
      "bulk-rnaseq-fastq-v1",
      "bulk-rnaseq-v1",
      "plot-agent-v1",
    ]);
    for (const id of USER_RUNNABLE_PIPELINE_IDS) {
      assert.equal(productionComputeWired(id), true, id);
      assert.equal(pipelineIsBillable(id), true, id);
    }
  });

  it("catalog SKUs are locally wired and keep their own ids", () => {
    assert.equal(productionComputeWired("enrichment-v1"), true);
    assert.equal(productionComputeWired("tme-immune-v1"), true);
    assert.equal(productionComputeWired("scrna-seq-v1"), true);
    assert.equal(userFacingPipelineId("enrichment-v1"), "enrichment-v1");
    assert.equal(userFacingPipelineId("scrna-seq-v1"), "scrna-seq-v1");
    assert.equal(userFacingPipelineId("tme-immune-v1"), "tme-immune-v1");
    assert.equal(userFacingPipelineId("bulk-rnaseq-v1"), "bulk-rnaseq-v1");
  });

  it("catalog marks wired SKUs runnable without stub opt-in", () => {
    const prev = process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
    try {
      delete process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
      const items = catalogListItems();
      const plot = items.find((p) => p.id === "plot-agent-v1");
      const enrich = items.find((p) => p.id === "enrichment-v1");
      assert.equal(plot?.runnable, true);
      assert.equal(plot?.comingSoon, false);
      assert.equal(enrich?.runnable, true);
      assert.equal(enrich?.comingSoon, false);
      assert.ok(!(enrich?.priceCopy || "").includes("暂未开放"));
    } finally {
      if (prev === undefined) delete process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
      else process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION = prev;
    }
  });
});
