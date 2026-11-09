import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  A1_CAPABILITY_BOUNDARY,
  A1_CAPABILITY_BOUNDARY_CLOSE,
  A1_CAPABILITY_BOUNDARY_OPEN,
  A1_CAPABILITY_SCHEMA,
  classifyA1Capability,
  formatA1CapabilityBoundary,
  isA1RequestFailClosed,
} from "../src/lib/agent/biomni/a1-capabilities";
import { buildA1SystemPrompt } from "../src/lib/agent/biomni/a1-loop";

function parseBoundaryBlock(block: string): unknown {
  assert.ok(block.startsWith(A1_CAPABILITY_BOUNDARY_OPEN), "missing boundary opener");
  assert.ok(block.endsWith(A1_CAPABILITY_BOUNDARY_CLOSE), "missing boundary closer");
  const json = block
    .slice(A1_CAPABILITY_BOUNDARY_OPEN.length, block.length - A1_CAPABILITY_BOUNDARY_CLOSE.length)
    .trim();
  return JSON.parse(json);
}

describe("A1 capability boundary", () => {
  it("states the offline runtime facts without claiming parity", () => {
    const boundary = A1_CAPABILITY_BOUNDARY;
    assert.equal(boundary.schema, A1_CAPABILITY_SCHEMA);
    assert.equal(boundary.parityClaim, "none");
    assert.equal(boundary.environment.network, "none");
    assert.equal(boundary.environment.gpu, "absent");
    assert.equal(boundary.environment.dataLake, "absent");
    assert.equal(boundary.environment.biomniVersion, "0.0.8");
    assert.equal(boundary.environment.biomniImportable, true);
    assert.equal(boundary.unknownPolicy, "fail_closed");
    assert.equal(boundary.usable.inventory.toolFunctions, 224);
    assert.ok(boundary.usable.biomniModules.includes("molecular_biology"));
    assert.match(boundary.usable.biomniModulePolicy, /fail-closed/);
    assert.match(boundary.usable.biomniModulePolicy, /Probe the import/);
    assert.ok(
      boundary.usable.verifiedOfflineTools.some(
        (tool) => tool.module === "molecular_biology" && tool.tool === "find_restriction_sites",
      ),
    );
  });

  it("lists GPU, data-lake, external-network and unknown as fail-closed categories", () => {
    const ids = new Set(A1_CAPABILITY_BOUNDARY.failClosed.map((entry) => entry.id));
    for (const id of [
      "gpu",
      "data_lake",
      "external_network",
      "external_binary",
      "missing_dependency",
      "unknown",
    ]) {
      assert.ok(ids.has(id as never), `missing fail-closed category: ${id}`);
    }
  });

  it("renders a machine-readable block that round-trips through JSON", () => {
    const block = formatA1CapabilityBoundary();
    const parsed = parseBoundaryBlock(block) as typeof A1_CAPABILITY_BOUNDARY;
    assert.deepEqual(parsed, JSON.parse(JSON.stringify(A1_CAPABILITY_BOUNDARY)));
    assert.equal(parsed.parityClaim, "none");
  });
});

describe("A1 capability classification", () => {
  it("marks GPU requests fail-closed", () => {
    const decision = classifyA1Capability("Run Cellpose segmentation on this fluorescence image");
    assert.equal(decision.verdict, "fail_closed");
    assert.equal(decision.category, "gpu");
  });

  it("marks requests for a package the runtime lacks as missing_dependency", () => {
    const decision = classifyA1Capability("Parse this PDF with PyPDF2");
    assert.equal(decision.verdict, "fail_closed");
    assert.equal(decision.category, "missing_dependency");
  });

  it("marks data-lake requests fail-closed", () => {
    const decision = classifyA1Capability("Use the DDInter data lake table to check drug interactions");
    assert.equal(decision.verdict, "fail_closed");
    assert.equal(decision.category, "data_lake");
  });

  it("marks external-network requests fail-closed", () => {
    const decision = classifyA1Capability("Fetch https://rest.uniprot.org/uniprotkb/P12345 and parse it");
    assert.equal(decision.verdict, "fail_closed");
    assert.equal(decision.category, "external_network");
  });

  it("marks unknown requests fail-closed instead of inventing support", () => {
    const decision = classifyA1Capability("Use the mystery_tool_xyz package to solve this");
    assert.equal(decision.verdict, "fail_closed");
    assert.equal(decision.category, "unknown");
    assert.equal(isA1RequestFailClosed("Use the mystery_tool_xyz package to solve this"), true);
  });

  it("keeps fail-closed categories ahead of usable mentions", () => {
    const decision = classifyA1Capability("Use biomni.tool with a GPU to run this");
    assert.equal(decision.verdict, "fail_closed");
    assert.equal(decision.category, "gpu");
  });

  it("allows the explicitly offline Python/Biomni surface", () => {
    const biomni = classifyA1Capability(
      "Import biomni.tool.molecular_biology and call find_restriction_sites on this sequence",
    );
    assert.equal(biomni.verdict, "usable");
    assert.equal(biomni.category, "offline_biomni");
    assert.equal(isA1RequestFailClosed("Import biomni.tool.molecular_biology"), false);

    const python = classifyA1Capability("Use numpy on the local csv");
    assert.equal(python.verdict, "usable");
    assert.equal(python.category, "offline_python");
  });
});

describe("strict A1 system prompt boundary", () => {
  it("contains the capability boundary and the fail-closed policy", () => {
    const prompt = buildA1SystemPrompt({ context: { conversationId: "c1" } });
    assert.match(prompt, /A1_CAPABILITY_BOUNDARY/);
    assert.match(prompt, /fail-closed/);
    assert.match(prompt, /data_lake/);
    assert.match(prompt, /external_network/);
    assert.match(prompt, /gpu/);
    assert.match(prompt, /never claim full BioAgent parity/i);
    assert.match(prompt, /c1/);
  });

  it("embeds the boundary as parseable JSON", () => {
    const prompt = buildA1SystemPrompt();
    const start = prompt.indexOf(A1_CAPABILITY_BOUNDARY_OPEN);
    const end = prompt.indexOf(A1_CAPABILITY_BOUNDARY_CLOSE);
    assert.ok(start >= 0 && end > start, "boundary delimiters missing from prompt");
    const parsed = parseBoundaryBlock(
      prompt.slice(start, end + A1_CAPABILITY_BOUNDARY_CLOSE.length),
    ) as typeof A1_CAPABILITY_BOUNDARY;
    assert.equal(parsed.schema, A1_CAPABILITY_SCHEMA);
    assert.equal(parsed.environment.network, "none");
    assert.equal(parsed.unknownPolicy, "fail_closed");
  });
});
