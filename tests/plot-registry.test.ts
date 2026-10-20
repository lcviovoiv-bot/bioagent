import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertPipelineSubmittable } from "@/lib/pipelines/catalog";
import { PLOT_KINDS } from "@/lib/plot/captions";
import {
  PANEL_KINDS,
  UnsupportedPlotKindError,
  acceptedPlotKinds,
  plotSpecsFor,
  resolvePlotKind,
} from "@/lib/plot/registry";

describe("plot registry", () => {
  it("defaults to the pipeline's own default kind", () => {
    assert.equal(resolvePlotKind("plot-agent-v1", undefined), "volcano");
    assert.equal(resolvePlotKind("plot-pro-v1", ""), "panel");
  });

  it("rejects kinds the pipeline cannot draw instead of redrawing them", () => {
    assert.throws(() => resolvePlotKind("plot-agent-v1", "not_a_registered_kind"), UnsupportedPlotKindError);
    assert.throws(() => resolvePlotKind("plot-pro-v1", "mol3d"), /不会计费/);
    assert.throws(() => resolvePlotKind("plot-pro-v1", "umap"), UnsupportedPlotKindError);
  });

  it("gives every accepted non-panel plot-pro kind an engine template", () => {
    for (const kind of acceptedPlotKinds("plot-pro-v1")) {
      if (kind === "panel") continue;
      const [spec] = plotSpecsFor("plot-pro-v1", kind);
      assert.equal(spec.kind, kind);
      assert.ok(spec.template);
    }
    // plot-agent-v1 kinds are drawn by the local SVG family engine, so the
    // plan-time gate just requires them to be registered in captions.
    for (const kind of acceptedPlotKinds("plot-agent-v1")) {
      assert.ok((PLOT_KINDS as readonly string[]).includes(kind), kind);
    }
  });

  it("expands panel into the documented figure list", () => {
    assert.deepEqual(
      plotSpecsFor("plot-pro-v1", "panel").map((s) => s.kind),
      [...PANEL_KINDS],
    );
  });

  it("passes non-plot pipelines through untouched", () => {
    assert.equal(resolvePlotKind("enrichment-v1", "anything"), "anything");
  });
});

describe("submit gate", () => {
  it("refuses an unsupported plot kind before any credit is frozen", () => {
    assert.throws(() => assertPipelineSubmittable("plot-agent-v1", { kind: "not_a_registered_kind" }), UnsupportedPlotKindError);
    assert.throws(() => assertPipelineSubmittable("plot-pro-v1", { kind: "manhattan" }), /不支持图种/);
  });

  it("accepts the supported kinds and an empty kind", () => {
    assert.equal(assertPipelineSubmittable("plot-agent-v1", { kind: "pca" }).id, "plot-agent-v1");
    assert.equal(assertPipelineSubmittable("plot-pro-v1", { kind: "survival" }).id, "plot-pro-v1");
    assert.equal(assertPipelineSubmittable("plot-agent-v1", {}).id, "plot-agent-v1");
    assert.equal(assertPipelineSubmittable("plot-agent-v1", null).id, "plot-agent-v1");
  });
});
