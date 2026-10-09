import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_WORKBENCH_MODE,
  isWorkbenchMode,
  parseWorkbenchMode,
  WORKBENCH_MODE_LABELS,
  WORKBENCH_MODES,
} from "../src/lib/workbench/mode";
import { hubHierarchyParams } from "../src/lib/pipelines/hub-hierarchy";
import { usesStepOrchestration } from "../src/lib/workflow/stages";

describe("workbench mode", () => {
  it("parses explore / orchestrate / catalog and 分析 alias", () => {
    assert.equal(parseWorkbenchMode("explore"), "explore");
    assert.equal(parseWorkbenchMode("编排"), "orchestrate");
    assert.equal(parseWorkbenchMode("分析"), "orchestrate");
    assert.equal(parseWorkbenchMode("目录"), "catalog");
    assert.equal(parseWorkbenchMode("nope"), null);
    assert.equal(DEFAULT_WORKBENCH_MODE, "orchestrate");
    assert.equal(WORKBENCH_MODE_LABELS.orchestrate, "分析");
    assert.ok(WORKBENCH_MODES.every(isWorkbenchMode));
  });
});

describe("hub hierarchy (spatial → st)", () => {
  it("annotates st-agent with parent spatial-agent", () => {
    const h = hubHierarchyParams("st-agent-v1");
    assert.equal(h.parentSku, "spatial-agent-v1");
    assert.equal(h.delegateSku, "st-agent-v1");
    assert.match(String(h.gatewayDelegateNote), /尚未全接线/);
  });

  it("annotates spatial-agent umbrella without forcing delegate", () => {
    const h = hubHierarchyParams("spatial-agent-v1");
    assert.equal(h.parentSku, "spatial-agent-v1");
    assert.equal(h.delegateSku, undefined);
  });

  it("leaves unrelated SKUs alone", () => {
    assert.deepEqual(hubHierarchyParams("plot-agent-v1"), {});
  });
});

describe("orchestration SKUs", () => {
  it("includes spatial and st agents", () => {
    assert.equal(usesStepOrchestration("spatial-agent-v1"), true);
    assert.equal(usesStepOrchestration("st-agent-v1"), false);
    assert.equal(usesStepOrchestration("tme-immune-v1"), true);
    assert.equal(usesStepOrchestration("plot-agent-v1"), false);
  });
});
