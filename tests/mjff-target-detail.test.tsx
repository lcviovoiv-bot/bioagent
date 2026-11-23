import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { MjffTargetDetailPanel, MjffTargetProfile } from "../src/components/workbench/biomni/atlas/MjffTargetDetail";
import { axisStats, evidenceFor, MJFF_TARGET_COUNT } from "../src/components/workbench/biomni/atlas/mjff-detail";

const detailHtml = () =>
  renderToStaticMarkup(
    <MjffTargetDetailPanel
      gene="TMEM175"
      yAxis="Rank"
      xAxis="DA Neuron Expression (scRNAseq)"
      onClose={() => undefined}
      onOpenProfile={() => undefined}
    />,
  );

test("MJFF target detail drawer reproduces the captured TMEM175 strings and sections", () => {
  const html = detailHtml();
  assert.match(html, /aria-label="Target details for TMEM175"/);
  assert.match(html, /Target details/);
  assert.match(html, /<h3>TMEM175<\/h3>/);
  assert.match(html, /aria-label="Close details panel"/);
  assert.match(html, /Open TMEM175 profile →/);
  assert.match(html, /href="\/targets\/TMEM175.html"/);
  // the captured accordion order and headings（渲染走 <At en="…"/>，默认 locale 是中文）
  assert.match(html, /已选 2×2 评分/);
  assert.match(html, /<summary>Scores/);
  assert.match(html, /<summary>Genetics/);
  assert.match(html, /<summary>Pre-clinical evidence/);
  assert.match(html, /<summary>Druggability/);
  assert.match(html, /<summary>Expression/);
  assert.match(html, /<summary>Target properties/);
  // 2x2 cards: exact stronger-half sentences and cohort guides
  assert.match(html, />Y axis</);
  assert.match(html, />X axis</);
  assert.match(html, />Expert Rank</);
  assert.match(html, />DA Expr\.</);
  assert.match(html, /Stronger half<\/span> at or ahead of the cohort guide \(115\) across 229 filtered targets\./);
  assert.match(html, /Stronger half<\/span> at or above the cohort guide \(41\.42\) across 229 filtered targets\./);
  assert.match(html, />59\.23%</);
  // captured scores, genetics, preclinical, druggability, expression and properties
  assert.match(html, />0\.76</);
  assert.match(html, />23\.0</);
  assert.match(html, />9\.0</);
  assert.match(html, />Risk Gene</);
  assert.match(html, />HG Lit</);
  assert.match(html, />In Vitro Studies</);
  assert.match(html, />In Vivo Studies</);
  assert.match(html, />Patient Studies</);
  assert.match(html, />Tractability</);
  assert.match(html, />Structural Score</);
  assert.match(html, />Sig\. CTs</);
  assert.match(html, />0 of 8</);
  assert.match(html, />Max \|FC\|</);
  assert.match(html, />0\.595 log₂FC</);
  assert.match(html, />transmembrane protein 175</);
  assert.match(html, />Endolysosome</);
  assert.match(html, />Disease modifying</);
  assert.match(html, />Symptomatic</);
  // footer links captured verbatim
  assert.match(html, /UniProt ↗/);
  assert.match(html, /https:\/\/www\.uniprot\.org\/uniprotkb\/Q9BSA9\/entry/);
  assert.match(html, /Open Targets ↗/);
  assert.match(html, /https:\/\/platform\.opentargets\.org\/target\/ENSG00000127419/);
  assert.match(html, /GeneCards ↗/);
  assert.match(html, /https:\/\/www\.genecards\.org\/cgi-bin\/carddisp\.pl\?gene=TMEM175/);
  // captured source chips（"Biomni Agent" 这个来源标签已随品牌统一为 BioAgent）
  assert.match(html, />T2T</);
  assert.match(html, />BioAgent</);
  assert.doesNotMatch(html, />Biomni Agent</);
});

