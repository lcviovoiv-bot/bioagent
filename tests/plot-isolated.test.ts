import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { assertInside } from "../src/lib/files";
import { runPlotIsolated } from "../src/lib/plot/isolated";
import {
  FIGURE_UI_CAPTIONS,
  SCIENTIFIC_TITLES,
  barSvg,
  figureTitle,
  figureUiCaption,
  publicationSvg,
  runPlot,
  volcanoSvg,
} from "../src/lib/plot/run";
import type { DegRow } from "../src/lib/pipelines/deseq";

const DEG = "gene\tlog2FC\tpadj\nA\t2\t0.001\nB\t-1.5\t0.2\n";
const BRAND = /智生|BioGenius|biogenius|云算/;

function assertPublicationSvg(svg: string, scientificTitle: string) {
  assert.equal(BRAND.test(svg), false);
  for (const caption of Object.values(FIGURE_UI_CAPTIONS)) {
    assert.equal(svg.includes(caption), false);
  }
  assert.match(svg, new RegExp(scientificTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(svg, /fill="#ffffff"/);
}

describe("plot isolation", () => {
  it("does not claim a network sandbox in the plot log", async () => {
    const { log } = await runPlot({
      kind: "bar",
      sourceText: "lab\tv\na\t1\nb\t2\n",
      outDir: await mkdtemp(join(tmpdir(), "plot-log-")),
    });
    assert.equal(log.includes("sandbox=no-network"), false);
  });

  it("rejects sourcePath escape", () => {
    assert.throws(() => assertInside("/tmp/job", "/etc/passwd"), /path escape/);
  });

  it("writes svg via isolated helper without sandbox marketing", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "plot-iso-"));
    await writeFile(join(workDir, "table.tsv"), "gene\tlog2FC\tpadj\nA\t2\t0.001\n", "utf8");
    const src = await import("fs/promises").then((fs) => fs.readFile(join(workDir, "table.tsv"), "utf8"));
    const result = await runPlotIsolated({
      workDir,
      kind: "volcano",
      sourceText: src,
      outDir: join(workDir, "out"),
    });
    assert.match(result.file, /volcano\.svg$/);
    assert.equal(result.log.includes("sandbox=no-network"), false);
    assert.match(result.log, /isolation=/);
    assertPublicationSvg(await readFile(result.file, "utf8"), SCIENTIFIC_TITLES.volcano);
  });

  it("writes scientific titles and keeps product captions out of figure files", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "plot-paper-"));
    const volcano = await runPlot({ kind: "volcano", sourceText: DEG, outDir, title: FIGURE_UI_CAPTIONS.volcano });
    const bar = await runPlot({
      kind: "bar",
      sourceText: "lab\tv\nA&B\t1\nC\t2\n",
      outDir,
      title: "智生 · 发表级图版（占位）",
    });
    const pca = await runPlot({
      kind: "pca",
      sourceText: "gene\ts1\ts2\ng1\t1\t4\ng2\t3\t2\n",
      outDir,
      title: "BioGenius PCA",
    });
    assertPublicationSvg(await readFile(volcano.file, "utf8"), "Volcano plot");
    assertPublicationSvg(await readFile(bar.file, "utf8"), "Bar chart");
    assert.match(await readFile(bar.file, "utf8"), /A&amp;B/);
    assertPublicationSvg(await readFile(pca.file, "utf8"), "Sample means");
    assert.match(await readFile(volcano.file, "utf8"), /log2FC/);
    assert.match(await readFile(volcano.file, "utf8"), /-log10\(padj\)/);
  });

  it("keeps a caller scientific title and drops only product marks", () => {
    assert.equal(figureTitle("volcano", "Treatment vs control"), "Treatment vs control");
    assert.equal(figureTitle("bar", "智生 · 柱状图"), "Bar chart");
    assert.equal(figureTitle("pca", ""), "Sample means");
    const row: DegRow = { gene: "TP53", baseMean: 10, log2FC: 2, pvalue: 0.001, padj: 0.01 };
    const svg = volcanoSvg([row], "智生云算");
    assert.equal(svg.includes("智生"), false);
    assert.match(svg, /Volcano plot/);
    assert.equal(barSvg(["x"], [1], FIGURE_UI_CAPTIONS.bar).includes("智生"), false);
    assert.equal(figureUiCaption("out/figures/volcano.svg"), "智生 · 火山图");
    assert.equal(figureUiCaption("figures/bar.svg"), "智生 · 柱状图");
    assert.equal(figureUiCaption("figures/MA_plot.png"), null);
    assert.equal(figureUiCaption("figures/barcode.png"), null);
    const planted = publicationSvg(`<svg><text>智生 · 火山图</text><text>log2FC</text></svg>`);
    assert.equal(planted.includes("智生"), false);
    assert.match(planted, /log2FC/);
  });
});
