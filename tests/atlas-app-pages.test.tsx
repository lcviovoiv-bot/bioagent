import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { AtlasView } from "../src/components/workbench/biomni/AtlasView";
import { ATLAS, MJFF, MJFF_FILTERS, MJFF_PANEL_GROUPS, MJFF_POINTS, ATLAS_PANEL } from "../src/components/workbench/biomni/atlas/app-data";
import { ATLAS_COLUMN_KEYS, ATLAS_NORMALIZED } from "../src/components/workbench/biomni/atlas/atlas-numeric";
import { TargetProfile, TargetSummaryPanel } from "../src/components/workbench/biomni/atlas/AtlasTargetDetail";

const atlasHtml = () => renderToStaticMarkup(<AtlasView appId="target-atlas" />);
const mjffHtml = () => renderToStaticMarkup(<AtlasView appId="mjff" />);

test("Target Atlas app page renders the captured shell, chat copy and app chrome", () => {
  const html = atlasHtml();
  // chat column
  assert.match(html, /Welcome to Target Atlas \(beta\): Pick a disease from the disease menu, then:/);
  assert.match(html, /Filter and re-rank: filter and sort any evidence column, or adjust column weights to change what counts most\./);
  assert.match(html, /Compare in 2×2 View: plot any two evidence fields across all targets\./);
  assert.match(html, /Open a target: see the evidence behind its score, then its full profile\./);
  assert.match(html, /Ask Biomni: chat about any profile, or upload your own data and ask Biomni to add or modify columns, or update profiles\./);
  assert.match(html, /Ask Biomni to create skills to save reusable workflows/);
  assert.match(html, /问我任何问题\.\.\./);
  assert.match(html, /自动/);
  assert.match(html, /Max/);
  // app panel chrome
  assert.match(html, /Target Atlas \(beta\)/);
  assert.match(html, /Target Atlas \| Alzheimer&#x27;s Disease/);
  // captured dashboard header
  assert.match(html, /Target Atlas — Alzheimer&#x27;s Disease/);
  assert.match(html, /Target Atlas is in beta\./);
  assert.match(html, /Data are sourced and reviewed using AI agents, with expert input\./);
  assert.match(html, /Errors may remain\. Help us improve by reporting issues to/);
  assert.match(html, /147/);
  assert.match(html, /targets/);
  assert.match(html, /Search targets or synonyms\.\.\./);
  assert.match(html, /Column Weights/);
  assert.match(html, /2×2 View/);
  assert.match(html, /Disease:/);
  assert.match(html, /Protein Class:/);
  // column weights panel
  assert.match(html, /Reset to defaults/);
  assert.match(html, /Equal weights/);
  assert.match(html, /Select all/);
  assert.match(html, /Deselect all/);
  assert.match(html, /Active pillar weight: 100\.0/);
  assert.match(html, /Min–max scaling puts each number on a 0–1 scale using its own column’s bounds\./);
  assert.match(html, /How normalization and weights work/);
  assert.match(html, /Genetics/);
  assert.match(html, /Literature/);
  assert.match(html, /Expression/);
  assert.match(html, /Clinical/);
  assert.match(html, /Show or hide table columns/);
  assert.match(html, /20 of 20 shown/);
  // pager
  assert.match(html, /1–100 of 147 targets/);
  assert.match(html, /‹ Prev/);
  assert.match(html, /Page 1 \/ 2/);
  assert.match(html, /Next ›/);
  // legacy placeholder copy must be gone from the app page
  assert.doesNotMatch(html, /演示数据/);
  assert.doesNotMatch(html, /数据来源与许可/);
});

test("the app route renders the captured Quick Tasks / Untitled Session top bar", () => {
  const page = readFileSync(new URL("../src/app/workbench/apps/[appId]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /import \{ ChatTopbar \}/);
  assert.match(page, /projectName="Quick Tasks"/);
  assert.match(page, /taskTitle="Untitled Session"/);
  assert.match(page, /atlas-app\.css/);
  assert.match(page, /mjff-app\.css/);
});

test("Target Atlas keeps every captured column and the first page rows verbatim", () => {
  const html = atlasHtml();
  const labels = [
    "Weighted avg.",
    "Surface",
    "Surface MS",
    "SM Tract.",
    "GWAS",
    "ClinVar",
    "Gene burden",
    "Mendelian",
    "AD Microglia %",
    "AD Neuron %",
    "AD Astro. %",
    "AD Oligo %",
    "AD Bulk",
    "AD Atlas DEG",
    "RNA DE",
    "AD Atlas CT",
    "AD Atlas Eff.",
    "AD Atlas Mic",
    "AD Atlas Neur",
    "Lit. patients",
    "Lit. in vivo",
    "Lit. in vitro",
    "Reactome",
    "AD Direct #",
    "Stage (any dis.)",
    "Stage (AD)",
    "CT.gov programs",
    "Landscape",
    "LOEUF",
    "Non-ess.",
    "Mouse",
    "Tissue Sp.",
  ];
  for (const label of labels) assert.match(html, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(ATLAS.columns.length, 33);
  assert.equal(ATLAS.rows.length, 147);
  assert.equal(ATLAS.columns[2].group, "Target Properties");
  assert.equal(ATLAS.columns[5].group, "Genetics");
  assert.equal(ATLAS.columns[9].group, "Expression");
  assert.equal(ATLAS.columns[20].group, "Biology");
  assert.equal(ATLAS.columns[25].group, "Clinical");
  assert.equal(ATLAS.columns[29].group, "Safety");
  assert.equal(ATLAS.rows[0].target, "APP");
  assert.equal(ATLAS.rows[0].score, "0.87");
  assert.match(html, />APP</);
  assert.match(html, />0\.87</);
});

test("Target Atlas weights panel ships the captured pillars and per-column details", () => {
  assert.deepEqual(
    ATLAS_PANEL.pillars.map((pillar: { name: string }) => pillar.name),
    ["Genetics", "Literature", "Expression", "Clinical"],
  );
  assert.deepEqual(
    ATLAS_PANEL.pillars.map((pillar: { summary: string }) => pillar.summary),
    ["4 columns — per-column weights", "3 columns — per-column weights", "2 columns — per-column weights", "2 columns — per-column weights"],
  );
  assert.equal(ATLAS_PANEL.pillars[0].columns[0].label, "GWAS");
  assert.equal(ATLAS_PANEL.pillars[0].columns[0].detail, "Genetic association: credible sets");
  assert.equal(ATLAS_PANEL.pillars[3].columns[0].weight, "0.33");
  assert.deepEqual(
    ATLAS_PANEL.visibility.map((group: { header: string }) => group.header),
    ["Target Properties", "Expression", "Biology", "Clinical", "Safety"],
  );
});

test("MJFF app page renders the captured title, filters, scatter head and footer", () => {
  const html = mjffHtml();
  assert.match(html, /MJFF T2T Parkinson/);
  assert.match(html, /Parkinson&#x27;s Disease Therapeutic Target Prioritization/);
  assert.match(html, /The Michael J\. Fox Foundation for Parkinson&#x27;s Research/);
  assert.match(html, /Targets to Therapies \(T2T\)/);
  assert.match(html, /Search targets or synonyms\.\.\./);
  assert.match(html, /Column Weights/);
  assert.match(html, /Dashboard/);
  assert.match(html, /Target Selection:/);
  assert.match(html, /Pathway:/);
  assert.match(html, /Genetic Variant:/);
  assert.match(html, /Drug Class:/);
  assert.match(html, /Discovery Group:/);
  assert.match(html, /Disease Modifying:/);
  assert.match(html, /Symptom:/);
  assert.match(html, /Direction:/);
  assert.match(html, /Expert Rank/);
  assert.match(html, /DA Expr\./);
  assert.match(html, /Swap axes/);
  assert.match(html, /Point colour — therapeutic direction:/);
  assert.match(html, /Inhibit/);
  assert.match(html, /Activate/);
  assert.match(html, /Unclear/);
  assert.match(html, /Limited Coverage/);
  assert.match(html, /215 of 229 targets in the current cohort plotted — 14 lack a value on one or both axes\. Dashed guides mark the cohort median on each axis\./);
  assert.match(html, /Toggle columns on\/off and adjust weights to re-rank targets by weighted score\./);
  assert.doesNotMatch(html, /演示数据/);
});

test("MJFF capture data keeps 229 targets and the captured weights groups", () => {
  assert.equal(MJFF.rows.length, 229);
  assert.equal(MJFF.columns.length, 25);
  assert.equal(MJFF.rows[0].target, "TMEM175");
  assert.equal(MJFF_POINTS.length, 229);
  assert.deepEqual(
    MJFF_PANEL_GROUPS.map((group: { header: string }) => group.header),
    ["T2T Scores", "Genetics", "Pre-Clinical Evidence", "Druggability", "Expression", "Genetics", "Pre-Clinical Evidence", "Expression"],
  );
  assert.deepEqual(
    MJFF_PANEL_GROUPS.map((group: { source: string }) => group.source),
    ["T2T", "T2T", "T2T", "T2T", "T2T", "Biomni Agent", "Biomni Agent", "Biomni Agent"],
  );
  assert.deepEqual(MJFF_FILTERS.map((filter: { label: string }) => filter.label), [
    "Target Selection:",
    "Pathway:",
    "Genetic Variant:",
    "Drug Class:",
    "Discovery Group:",
    "Disease Modifying:",
    "Symptom:",
    "Direction:",
  ]);
  assert.deepEqual(MJFF_FILTERS[3].options, ["All", "Enzyme", "Epigenetic", "GPCR", "Ion Channel", "Kinase", "Ligand", "NR", "Other", "TF", "Transporter", "not available"]);
});

test("Target Atlas renders the captured target summary and cohort admission", () => {
  const html = atlasHtml();
  assert.match(html, /Target summary/);
  assert.match(html, /APP in AD/);
  assert.match(html, /Open APP profile/);
  assert.match(html, /Functions as a cell surface receptor and performs physiological functions on the surface of neurons relevant to neurite growth, neuronal adhesion and axonogenesis\./);
  assert.match(html, /Executive Summary/);
  assert.match(html, /Direct inherited evidence links APP to AD, most strongly in particular alleles and familial dosage changes\./);
  assert.match(html, /Evidence favors reducing target activity/);
  assert.match(html, /No quantified disease–control contrast available/);
  assert.match(html, /RNA detected in 83\.8% of vein endothelial cells \(800 cells\)/);
  assert.match(html, /How this target entered the cohort/);
  assert.match(html, /Included because:/);
  assert.match(html, /clinical programs in this disease/);
  assert.match(html, /common-variant genetics \(GWAS\)/);
  assert.match(html, /rare coding \/ Mendelian genetics/);
  assert.match(html, /literature nomination \(curated full-text review\)/);

  const panel = renderToStaticMarkup(
    <TargetSummaryPanel symbol="APP" open onClose={() => {}} onOpenProfile={() => {}} />,
  );
  assert.match(panel, /axis-rubric-panel open/);
  assert.match(panel, /aria-hidden="false"/);
  assert.match(panel, /Close details panel/);
});

test("Target Atlas 2×2 View wires real evidence columns and point selection", () => {
  const html = atlasHtml();
  assert.match(html, /<option value="Score">Weighted Average Score<\/option>/);
  assert.match(html, /<option value="Competitive Whitespace">Competitive Whitespace \(proxy\)<\/option>/);
  assert.match(html, /Swap axes/);
  assert.match(html, /role="button"/);
  assert.match(html, /Open APP details/);
});

test("Target Atlas target profile renders the captured APP profile", () => {
  const html = renderToStaticMarkup(
    <TargetProfile symbol="APP" onDashboard={() => {}} onScatter={() => {}} />,
  );
  assert.match(html, /Target profile/);
  assert.match(html, /amyloid beta precursor protein/);
  assert.match(html, /Also known as:/);
  assert.match(html, /Included because:/);
  assert.match(html, /On this page/);
  assert.match(html, /Genetic evidence summary/);
  assert.match(html, /GWAS evidence score/);
  assert.match(html, /0\.81/);
  assert.match(html, /ClinVar evidence score/);
  assert.match(html, /0\.93/);
  assert.match(html, /Curated Mendelian evidence score/);
  assert.match(html, /0\.96/);
  assert.match(html, /GWAS associations/);
  assert.match(html, /rs215448121_26101558_C_T/);
  assert.match(html, /1\.96e-14/);
  assert.match(html, /Baseline Tissue Expression/);
  assert.match(html, /548\.2/);
  assert.match(html, /Safety Profile/);
  assert.match(html, /Gaps &amp; Opportunities/);
});

test("Target Atlas numeric capture keeps every target and the default scatter columns", () => {
  assert.equal(ATLAS_NORMALIZED.length, 147);
  assert.equal(ATLAS_COLUMN_KEYS.length, 33);
  assert.equal(ATLAS_COLUMN_KEYS[1], "Score");
  assert.equal(ATLAS_NORMALIZED[0][1], 0.872);
  assert.equal(ATLAS_NORMALIZED[0][ATLAS_COLUMN_KEYS.indexOf("Competitive Whitespace")], 0.133);
});

test("app page keeps the captured chat537 column and lets the app fill the rest", () => {
  const view = readFileSync(new URL("../src/components/workbench/biomni/AtlasView.tsx", import.meta.url), "utf8");
  assert.match(view, /flex: "0 0 537px"/);
  assert.match(view, /width: 537/);
  // The 320px project sidebar is present, so the app panel must not also
  // reserve 1083px (that would overflow a 1680px viewport).
  assert.doesNotMatch(view, /minWidth: 1083/);
});

test("unknown app ids keep the licensed payload dashboard path", () => {
  const html = renderToStaticMarkup(<AtlasView appId="some-other-app" />);
  assert.match(html, /靶点图谱/);
});
