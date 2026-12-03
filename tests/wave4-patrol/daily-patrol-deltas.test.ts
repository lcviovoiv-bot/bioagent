/**
 * Wave 4 — 2026-12-01 Daily Patrol Net-New Delta Integration Tests
 *
 * Covers every net-new item reconciled from the 2026-12-01 patrol & deep dive:
 *  Δ1. HPC Tool Catalog (66 → 68): +gnina (dev/gpu), +opengerminal (dev/gpu),
 *      gromacs-gpu & gromacs-cpu promoted dev → ga.
 *  Δ2. Build feature #21: enableKetcherPreviews (default false, env overrides,
 *      fail-closed GET /api/flags contract + feature table parity).
 *  Δ3. Chemistry preview extensions (.ket/.rxn/.cdxml/.cml/.xyz), upload allowlist,
 *      artifactPreviewKind (seqviz/igv/wsi/ketcher/molstar), and
 *      resolveChemicalPreviewMode gating under enableKetcherPreviews.
 *  Δ4. Help Center rewrite (+17 bilingual zh/en pages, models-and-compute Adaptive
 *      profile alignment, brand cleanliness) & 2026-12-01 changelog entry.
 *  Δ5. Standalone MCP server build-version metadata on GET /healthz & GET /.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NextRequest } from "next/server";

import {
  HPC_TOOL_CATALOG,
  canonicalHpcToolId,
  getHpcTool,
  hpcCatalogCounts,
  hpcToolSeedPrompt,
  isHpcToolReachable,
} from "../../src/lib/hpc/tool-catalog";
import { BUILD_FEATURE_KEYS, buildFeatureValue, buildFeatures } from "../../src/lib/flags";
import { GET as getFlagsRoute } from "../../src/app/api/flags/route";
import {
  KETCHER_STRUCTURE_FORMATS,
  isKetcherStructureFormat,
  isMolecularFileName,
  molecularFormatLabel,
  molecularFormatOf,
} from "../../src/lib/chem/mol-format";
import {
  artifactPreviewKind,
  resolveChemicalPreviewMode,
} from "../../src/lib/chem/ketcher-preview";
import { OK_UPLOAD_EXTS } from "../../src/lib/uploads/strategy";
import { DOC_ORDER, DOC_SECTIONS } from "../../src/lib/docs/manifest";
import { getDocPage } from "../../src/lib/docs/content";
import { CHANGELOG_CATALOG } from "../../src/app/api/changelogs/_lib/catalog";
import { createMcpApp } from "../../services/mcp-server/src/app";
import type { McpServerConfig } from "../../services/mcp-server/src/config";

describe("Δ1: HPC Tool Catalog 2026-12-01 delta (66 → 68 + GROMACS GA)", () => {
  it("registers gnina and opengerminal with exact upstream metadata", () => {
    assert.equal(HPC_TOOL_CATALOG.length, 68);

    const gnina = getHpcTool("gnina");
    assert.ok(gnina, "gnina must be registered");
    assert.equal(gnina.displayName, "GNINA");
    assert.equal(gnina.category, "Drug Discovery");
    assert.equal(gnina.availability, "dev");
    assert.equal(gnina.accelerator, "gpu");
    assert.equal(gnina.toolType, "hpc");
    assert.equal(gnina.isHpcAccelerated, true);

    const og = getHpcTool("opengerminal");
    assert.ok(og, "opengerminal must be registered");
    assert.equal(og.displayName, "OpenGerminal");
    assert.equal(og.category, "Structure Prediction");
    assert.equal(og.availability, "dev");
    assert.equal(og.accelerator, "gpu");
    assert.equal(og.toolType, "hpc");
    assert.equal(og.isHpcAccelerated, true);

    // Input alias resolves cleanly without persisting alias spelling
    assert.equal(canonicalHpcToolId("open-germinal"), "opengerminal");
    assert.equal(canonicalHpcToolId("GNINA"), "gnina");
  });

  it("promotes gromacs-gpu and gromacs-cpu to GA and keeps counts exact", () => {
    assert.equal(getHpcTool("gromacs-gpu")?.availability, "ga");
    assert.equal(getHpcTool("gromacs-cpu")?.availability, "ga");

    const counts = hpcCatalogCounts();
    assert.equal(counts.total, 68);
    assert.deepEqual(counts.byAvailability, { ga: 61, dev: 2, dev_and_prod: 5 });

    // Reachability reflects GA promotion
    assert.equal(
      isHpcToolReachable(getHpcTool("gromacs-gpu")!, { environment: "production", gpuAccess: true }),
      true,
    );
    assert.equal(
      isHpcToolReachable(getHpcTool("gromacs-cpu")!, { environment: "production", gpuAccess: false }),
      true,
    );
    assert.equal(
      isHpcToolReachable(getHpcTool("gnina")!, { environment: "production", gpuAccess: true }),
      false,
    );
    assert.equal(
      isHpcToolReachable(getHpcTool("opengerminal")!, { environment: "development", gpuAccess: true }),
      true,
    );

    // Seed prompts work for both new tools
    assert.match(hpcToolSeedPrompt("gnina", { subject: "CDK2 docking" }), /gnina/);
    assert.match(hpcToolSeedPrompt("opengerminal", { subject: "HER2 epitope nanobody" }), /opengerminal/);
  });
});

describe("Δ2: enableKetcherPreviews build feature #21", () => {
  it("sits right after enableDrawMoleculeWithoutUploads and defaults to false", () => {
    assert.equal(BUILD_FEATURE_KEYS.length, 21);
    const drawIdx = BUILD_FEATURE_KEYS.indexOf("enableDrawMoleculeWithoutUploads");
    const ketcherIdx = BUILD_FEATURE_KEYS.indexOf("enableKetcherPreviews");
    assert.equal(ketcherIdx, drawIdx + 1);

    assert.equal(buildFeatureValue("enableKetcherPreviews", {}), false);
    assert.equal(
      buildFeatureValue("enableKetcherPreviews", { NEXT_PUBLIC_ENABLE_KETCHER_PREVIEWS: "true" }),
      true,
    );
    assert.equal(
      buildFeatureValue("enableKetcherPreviews", { FEATURE_ENABLE_KETCHER_PREVIEWS: "true" }),
      true,
    );
    assert.equal(
      buildFeatureValue("enableKetcherPreviews", { NEXT_PUBLIC_ENABLE_KETCHER_PREVIEWS: "1" }),
      false,
    );
    const defaults = buildFeatures({});
    assert.equal(defaults.enableKetcherPreviews, false);
    assert.equal(Object.keys(defaults).length, 21);
  });

  it("keeps GET /api/flags fail-closed for unauthenticated callers", async () => {
    const req = new NextRequest("https://bioagent.cloud/api/flags");
    const res = await getFlagsRoute(req);
    assert.equal(res.status, 401);
  });
});

describe("Δ3: Ketcher structure extensions, uploads allowlist, and preview gating", () => {
  it("recognizes .ket/.rxn/.cdxml/.cml and .xyz in mol-format and upload strategy", () => {
    assert.deepEqual([...KETCHER_STRUCTURE_FORMATS], ["ket", "rxn", "cdxml", "cml"]);
    for (const ext of ["ket", "rxn", "cdxml", "cml", "xyz"] as const) {
      assert.equal(molecularFormatOf(`sample.${ext}`), ext);
      assert.equal(isMolecularFileName(`sample.${ext}`), true);
      assert.equal(OK_UPLOAD_EXTS.has(`.${ext}`), true, `.${ext} must be allowed for upload`);
      assert.ok(molecularFormatLabel(ext).length > 0);
    }
    assert.equal(isKetcherStructureFormat("sketch.ket"), true);
    assert.equal(isKetcherStructureFormat("scheme.cdxml"), true);
    assert.equal(isKetcherStructureFormat("library.sdf"), false);
    assert.equal(isKetcherStructureFormat("conformer.xyz"), false);
  });

  it("classifies 2026-12-01 artifact preview kinds (ketcher, molstar .xyz, seqviz, igv, wsi)", () => {
    assert.equal(artifactPreviewKind("reaction.rxn"), "ketcher");
    assert.equal(artifactPreviewKind("sketch.ket"), "ketcher");
    assert.equal(artifactPreviewKind("scheme.cdxml"), "ketcher");
    assert.equal(artifactPreviewKind("ligand.cml"), "ketcher");
    assert.equal(artifactPreviewKind("conformer.xyz"), "molstar");
    assert.equal(artifactPreviewKind("docked.pdbqt"), "molstar");
    assert.equal(artifactPreviewKind("variants.vcf"), "igv");
    assert.equal(artifactPreviewKind("aligned.cram"), "igv");
    assert.equal(artifactPreviewKind("slide.svs"), "wsi");
    assert.equal(artifactPreviewKind("pUC19.gbk"), "seqviz");
    assert.equal(artifactPreviewKind("egfr_plasmid.fasta"), "seqviz");
    assert.equal(artifactPreviewKind("unannotated_reads.fasta"), "text");
  });

  it("gates .mol, .ket/.rxn/.cdxml/.cml, and tabular SMILES previews on enableKetcherPreviews", () => {
    // .mol: off -> molstar-3d; on -> ketcher-with-3d-fallback
    assert.deepEqual(
      resolveChemicalPreviewMode("hit.mol", { enableKetcherPreviews: false }),
      { kind: "molstar-3d" },
    );
    assert.deepEqual(
      resolveChemicalPreviewMode("hit.mol", { enableKetcherPreviews: true }),
      { kind: "ketcher-with-3d-fallback", editable: true },
    );
    assert.deepEqual(
      resolveChemicalPreviewMode("hit.mol", { enableKetcherPreviews: true, viewOnly: true }),
      { kind: "ketcher-with-3d-fallback", editable: false },
    );

    // .ket/.rxn/.cdxml/.cml: off -> text-fallback; on -> ketcher-with-text-fallback
    for (const file of ["a.ket", "b.rxn", "c.cdxml", "d.cml"]) {
      assert.deepEqual(
        resolveChemicalPreviewMode(file, { enableKetcherPreviews: false }),
        { kind: "text-fallback" },
      );
      assert.deepEqual(
        resolveChemicalPreviewMode(file, { enableKetcherPreviews: true }),
        { kind: "ketcher-with-text-fallback", editable: true },
      );
      assert.deepEqual(
        resolveChemicalPreviewMode(file, { enableKetcherPreviews: true, hasError: true }),
        { kind: "text-fallback" },
      );
    }

    // .sdf stays sdf-library regardless of enableKetcherPreviews
    assert.deepEqual(
      resolveChemicalPreviewMode("library.sdf", { enableKetcherPreviews: false }),
      { kind: "sdf-library" },
    );

    // Tabular/SMILES offers structure view toggle only when enableKetcherPreviews is enabled
    assert.deepEqual(
      resolveChemicalPreviewMode("series.csv", { enableKetcherPreviews: false }),
      { kind: "tabular", offerStructureView: false },
    );
    assert.deepEqual(
      resolveChemicalPreviewMode("series.smi", { enableKetcherPreviews: true }),
      { kind: "tabular", offerStructureView: true },
    );
  });
});

describe("Δ4: Help Center rewrite (+17 bilingual pages, Adaptive docs) & changelog", () => {
  const NEW_SLUGS = [
    "whats-new",
    "features/chemical-structures",
    "viewers/genomics-and-imaging",
    "workflows/chemist-hit-triage",
    "workflows/pk-analysis",
    "workflows/safety-assessment",
    "tasks/run-a-task",
    "tasks/organize-tasks",
    "tasks/review-results",
    "data/bring-in-your-data",
    "teams/share-results",
    "account/manage-account",
    "account/integrations",
    "admin/set-up-your-team",
    "admin/people-and-usage",
    "admin/data-and-tool-policies",
    "support/troubleshooting",
  ];

  it("registers all 17 new slugs in manifest without removing existing sections", () => {
    const slugs = new Set(DOC_ORDER.map((item) => item.slug));
    for (const slug of NEW_SLUGS) {
      assert.equal(slugs.has(slug), true, `manifest missing ${slug}`);
    }
    const sectionIds = DOC_SECTIONS.map((s) => s.id);
    assert.ok(sectionIds.includes("tasks"));
    assert.ok(sectionIds.includes("workflows"));
    assert.ok(sectionIds.includes("admin"));
    assert.ok(sectionIds.includes("api-reference"));
  });

  it("loads every new page in both zh and en with zero fallback and clean BioAgent branding", () => {
    for (const slug of NEW_SLUGS) {
      for (const locale of ["zh", "en"] as const) {
        const loaded = getDocPage(slug, locale);
        assert.ok(loaded, `getDocPage(${slug}, ${locale}) returned null`);
        assert.equal(loaded.fallback, false, `${slug} (${locale}) unexpectedly fell back`);
        assert.ok(loaded.markdown.length > 80, `${slug} (${locale}) body too short`);
        assert.doesNotMatch(
          loaded.markdown,
          /BioGenius|phylo\.bio|Biomni Lab/i,
          `${slug} (${locale}) leaks retired/upstream brand`,
        );
      }
    }
  });

  it("documents Adaptive mode in features/models-and-compute (zh & en)", () => {
    const zh = getDocPage("features/models-and-compute", "zh");
    const en = getDocPage("features/models-and-compute", "en");
    assert.ok(zh && en);
    assert.match(zh.markdown, /Adaptive/);
    assert.match(en.markdown, /Adaptive/);
  });

  it("lists 2026-12-01-chemistry-hpc-and-help-center as the latest changelog entry", () => {
    assert.equal(CHANGELOG_CATALOG[0]?.changelog_id, "2026-12-01-chemistry-hpc-and-help-center");
    assert.equal(CHANGELOG_CATALOG[0]?.published_at, "2026-12-01T06:00:00.000Z");
    assert.match(CHANGELOG_CATALOG[0]?.content ?? "", /68/);
    assert.match(CHANGELOG_CATALOG[0]?.content ?? "", /enableKetcherPreviews/);
  });
});

describe("Δ5: Standalone MCP server version metadata", () => {
  const baseConfig: McpServerConfig = {
    issuer: "https://mcp.bioagent.cloud",
    resource: "https://mcp.bioagent.cloud/mcp",
    upstreamBaseUrl: "http://127.0.0.1:3000",
    webBaseUrl: "https://bioagent.cloud",
    upstreamToken: "",
    tokenTtlSeconds: 300,
    refreshTtlSeconds: 86400,
    codeTtlSeconds: 300,
    upstreamTimeoutMs: 5000,
    maxLongPollSeconds: 30,
    allowInsecureIssuer: false,
  };

  it("exposes version on /healthz and / and appends BIOAGENT_MCP_BUILD_COMMIT when set", async () => {
    const prev = process.env.BIOAGENT_MCP_BUILD_COMMIT;
    try {
      delete process.env.BIOAGENT_MCP_BUILD_COMMIT;
      const { handler: handler1 } = createMcpApp({ config: baseConfig });
      const r1 = await handler1(new Request("https://mcp.bioagent.cloud/healthz"));
      assert.equal(r1.status, 200);
      const j1 = (await r1.json()) as { status: string; service: string; protocol: string; version: string };
      assert.equal(j1.status, "ok");
      assert.equal(j1.service, "bioagent-mcp");
      assert.equal(j1.protocol, "2025-06-18");
      assert.equal(j1.version, "0.1.0");

      process.env.BIOAGENT_MCP_BUILD_COMMIT = "1566c2a";
      const { handler: handler2 } = createMcpApp({ config: baseConfig });
      const r2 = await handler2(new Request("https://mcp.bioagent.cloud/"));
      assert.equal(r2.status, 200);
      const j2 = (await r2.json()) as { version: string };
      assert.equal(j2.version, "0.1.0+1566c2a");
    } finally {
      if (prev === undefined) delete process.env.BIOAGENT_MCP_BUILD_COMMIT;
      else process.env.BIOAGENT_MCP_BUILD_COMMIT = prev;
    }
  });
});
