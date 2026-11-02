import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pipelinePlanMetadata } from "../src/lib/agent/plan-metadata";
import type { BioskillRecord } from "../src/lib/pipelines/bioskills";
import type { PipelineDef } from "../src/lib/pipelines/catalog";

const pipeline = {
  id: "bulk-rnaseq-v1",
  gpuTier: undefined,
  layerRole: "workflow",
  externalDeps: ["none"],
} satisfies Pick<PipelineDef, "id" | "gpuTier" | "layerRole" | "externalDeps">;

const skill = {
  id: "deseq2-normalization",
  name: "DESeq2 normalization",
  pipelineId: pipeline.id,
} satisfies Pick<BioskillRecord, "id" | "name" | "pipelineId">;

describe("pipeline plan metadata", () => {
  it("emits pipeline fields and leaves absent GPU metadata undefined", () => {
    assert.deepEqual(pipelinePlanMetadata(pipeline, []), {
      gpuTier: undefined,
      gpuHint: undefined,
      layerRole: "workflow",
      externalDeps: ["none"],
      externalDepBadges: "✓ offline",
      externalDepNote: undefined,
    });
  });

  it("preserves missing external dependencies and omits their badge", () => {
    const withoutExternalDeps = {
      id: pipeline.id,
      gpuTier: pipeline.gpuTier,
      layerRole: pipeline.layerRole,
    } satisfies Pick<PipelineDef, "id" | "gpuTier" | "layerRole" | "externalDeps">;
    const metadata = pipelinePlanMetadata(withoutExternalDeps, []);
    assert.equal(metadata.externalDeps, undefined);
    assert.equal(metadata.externalDepBadges, undefined);
  });

  it("preserves an explicit empty dependency list and its offline badge", () => {
    const metadata = pipelinePlanMetadata({ ...pipeline, externalDeps: [] }, []);
    assert.deepEqual(metadata.externalDeps, []);
    assert.equal(metadata.externalDepBadges, "✓ offline");
  });

  it("marks retrieved bioskills as non-executable plan references", () => {
    assert.deepEqual(pipelinePlanMetadata(pipeline, [skill]).upstreamBioskills, [
      {
        id: skill.id,
        name: skill.name,
        role: "index",
        executable: false,
        pipelineId: pipeline.id,
      },
    ]);
  });

  it("omits the skill field for an empty retrieval result", () => {
    assert.equal(Object.hasOwn(pipelinePlanMetadata(pipeline, []), "upstreamBioskills"), false);
  });

  it("keeps pipeline-specific GPU hints and external dependency notes", () => {
    const richPipeline = {
      ...pipeline,
      id: "sc-annotation-v1",
      gpuTier: "gpu_required",
      externalDeps: ["model_download", "sandbox"],
    } satisfies Pick<PipelineDef, "id" | "gpuTier" | "layerRole" | "externalDeps">;
    const metadata = pipelinePlanMetadata(richPipeline, []);
    assert.equal(metadata.gpuTier, "gpu_required");
    assert.ok(metadata.gpuHint);
    assert.equal(metadata.externalDeps, richPipeline.externalDeps);
    assert.ok(metadata.externalDepBadges);
    assert.match(metadata.externalDepBadges, /model/);
    assert.match(metadata.externalDepNote!, /CellTypist/);
  });

  it("preserves caller spread precedence for retrieved and gateway plan fields", () => {
    const retrieved: Record<string, unknown> = {
      goal: "retrieved goal",
      workbenchMode: "catalog",
      gatewayDeferred: false,
      gatewayError: "retrieved gateway detail",
      gpuTier: "cpu_ok",
      layerRole: "atomic",
      parentSku: "retrieved parent",
    };
    const hierarchy: Record<string, unknown> = { parentSku: "resolved parent", delegateSku: "child sku" };
    const params: Record<string, unknown> = {
      goal: "gateway goal",
      workbenchMode: "orchestrate",
      gatewayDeferred: true,
      gatewayError: "gateway failure",
      ...retrieved,
      ...hierarchy,
      ...pipelinePlanMetadata({ ...pipeline, gpuTier: "gpu_required" }, [skill]),
    };

    assert.equal(params.goal, "retrieved goal");
    assert.equal(params.workbenchMode, "catalog");
    assert.equal(params.gatewayDeferred, false);
    assert.equal(params.gatewayError, "retrieved gateway detail");
    assert.equal(params.parentSku, "resolved parent");
    assert.equal(params.delegateSku, "child sku");
    assert.equal(params.gpuTier, "gpu_required");
    assert.equal(params.layerRole, "workflow");
    assert.ok(Array.isArray(params.upstreamBioskills));
    assert.equal(params.upstreamBioskills[0].role, "index");
  });
});
