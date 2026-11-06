import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  A1_TOOL_CATALOG,
  A1_TOOL_CATALOG_CLOSE,
  A1_TOOL_CATALOG_OPEN,
  A1_TOOL_CATALOG_SCHEMA,
  catalogGateOf,
  catalogImportPath,
  catalogStats,
  formatA1ToolCatalog,
  type A1ToolGate,
} from "../src/lib/agent/biomni/a1-tool-catalog";
import {
  A1_CAPABILITY_BOUNDARY,
  classifyA1Capability,
} from "../src/lib/agent/biomni/a1-capabilities";
import { buildA1SystemPrompt } from "../src/lib/agent/biomni/a1-loop";

const HERE = dirname(fileURLToPath(import.meta.url));
const INVENTORY_PATH = join(HERE, "..", "data", "biomni-tools", "inventory.json");

type InventoryTool = { module: string; name: string };
const inventory = JSON.parse(readFileSync(INVENTORY_PATH, "utf8")) as {
  sources: { tools: InventoryTool[] }[];
};
const inventoryTools: InventoryTool[] = inventory.sources[0].tools;
const inventoryByModule = new Map<string, Set<string>>();
for (const tool of inventoryTools) {
  if (!inventoryByModule.has(tool.module)) inventoryByModule.set(tool.module, new Set());
  inventoryByModule.get(tool.module)!.add(tool.name);
}

const GATE_IDS: readonly A1ToolGate[] = [
  "gpu",
  "data_lake",
  "external_network",
  "external_binary",
  "missing_dependency",
];
const MAX_FORMATTED_CHARS = 4096;
// The boundary's offlineToolkit block (18 mirrors) took the prompt to ~13.8k
// chars. Matrix metadata was dropped from that block to keep it under this
// guard; raising the guard needs the same justification.
const MAX_PROMPT_CHARS = 18_000;

