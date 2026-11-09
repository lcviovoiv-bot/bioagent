/**
 * Dump the BioAgent Biomni tool registry (the TypeScript side of the A/B/C
 * batch inventory) into a stable JSON snapshot.
 *
 * The WP4 tool-batch report must compare, per tool, the upstream Python schema
 * (data/biomni-tools/inventory.json, AST-extracted) with the BioAgent registry
 * schema (src/lib/agent/biomni/registry.ts). This script is the only place that
 * reads the TypeScript registry, so scripts/biomni-tool-batches.py can stay a
 * plain-stdlib Python generator with two JSON inputs.
 *
 * It executes no tool. Output: docs/biomni-tools/registry-params-20261109.json
 *
 *   npx tsx scripts/dump-biomni-registry-params.ts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_BIOAGENT_TOOLS } from "@/lib/agent/biomni/registry";

const REPO = join(__dirname, "..");
const OUTPUT_PATH = join(REPO, "docs", "biomni-tools", "registry-params-20261109.json");

const tools = ALL_BIOAGENT_TOOLS()
  .map((tool) => ({
    module: tool.module,
    name: tool.name,
    kind: tool.kind,
    pipelineId: tool.pipelineId ?? null,
    needs: [...(tool.needs ?? [])].sort(),
    params: tool.params.map((param) => ({
      name: param.name,
      type: param.type,
      required: param.required === true,
    })),
  }))
  .sort((a, b) => a.module.localeCompare(b.module) || a.name.localeCompare(b.name));

const artifact = {
  schemaVersion: 1,
  generatedBy: "scripts/dump-biomni-registry-params.ts",
  source: "src/lib/agent/biomni/registry.ts ALL_BIOAGENT_TOOLS()",
  method:
    "static registry snapshot only; name/type/required flags as declared in TypeScript. No tool is executed.",
  count: tools.length,
  tools,
};

writeFileSync(OUTPUT_PATH, JSON.stringify(artifact, null, 2) + "\n", "utf8");
console.log(`wrote ${tools.length} registry tools to ${OUTPUT_PATH}`);