test("MJFF target profile renders the same evidence as a full profile", () => {
  const html = renderToStaticMarkup(<MjffTargetProfile gene="TMEM175" onBack={() => undefined} />);
  assert.match(html, /data-target-profile="TMEM175"/);
  assert.match(html, /靶点档案/);
  assert.match(html, /← Back to dashboard/);
  assert.match(html, /<h2>TMEM175<\/h2>/);
  assert.match(html, /transmembrane protein 175/);
  assert.match(html, /Endolysosome/);
  for (const title of ["Scores", "Genetics", "Pre-clinical evidence", "Druggability", "Expression", "Target properties"]) {
    assert.match(html, new RegExp("<summary>" + title));
  }
  assert.match(html, /UniProt ↗/);
  assert.match(html, /Open Targets ↗/);
  assert.match(html, /GeneCards ↗/);
  // every profile section is expanded, unlike the detail drawer
  assert.ok((html.match(/<details class="tdp-section" open=""/g) ?? []).length >= 6);
});

test("MJFF detail data carries all 229 captured targets and the captured cohort guides", () => {
  assert.equal(MJFF_TARGET_COUNT, 229);
  assert.equal(axisStats("Rank").count, 229);
  assert.equal(axisStats("Rank").formatted, "115");
  assert.equal(axisStats("DA Neuron Expression (scRNAseq)").count, 215);
  assert.equal(axisStats("DA Neuron Expression (scRNAseq)").formatted, "41.42");
  assert.equal(evidenceFor("TMEM175")?.values.Rank.raw, "1");
  assert.equal(evidenceFor("TMEM175")?.values["Score"].raw, "0.76");
  assert.equal(evidenceFor("TMEM175")?.values["DA Neuron Expression (scRNAseq)"].raw, "59.23");
  assert.equal(evidenceFor("TMEM175")?.values["Human PD Patient Samples (Lit)"].raw, "0");
  assert.equal(evidenceFor("TMEM175")?.pathway, "Endolysosome");
  assert.equal(evidenceFor("TMEM175")?.drugClass, "Other");
  assert.equal(evidenceFor("TMEM175")?.protein, "transmembrane protein 175");
  assert.equal(evidenceFor("MIR1843")?.values["DA Neuron Expression (scRNAseq)"].raw, "");
});

// ---- interaction: the drawer opens from a table target and the profile opens from its link ----

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/workbench/apps/mjff",
  pretendToBeVisual: true,
});
const globals = globalThis as unknown as Record<string, unknown>;
globals.window = dom.window;
globals.document = dom.window.document;
globals.HTMLElement = dom.window.HTMLElement;
globals.Element = dom.window.Element;
globals.Node = dom.window.Node;
globals.MouseEvent = dom.window.MouseEvent;
globals.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globals.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globals.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
globals.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globals, "navigator", { value: dom.window.navigator, configurable: true });

const { act } = React;

test("MJFF detail opens from the table and the profile opens from the captured link", async () => {
  const [{ createRoot }, { MjffSurface }] = await Promise.all([
    import("react-dom/client"),
    import("../src/components/workbench/biomni/atlas/MjffSurface"),
  ]);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<MjffSurface />);
  });

  const targetLink = container.querySelector<HTMLAnchorElement>("a.gene-link");
  assert.ok(targetLink, "the first table target is a link");
  assert.equal(targetLink.textContent, "TMEM175");
  await act(async () => targetLink.click());

  const dialog = container.querySelector('aside[aria-label="Target details for TMEM175"]');
  assert.ok(dialog, "the captured target detail drawer opens");
  assert.match(dialog.textContent ?? "", /Open TMEM175 profile →/);
  assert.match(dialog.textContent ?? "", /已选 2×2 评分/);

  const profileLink = dialog.querySelector<HTMLAnchorElement>(".tdp-lede a");
  assert.ok(profileLink, "the profile link is present");
  await act(async () => profileLink.click());

  const profile = container.querySelector('[data-target-profile="TMEM175"]');
  assert.ok(profile, "the full profile replaces the dashboard");
  assert.match(profile.textContent ?? "", /靶点档案/);
  assert.match(profile.textContent ?? "", /Back to dashboard/);
  assert.match(profile.textContent ?? "", /transmembrane protein 175/);

  const back = profile.querySelector<HTMLButtonElement>(".tp-back");
  assert.ok(back, "the profile has a back control");
  await act(async () => back.click());
  assert.equal(container.querySelector('[data-target-profile="TMEM175"]'), null);
  assert.ok(container.querySelector("table#heatmapTable"), "the dashboard returns");

  await act(async () => root.unmount());
});
