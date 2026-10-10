import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { assertInside } from "../src/lib/files";
import { runPlotIsolated } from "../src/lib/plot/isolated";
import {
  FIGURE_UI_CAPTIONS,
  PLOT_KINDS,
  SCIENTIFIC_TITLES,
  publicationFigureBytes,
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
      sourceText: "gene\ts1\ts2\ts3\ts4\ng1\t100\t110\t10\t12\ng2\t5\t6\t80\t90\ng3\t40\t42\t41\t39\n",
      outDir,
      title: "BioGenius PCA",
    });
    assertPublicationSvg(await readFile(volcano.file, "utf8"), "Volcano plot");
    assertPublicationSvg(await readFile(bar.file, "utf8"), "Bar chart");
    assert.match(await readFile(bar.file, "utf8"), /A&amp;B/);
    assertPublicationSvg(await readFile(pca.file, "utf8"), "Principal component analysis");
    assert.match(await readFile(volcano.file, "utf8"), /log2 fold change/);
    assert.match(await readFile(volcano.file, "utf8"), /-log10 adjusted p/);
  });

  it("keeps a caller scientific title and drops only product marks", () => {
    assert.equal(figureTitle("volcano", "Treatment vs control"), "Treatment vs control");
    assert.equal(figureTitle("bar", "智生 · 柱状图"), "Bar chart");
    assert.equal(figureTitle("pca", ""), "Principal component analysis");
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

  it("every registered chart type keeps product marks out of the figure file", async () => {
    assert.deepEqual([...PLOT_KINDS].sort(), Object.keys(SCIENTIFIC_TITLES).sort());
    assert.deepEqual([...PLOT_KINDS].sort(), Object.keys(FIGURE_UI_CAPTIONS).sort());
    const outDir = await mkdtemp(join(tmpdir(), "plot-kinds-"));
    for (const kind of PLOT_KINDS) {
      assert.equal(BRAND.test(SCIENTIFIC_TITLES[kind]), false, kind);
      const requested = `${FIGURE_UI_CAPTIONS[kind]} BioGenius 云算`;
      const result = await runPlot({
        kind,
        sourceText: sampleFor(kind),
        outDir,
        title: requested,
      });
      const svg = await readFile(result.file, "utf8");
      assert.equal(BRAND.test(svg), false, kind);
      assert.match(svg, new RegExp(SCIENTIFIC_TITLES[kind].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      const titles = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]);
      for (const title of titles) assert.equal(BRAND.test(title), false, `${kind} title ${title}`);
    }
  });

  it("plot writers besides the UI caption table cannot literal-embed a product name", () => {
    const dir = fileURLToPath(new URL("../src/lib/plot/", import.meta.url));
    const files = readdirSync(dir).filter((name) => name.endsWith(".ts") && name !== "captions.ts");
    assert.ok(files.includes("run.ts"));
    for (const name of files) {
      assert.equal(BRAND.test(readFileSync(join(dir, name), "utf8")), false, name);
    }
  });

  it("drops product marks from PNG title text chunks", () => {
    const png = pngWithTextChunks([
      ["Title", "智生 · 热图"],
      ["Comment", "BioGenius 云算"],
      ["Note", "log2FC"],
    ]);
    const cleaned = publicationFigureBytes("heatmap.png", png);
    const text = cleaned.toString("utf8");
    assert.equal(BRAND.test(text), false);
    assert.match(text, /log2FC/);
    assert.equal(publicationFigureBytes("notes.txt", Buffer.from("智生")).toString("utf8"), "智生");
  });
});

function sampleFor(kind: (typeof PLOT_KINDS)[number]): string {
  switch (kind) {
    case "volcano":
      return DEG;
    case "bar":
      return "lab\tv\nA\t1\nB\t2\n";
    case "pca":
      return "gene\ts1\ts2\ts3\ts4\ng1\t100\t110\t10\t12\ng2\t5\t6\t80\t90\ng3\t40\t42\t41\t39\n";
    default: {
      const missing: never = kind;
      throw new Error(`add a publication sample for chart type ${String(missing)}`);
    }
  }
}

function pngChunk(type: string, data: Buffer): Buffer {
  const name = Buffer.from(type, "latin1");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])) >>> 0, 0);
  return Buffer.concat([length, name, data, crc]);
}

function pngWithTextChunks(chunks: Array<[string, string]>): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  const parts = [sig, pngChunk("IHDR", ihdr)];
  for (const [keyword, value] of chunks) {
    parts.push(pngChunk("tEXt", Buffer.concat([Buffer.from(keyword, "latin1"), Buffer.from([0]), Buffer.from(value, "utf8")])));
  }
  parts.push(pngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}
