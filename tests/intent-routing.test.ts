import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { selectPipelineFromQuery } from "../src/lib/agent/retrieve";
import { matchPipelineIntent } from "../src/lib/pipelines/intents";
import { PIPELINE_PARENT_HUB } from "../src/lib/pipelines/catalog";
import {
  isScCellPhoneQuery,
  isSpatialCommQuery,
  spatialDeconvMode,
} from "../src/lib/agent/routing-hints";

/**
 * Intent routing regressions that used to live in chain-decompose.test.ts.
 * Chain templates and query decomposition were retired in S7: a goal now goes
 * to A1, which plans its own tool sequence. These assertions only cover the
 * single-SKU retriever/intent table, which still backs the entry SKU hint.
 */
describe("single-SKU retrieval", () => {
  it("a simple volcano plot resolves to plot-agent-v1", () => {
    const hit = selectPipelineFromQuery("画火山图");
    assert.equal(hit?.pipelineId, "plot-agent-v1");
  });

  it("single-assay RCTD resolves to spatial-deconv-v1 mode=deconv", () => {
    const hit = selectPipelineFromQuery("空间反卷积 RCTD");
    assert.equal(hit?.pipelineId, "spatial-deconv-v1");
    assert.equal(hit?.params.mode, "deconv");
  });

  it("mapping intent resolves to spatial-deconv mode=mapping", () => {
    const hit = matchPipelineIntent("single2spatial 映射到空间");
    assert.equal(hit?.pipelineId, "spatial-deconv-v1");
    assert.equal(hit?.params.mode, "mapping");
  });

  it("Visium resolves to st-agent-v1 with its parent hub", () => {
    const hit = matchPipelineIntent("Visium 空间转录组分析");
    assert.equal(hit?.pipelineId, "st-agent-v1");
    assert.equal(hit?.params.parentHub, "spatial-agent-v1");
    assert.equal(PIPELINE_PARENT_HUB["st-agent-v1"], "spatial-agent-v1");
  });

  it("a mechanism hypothesis resolves to spatial-agent-v1", () => {
    const hit = matchPipelineIntent("为什么巨噬细胞在肿瘤边界？空间机制假说");
    assert.equal(hit?.pipelineId, "spatial-agent-v1");
    assert.equal(hit?.params.hypothesisSynthesis, true);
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
});
