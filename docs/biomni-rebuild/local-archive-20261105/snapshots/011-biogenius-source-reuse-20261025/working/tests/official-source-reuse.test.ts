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

test("proposal-ready schema includes routed A1 entries; read-only defaults exclude them", () => {
  const readOnly = new Set(biomniToolSchemas().map(t => t.function.name));
  const proposal = new Set(biomniToolSchemas({ includeRouted: true }).map(t => t.function.name));
  for (const meta of BIOAGENT_TOOLS.filter(t => t.kind === "routed")) {
    assert.equal(readOnly.has(meta.name), false); assert.equal(proposal.has(meta.name), true);
  }
  assert.equal(proposal.has("propose_official_biomni_research"), true);
  assert.ok(proposal.size < 128, "source catalog is not dumped into hundreds of model function schemas");
});

test("unregistered official tool names are rejected before drafting or loading a database", async () => {
  const result = await runBiomniTool("propose_official_biomni_research", JSON.stringify({ goal: "analyze", tool_names: ["fabricated_tool"] }), { userId: "synthetic", projectId: "synthetic" });
  assert.match(result, /未在锁定官方源码目录/);
});
