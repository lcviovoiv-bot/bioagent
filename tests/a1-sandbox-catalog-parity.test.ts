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

/** Every catalog entry whose module cannot be imported must carry a gate. */
const GATED_ON_UNIMPORTABLE_MODULES = [
  "bioimaging.calculate_similarity_metrics",
  "bioimaging.prepare_input_for_nnunet",
  "bioimaging.quick_affine_registration",
  "bioimaging.quick_rigid_registration",
  "bioimaging.segment_with_nn_unet",
  "genetics.analyze_cas9_mutation_outcomes",
  "genetics.analyze_crispr_genome_editing",
  "genetics.analyze_protein_phylogeny",
  "genetics.bayesian_finemapping_with_deep_vi",
  "genetics.fit_genomic_prediction_model",
  "genetics.identify_transcription_factor_binding_sites",
  "genomics.analyze_genomic_region_overlap",
  "genomics.create_scvi_embeddings_scRNA",
  "genomics.find_enriched_motifs_with_homer",
  "genomics.gene_set_enrichment_analysis",
  "genomics.generate_gene_embeddings_with_ESM_models",
  "genomics.get_rna_seq_archs4",
  "genomics.interspecies_gene_conversion",
  "literature.extract_pdf_content",
  "literature.query_arxiv",
  "literature.query_pubmed",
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

  it("keeps all 52 offline mirrors importable, plus six helpers", () => {
    const live = new Set(fixture.offlineTools);
    const toolkit = A1_CAPABILITY_BOUNDARY.usable.offlineToolkit;
    assert.equal(toolkit.tools.length, 52);
    for (const tool of toolkit.tools) {
      assert.ok(live.has(tool.name), `offline mirror missing in sandbox: ${tool.name}`);
    }
    for (const helper of toolkit.helpers) {
      assert.ok(live.has(helper), `offline helper missing in sandbox: ${helper}`);
    }
    assert.ok(toolkit.helpers.includes("list_offline_tools"), "discovery helper must be declared");
    const declared = new Set([...toolkit.tools.map((tool) => tool.name), ...toolkit.helpers]);
    const undeclared = fixture.offlineTools.filter((name) => !declared.has(name));
    assert.deepEqual(undeclared, [], "offline_tools exports a function the boundary does not describe");
  });

  it("documents the four unimportable modules instead of hiding them", () => {
    const broken = fixture.modules.filter((module) => fixture.importable[module] === false).sort();
    assert.deepEqual(broken, [...UNIMPORTABLE].sort(), "sandbox import gaps changed; refresh the fixture");
    assert.match(fixture.importErrors.bioimaging, /nibabel/);
    assert.match(fixture.importErrors.genetics, /torch/);
    assert.match(fixture.importErrors.genomics, /esm/);
    assert.match(fixture.importErrors.literature, /PyPDF2/);
  });

  it("never calls a function offline-only when its module cannot be imported", () => {
    const unreachable: string[] = [];
    const gated: string[] = [];
    for (const domain of A1_TOOL_CATALOG) {
      if (fixture.importable[domain.module] !== false) continue;
      for (const entry of domain.tools) {
        const gate = catalogGateOf(domain, entry);
        if (!gate) unreachable.push(`${domain.module}.${entry.name}`);
        else gated.push(`${domain.module}.${entry.name}`);
      }
    }
    assert.deepEqual(unreachable, [], "untagged entry on an unimportable module");
    assert.deepEqual(gated.sort(), GATED_ON_UNIMPORTABLE_MODULES);
    assert.equal(catalogStats().gated.missing_dependency, 9);
    assert.ok(catalogStats().offline > 0, "catalog must keep real offline entries");
  });

  it("stays inside the prompt budget with boundary plus catalog", () => {
    const prompt = buildA1SystemPrompt();
    const block = formatA1ToolCatalog();
    // Batch 7 takes the boundary to 52 mirrors and the prompt to ~17.1k chars.
    assert.ok(prompt.length <= 18_000, `A1 system prompt is ${prompt.length} chars`);
    assert.ok(block.length <= 4_096, `catalog block is ${block.length} chars`);
    assert.equal(prompt.split(block).length - 1, 1, "catalog block must appear once");
  });
});
