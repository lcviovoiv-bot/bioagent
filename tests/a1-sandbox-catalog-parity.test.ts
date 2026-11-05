import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  A1_TOOL_CATALOG,
  catalogGateOf,
  catalogStats,
  formatA1ToolCatalog,
} from "../src/lib/agent/biomni/a1-tool-catalog";
import { A1_CAPABILITY_BOUNDARY } from "../src/lib/agent/biomni/a1-capabilities";
import { buildA1SystemPrompt } from "../src/lib/agent/biomni/a1-loop";

/**
 * Live parity check against the GCP A1 sandbox (biomni-a1, asia-east1-c).
 *
 * The fixture was captured on 2026-11-05 by replaying
 * services/biomni-worker/a1_sandbox_session._mount_command in bubblewrap with the
 * deployed paths, then importing biomni.tool.<module> and importing offline_tools.
 * It records what the sandbox can actually import, which is the only claim the
 * strict A1 prompt is allowed to make.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(HERE, "fixtures", "a1-sandbox-probe-20261105.json"), "utf8"),
) as {
  schema: string;
  runtime: { python: string; biomniVersion: string; biomniPath: string; offlineToolsPath: string };
  modules: string[];
  importable: Record<string, boolean>;
  importErrors: Record<string, string>;
  functions: Record<string, string[]>;
  offlineTools: string[];
};

const UNIMPORTABLE = ["bioimaging", "genetics", "genomics", "literature"] as const;

/** Untagged catalog entries whose module cannot even be imported in the sandbox. */
const KNOWN_UNREACHABLE_OFFLINE = [
  "bioimaging.calculate_similarity_metrics",
  "bioimaging.quick_affine_registration",
  "bioimaging.quick_rigid_registration",
  "genetics.analyze_cas9_mutation_outcomes",
  "genetics.analyze_crispr_genome_editing",
  "genetics.fit_genomic_prediction_model",
  "genomics.analyze_genomic_region_overlap",
  "genomics.gene_set_enrichment_analysis",
  "genomics.interspecies_gene_conversion",
].sort();

describe("A1 catalog vs the GCP sandbox", () => {
  it("records the runtime the prompt claims", () => {
    assert.equal(fixture.schema, "bioagent.a1-sandbox-probe/v1");
    assert.match(fixture.runtime.python, /^3\.11\./);
    assert.equal(fixture.runtime.biomniVersion, A1_CAPABILITY_BOUNDARY.environment.biomniVersion);
    assert.equal(fixture.runtime.biomniVersion, "0.0.8");
    assert.equal(fixture.runtime.biomniPath, "/upstream/biomni/__init__.py");
    assert.equal(
      fixture.runtime.offlineToolsPath,
      A1_CAPABILITY_BOUNDARY.usable.offlineToolkit.sandboxMountPath,
    );
  });

  it("names only functions the sandbox source actually defines", () => {
    const invented: string[] = [];
    for (const domain of A1_TOOL_CATALOG) {
      const defined = new Set(fixture.functions[domain.module] ?? []);
      for (const entry of domain.tools) {
        if (!defined.has(entry.name)) invented.push(`${domain.module}.${entry.name}`);
      }
    }
    assert.deepEqual(invented, [], "catalog names missing from the mounted 0.0.8 source");
  });

  it("covers the sandbox module surface exactly, bar the registry helper", () => {
    const boundary = [...A1_CAPABILITY_BOUNDARY.usable.biomniModules].sort();
    const extra = fixture.modules.filter((module) => !boundary.includes(module));
    const missing = boundary.filter((module) => !fixture.modules.includes(module));
    assert.deepEqual(extra, ["tool_registry"], "unexpected module in the sandbox");
    assert.deepEqual(missing, [], "boundary module not present in the sandbox");
    for (const module of A1_TOOL_CATALOG.map((domain) => domain.module)) {
      assert.ok(fixture.modules.includes(module), `catalog module not in sandbox: ${module}`);
    }
  });

  it("keeps all 18 offline mirrors importable, plus four helpers", () => {
    const live = new Set(fixture.offlineTools);
    const toolkit = A1_CAPABILITY_BOUNDARY.usable.offlineToolkit;
    assert.equal(toolkit.tools.length, 18);
    for (const tool of toolkit.tools) {
      assert.ok(live.has(tool.name), `offline mirror missing in sandbox: ${tool.name}`);
    }
    for (const helper of toolkit.helpers) {
      assert.ok(live.has(helper), `offline helper missing in sandbox: ${helper}`);
    }
    const declared = new Set([...toolkit.tools.map((tool) => tool.name), ...toolkit.helpers]);
    const undeclared = fixture.offlineTools.filter((name) => !declared.has(name));
    // list_offline_tools ships in offline_tools.py but the boundary does not list it yet.
    assert.deepEqual(undeclared, ["list_offline_tools"]);
  });

  it("documents the four unimportable modules instead of hiding them", () => {
    const broken = fixture.modules.filter((module) => fixture.importable[module] === false).sort();
    assert.deepEqual(broken, [...UNIMPORTABLE].sort(), "sandbox import gaps changed; refresh the fixture");
    assert.match(fixture.importErrors.bioimaging, /nibabel/);
    assert.match(fixture.importErrors.genetics, /torch/);
    assert.match(fixture.importErrors.genomics, /esm/);
    assert.match(fixture.importErrors.literature, /PyPDF2/);
  });

  it("pins the nine offline claims that ride on unimportable modules", () => {
    // Defect, not fixture drift: these entries are untagged (offline-only) in the
    // catalog, but their module fails to import at all in the sandbox, so the
    // prompt over-claims. Pinned so the set can only shrink deliberately.
    const unreachable: string[] = [];
    for (const domain of A1_TOOL_CATALOG) {
      if (fixture.importable[domain.module] !== false) continue;
      for (const entry of domain.tools) {
        if (!catalogGateOf(domain, entry)) unreachable.push(`${domain.module}.${entry.name}`);
      }
    }
    assert.deepEqual(unreachable.sort(), KNOWN_UNREACHABLE_OFFLINE);
    assert.ok(catalogStats().offline > unreachable.length, "catalog must keep real offline entries");
  });

  it("stays inside the prompt budget with boundary plus catalog", () => {
    const prompt = buildA1SystemPrompt();
    const block = formatA1ToolCatalog();
    assert.ok(prompt.length <= 15_000, `A1 system prompt is ${prompt.length} chars`);
    assert.ok(block.length <= 4_096, `catalog block is ${block.length} chars`);
    assert.equal(prompt.split(block).length - 1, 1, "catalog block must appear once");
  });
});
