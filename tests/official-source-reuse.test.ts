import { test } from "node:test";
import assert from "node:assert/strict";
import projection from "../data/biomni-runtime/official-source.json";
import { officialOligoAnnealingProtocol, searchOfficialBiomniTools } from "../src/lib/agent/biomni/official-source";
import { BIOAGENT_TOOLS, biomniToolSchemas, runBiomniTool } from "../src/lib/agent/biomni/registry";

test("protocol result equals the locked original output, without custom recipe substitutions", async () => {
  assert.deepEqual(officialOligoAnnealingProtocol(), projection.oligoAnnealingProtocol.value);
  const output = await runBiomniTool("get_oligo_annealing_protocol", "{}");
  assert.match(output, /1 μl/); assert.match(output, /8 μl/); assert.match(output, /10 μl/);
  assert.match(output, /5°C\/minute/); assert.match(output, /1:200/);
  assert.doesNotMatch(output, /TE buffer|50 mM NaCl|各 5 μL/);
  const copy = officialOligoAnnealingProtocol(); copy.title = "local mutation";
  assert.notEqual(officialOligoAnnealingProtocol().title, "local mutation");
});

test("official source tools outside the curated TS registry are discoverable without claiming readiness", async () => {
  const found = searchOfficialBiomniTools("annotate_open_reading_frames", 10);
  assert.equal(found.tools[0].name, "annotate_open_reading_frames");
  assert.equal(found.tools[0].source, "biomni/tool/tool_description/molecular_biology.py");
  assert.equal(found.executionStatus, "catalog_only_not_runtime_readiness");
  const response = JSON.parse(await runBiomniTool("list_official_biomni_tools", JSON.stringify({ query: "annotate_open_reading_frames" })));
  assert.equal(response.total, 1); assert.equal(response.license, "Apache-2.0");
});

test("routed A1 entries are only exposed on the routed surface; read-only defaults exclude them", () => {
  const readOnly = new Set(biomniToolSchemas().map(t => t.function.name));
  const routed = new Set(biomniToolSchemas({ includeRouted: true }).map(t => t.function.name));
  for (const meta of BIOAGENT_TOOLS.filter(t => t.kind === "routed")) {
    assert.equal(readOnly.has(meta.name), false); assert.equal(routed.has(meta.name), true);
  }
  // The retired single-entry proposal tool is not part of either surface: a
  // routed call now delegates to the A1 turn instead of drafting a plan.
  assert.equal(routed.has("propose_official_biomni_research"), false);
  assert.ok(routed.size < 128, "source catalog is not dumped into hundreds of model function schemas");
});

test("the retired proposal tool is unknown, so it cannot draft or load a database", async () => {
  const result = await runBiomniTool("propose_official_biomni_research", JSON.stringify({ goal: "analyze", tool_names: ["fabricated_tool"] }), { userId: "synthetic", projectId: "synthetic" });
  assert.match(result, /未知 BioAgent 工具/);
});
