import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PIPELINES, catalogListItems, catalogHonestyNote, pipelineMaturity } from "../src/lib/pipelines/catalog";
import {
  formalUseOfAlias,
  formalUseOfSku,
  openclawFormalCounts,
  openclawCoverageWithFormalUse,
} from "../src/lib/pipelines/formal-use";
import { OPENCLAW_39_COVERAGE } from "../src/lib/pipelines/analysis-chain";

describe("formalUse honesty", () => {
  it("keeps OpenClaw implemented count while exposing formalUse separately", () => {
    const implemented = OPENCLAW_39_COVERAGE.filter((r) => r.status === "implemented").length;
    assert.equal(implemented, 26);
    const formal = openclawFormalCounts();
    assert.equal(formal.ready, 2);
    assert.equal(formal.needs_env, 24);
    assert.equal(formal.stub, 11);
    assert.equal(formal.deferred, 2);
    assert.equal(formal.ready + formal.needs_env + formal.stub + formal.deferred, 39);
  });

  it("marks plot aliases ready and scrna aliases needs_env", () => {
    assert.equal(formalUseOfAlias("openclaw-data-visualization-biomedical"), "ready");
    assert.equal(formalUseOfAlias("openclaw-spatial-visualization"), "ready");
    assert.equal(formalUseOfAlias("openclaw-bioinformatics-singlecell"), "needs_env");
    assert.equal(formalUseOfAlias("openclaw-scrna-qc"), "needs_env");
    assert.equal(formalUseOfAlias("openclaw-biomni"), "needs_env");
    assert.equal(formalUseOfAlias("openclaw-lobster-bioinformatics"), "deferred");
    assert.equal(formalUseOfAlias("openclaw-single-downstream-analysis"), "stub");
  });

  it("aligns scrna-seq-v1 and spatial-tx-v1 to the server runner", () => {
    assert.equal(pipelineMaturity("scrna-seq-v1"), "server");
    assert.equal(pipelineMaturity("spatial-tx-v1"), "server");
    assert.equal(formalUseOfSku("scrna-seq-v1"), "ready");
    assert.equal(formalUseOfSku("spatial-tx-v1"), "ready");
    assert.match(catalogHonestyNote("scrna-seq-v1"), /PCA|矩阵/);
    assert.match(catalogHonestyNote("spatial-tx-v1"), /天河|Moran/);
    assert.equal(formalUseOfSku("protein-design-v1"), "needs_env");
    assert.equal(formalUseOfSku("sc-foundation-v1"), "needs_env");
    assert.equal(formalUseOfSku("sc-annotation-v1"), "ready");
    assert.equal(formalUseOfSku("sc-batch-v1"), "ready");
    assert.deepEqual(
      [
        "spatial-neighbors-v1",
        "spatial-stats-v1",
        "spatial-domains-v1",
        "spatial-comm-v1",
      ].map((id) => formalUseOfSku(id)),
      ["ready", "ready", "ready", "ready"],
    );
  });

  it("exposes formalUse on catalog list items", () => {
    const items = catalogListItems();
    assert.equal(items.length, PIPELINES.length);
    const scrna = items.find((i) => i.id === "scrna-seq-v1");
    assert.ok(scrna);
    assert.equal(scrna.maturity, "server");
    assert.equal(scrna.formalUse, "ready");
    assert.deepEqual(scrna.needs, []);
    const plot = items.find((i) => i.id === "plot-agent-v1");
    assert.equal(plot?.formalUse, "ready");
    const enrichment = items.find((i) => i.id === "enrichment-v1");
    assert.equal(enrichment?.formalUse, "ready", "former stubs are locally data-driven");
    const longread = items.find((i) => i.id === "longread-v1");
    assert.equal(longread?.formalUse, "ready");
    const wgs = items.find((i) => i.id === "wgs-v1");
    assert.equal(wgs?.formalUse, "ready");
    const wes = items.find((i) => i.id === "wes-v1");
    assert.equal(wes?.formalUse, "ready");
    const sandbox = items.find((i) => i.id === "sandbox-96");
    assert.equal(sandbox?.formalUse, "needs_env");
  });

  it("enriches OpenClaw coverage rows with formalUse", () => {
    const rows = openclawCoverageWithFormalUse();
    assert.equal(rows.length, 39);
    for (const row of rows) {
      assert.equal(row.coverage, row.status);
      assert.ok(["ready", "needs_env", "stub", "deferred", "blocked"].includes(row.formalUse));
    }
  });
});