describe("A1 Biomni tool catalog", () => {
  it("is derived from the inventoried upstream tree and invents nothing", () => {
    assert.equal(A1_TOOL_CATALOG_SCHEMA, "bioagent.a1-tool-catalog/v1");
    const seen = new Set<string>();
    for (const domain of A1_TOOL_CATALOG) {
      const names = inventoryByModule.get(domain.module);
      assert.ok(names, `module not in inventory.json: ${domain.module}`);
      assert.equal(catalogImportPath(domain.module), `biomni.tool.${domain.module}`);
      for (const entry of domain.tools) {
        // Upstream mixes snake_case with camelCase (e.g. create_scvi_embeddings_scRNA).
        assert.match(entry.name, /^[a-z][A-Za-z0-9_]*$/, `malformed function name: ${entry.name}`);
        assert.ok(
          names.has(entry.name),
          `invented function: ${domain.module}.${entry.name} is not in inventory.json`,
        );
        const key = `${domain.module}.${entry.name}`;
        assert.ok(!seen.has(key), `duplicate catalog entry: ${key}`);
        seen.add(key);
        if (entry.gate) assert.ok(GATE_IDS.includes(entry.gate), `unknown gate: ${entry.gate}`);
      }
    }
  });

  it("covers every importable module without mirroring the whole inventory", () => {
    const stats = catalogStats();
    assert.equal(stats.modules, A1_CAPABILITY_BOUNDARY.usable.biomniModules.length);
    const modules = A1_TOOL_CATALOG.map((domain) => domain.module).sort();
    assert.deepEqual(modules, [...A1_CAPABILITY_BOUNDARY.usable.biomniModules].sort());
    assert.ok(stats.entries > 0);
    assert.ok(stats.entries < inventoryTools.length, "the catalog is an index, not a dump");
    assert.ok(stats.offline > stats.entries - stats.offline, "most entries must stay offline-usable");
    const summed = A1_TOOL_CATALOG.reduce((total, domain) => total + domain.tools.length, 0);
    assert.equal(stats.entries, summed);
  });

  it("stays small enough to ride in a system prompt", () => {
    const formatted = formatA1ToolCatalog();
    assert.ok(formatted.length <= MAX_FORMATTED_CHARS, `catalog block too large: ${formatted.length} chars`);
    const longest = formatted.split("\n").reduce((max, line) => Math.max(max, line.length), 0);
    assert.ok(longest <= 400, `catalog line too long: ${longest} chars`);
    assert.ok(buildA1SystemPrompt().length <= MAX_PROMPT_CHARS, "system prompt grew past its budget");
  });

  it("renders a deterministic block with one line per domain", () => {
    const a = formatA1ToolCatalog();
    const b = formatA1ToolCatalog();
    assert.equal(a, b);
    assert.ok(a.startsWith(A1_TOOL_CATALOG_OPEN));
    assert.ok(a.endsWith(A1_TOOL_CATALOG_CLOSE));
    const lines = a.split("\n");
    assert.equal(lines.length, A1_TOOL_CATALOG.length + 5);
    for (const domain of A1_TOOL_CATALOG) {
      const line = lines.find(
        (candidate) =>
          candidate.startsWith(`${domain.module}:`) ||
          candidate.startsWith(`${domain.module} |`) ||
          candidate.startsWith(`${domain.module} [`),
      );
      assert.ok(line, `missing catalog line for ${domain.module}`);
      for (const entry of domain.tools) {
        assert.ok(line!.includes(entry.name), `${domain.module} line omits ${entry.name}`);
      }
    }
  });

  it("is carried by the strict A1 system prompt, after the capability boundary", () => {
    const prompt = buildA1SystemPrompt();
    assert.equal(prompt.split(A1_TOOL_CATALOG_OPEN).length - 1, 1, "catalog must appear exactly once");
    assert.equal(prompt.split(A1_TOOL_CATALOG_CLOSE).length - 1, 1, "catalog closer must appear exactly once");
    const boundaryOpen = prompt.indexOf("[A1_CAPABILITY_BOUNDARY]");
    const boundaryClose = prompt.indexOf("[/A1_CAPABILITY_BOUNDARY]");
    const catalogOpen = prompt.indexOf(A1_TOOL_CATALOG_OPEN);
    assert.ok(boundaryOpen >= 0 && boundaryClose > boundaryOpen, "boundary block missing");
    assert.ok(catalogOpen > boundaryClose, "catalog must follow the capability boundary");
    assert.ok(prompt.includes("from biomni.tool.<module> import <function>"));
    assert.ok(prompt.includes("offline-only"));
    assert.ok(prompt.includes("find_restriction_sites"));
  });

  it("keeps GPU and data-lake entries fail-closed", () => {
    const failClosedIds = new Set(A1_CAPABILITY_BOUNDARY.failClosed.map((entry) => entry.id));
    for (const gate of GATE_IDS) {
      assert.ok(failClosedIds.has(gate as never), `catalog gate has no boundary category: ${gate}`);
    }
    const stats = catalogStats();
    assert.ok(stats.gated.gpu > 0, "GPU entries must be represented and tagged");
    assert.ok(stats.gated.data_lake > 0, "data-lake entries must be represented and tagged");

    const formatted = formatA1ToolCatalog();
    const lineFor = (name: string) => formatted.split("\n").find((line) => line.includes(name)) ?? "";
    const gpuLine = lineFor("segment_with_nn_unet");
    assert.match(gpuLine, /\| gpu: .*segment_with_nn_unet/);
    const lakeLine = lineFor("design_knockout_sgrna");
    assert.match(lakeLine, /\| data_lake: .*design_knockout_sgrna/);

    // Tagged functions never appear in the untagged (offline) segment.
    for (const domain of A1_TOOL_CATALOG) {
      const line = lineFor(domain.tools[0].name);
      if (domain.moduleGate) {
        assert.match(line, new RegExp(`\\[${domain.moduleGate}\\]:`), `${domain.module} must render its module gate`);
        continue;
      }
      const offlineSegment = line.split("|")[0];
      for (const entry of domain.tools) {
        if (!catalogGateOf(domain, entry)) continue;
        assert.ok(!offlineSegment.includes(entry.name), `gated ${entry.name} rendered as offline`);
      }
    }

    // The boundary itself still refuses these categories.
    assert.equal(classifyA1Capability("run nnU-Net segmentation on the GPU").verdict, "fail_closed");
    assert.equal(classifyA1Capability("read the Biomni data lake").category, "data_lake");
    assert.equal(classifyA1Capability("read the Biomni data lake").verdict, "fail_closed");
  });

  it("does not invent tools that upstream never shipped", () => {
    const names = new Set(A1_TOOL_CATALOG.flatMap((domain) => domain.tools.map((entry) => entry.name)));
    for (const fake of ["run_alphafold_prediction", "fold_protein_with_esmfold", "query_biomni_registry"]) {
      assert.ok(!names.has(fake), `catalog invented ${fake}`);
      assert.ok(!formatA1ToolCatalog().includes(fake));
      assert.ok(!inventoryTools.some((tool) => tool.name === fake), "fixture drift: fake name exists upstream");
    }
  });
});
