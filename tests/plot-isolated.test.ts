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
import { plotFamily } from "../src/lib/plot/kind-family";
import { publicationKindPolicy } from "../src/lib/plot/publication-style";
import type { DegRow } from "../src/lib/pipelines/deseq";
import { WORD_CLOUD, helixAtomTable } from "./plot-structure-samples";

const DEG = "gene\tlog2FC\tpadj\nA\t2\t0.001\nB\t-1.5\t0.2\n";
const BRAND = /智生|BioGenius|biogenius|云算/;

function assertPublicationSvg(svg: string, scientificTitle: string) {
  assert.equal(BRAND.test(svg), false);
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
    const volcano = await runPlot({ kind: "volcano", sourceText: DEG, outDir, title: "智生云算" });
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
    assert.equal(figureUiCaption("figures/MA_plot.png"), "智生 · MA 图");
    assert.equal(figureUiCaption("figures/heatmap.svg"), "智生 · 热图");
    assert.equal(figureUiCaption("figures/violin.svg"), "智生 · 小提琴图");
    assert.equal(figureUiCaption("figures/UMAP.png"), "智生 · UMAP");
    assert.equal(figureUiCaption("figures/umap.svg"), "智生 · UMAP");
    assert.equal(figureUiCaption("figures/KM.svg"), "智生 · 生存曲线");
    assert.equal(figureUiCaption("figures/dotplot.png"), "智生 · 点图");
    assert.equal(figureUiCaption("figures/box.svg"), "智生 · 箱线图");
    assert.equal(figureUiCaption("figures/barcode.png"), null);
    assert.equal(figureUiCaption("figures/random.png"), null);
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
      assertPublicationChrome(svg, kind);
      const prov = JSON.parse(await readFile(join(outDir, `${kind}.provenance.json`), "utf8")) as {
        kind: string;
        palette: string;
        png_dpi: number;
        font_family: string;
        style: string;
        width_mm: number;
        base_pt: number;
        geometry_note?: string;
      };
      assert.equal(prov.kind, kind);
      assert.equal(prov.style, "publication");
      assert.equal(prov.palette, "okabe-ito");
      assert.equal(prov.png_dpi, 450);
      assert.equal(prov.base_pt, 7);
      assert.match(prov.font_family, /DejaVu Sans/);
      assert.ok(prov.width_mm > 40, `${kind} width_mm ${prov.width_mm}`);
      const policy = publicationKindPolicy(kind);
      assert.equal(policy.styled, true, kind);
      if (policy.note) assert.equal(prov.geometry_note, policy.note, kind);
      else assert.equal(prov.geometry_note, undefined, kind);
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

function assertPublicationChrome(svg: string, kind: string) {
  assert.match(svg, /data-zs-style="publication"/, kind);
  assert.match(svg, /DejaVu Sans/, kind);
  assert.match(svg, /data-zs-palette="okabe-ito"/, kind);
  assert.match(svg, /data-zs-png-dpi="450"/, kind);
  assert.match(svg, /data-zs-base-pt="7"/, kind);
  assert.equal(/#(?:1f6aa5|c0392b|0f172a|334155|2471a3|94a3b8|dc2626)/i.test(svg), false, kind);
  assert.equal(svg.includes("rx=\"4\""), false, kind);
}

function sampleFor(kind: (typeof PLOT_KINDS)[number]): string {
  if (kind === "wordcloud" || kind === "tagcloud") return WORD_CLOUD;
  if (plotFamily(kind) === "molecule") return helixAtomTable();
  switch (kind) {
    case "volcano":
      return DEG;
    case "ma_plot":
      return "gene\tbaseMean\tlog2FC\tpadj\nA\t1024\t2\t0.001\nB\t512\t-1.2\t0.04\n";
    case "heatmap":
      return "gene\tS1\tS2\tS3\nG1\t1.0\t4.0\t2.0\nG2\t3.5\t2.1\t0.9\nG3\t0.5\t1.2\t3.8\n";
    case "bar":
      return "lab\tv\nA\t1\nB\t2\n";
    case "pca":
      return "gene\ts1\ts2\ts3\ts4\ng1\t100\t110\t10\t12\ng2\t5\t6\t80\t90\ng3\t40\t42\t41\t39\n";
    case "scatter":
      return "id\tUMAP_1\tUMAP_2\tgroup\nc1\t1.2\t-0.3\tT\nc2\t-0.5\t0.8\tB\n";
    case "box":
      return "group\tvalue\nA\t1\nA\t2\nA\t3\nB\t4\nB\t5\nB\t6\n";
    case "violin":
      return "group\tvalue\nA\t1\nA\t2\nA\t3\nA\t4\nB\t3\nB\t4\nB\t5\n";
    case "dot":
      return "label\tratio\tnegLog\tcount\np1\t0.10\t2.4\t12\np2\t0.05\t3.1\t6\n";
    case "km":
      return "time\tevent\tgroup\n12\t1\tA\n24\t0\tA\n18\t1\tB\n30\t0\tB\n48\t1\tA\n42\t1\tB\n";
    default: {
      // One sample per PlotFamily: every registered kind routes through a
      // family parser, so the family sample exercises the real dispatch path.
      switch (plotFamily(kind)) {
        case "bar":
          return "lab\tv\nA\t1\nB\t2\nC\t-3\n";
        case "line":
          return "series\tt0\tt1\tt2\nexpr\t1.0\t2.2\t3.1\nfold\t0.5\t1.0\t1.8\n";
        case "scatter":
        case "kde2d":
          return "id\tx\ty\tgroup\nc1\t1.2\t-0.3\tT\nc2\t-0.5\t0.8\tB\nc3\t0.2\t0.1\tT\n";
        case "distribution":
        case "histogram":
        case "ridge":
          return "group\tvalue\nA\t1\nA\t2\nA\t3\nB\t4\nB\t5\nB\t6\n";
        case "heatmap":
        case "matrix":
          return "gene\tS1\tS2\tS3\nG1\t1.0\t4.0\t2.0\nG2\t3.5\t2.1\t0.9\nG3\t0.5\t1.2\t3.8\n";
        case "lollipop":
        case "clinical":
          return "label\tvalue\nL1\t2.4\nL2\t-1.1\nL3\t0.6\n";
        case "tree":
        case "phylo":
          return "id\tparent\tlabel\nroot\t\tRoot\nn1\troot\tClade A\nn2\troot\tClade B\nn3\tn1\tLeaf A1\n";
        case "track":
          return "chrom\tstart\tend\tscore\nchr1\t100\t220\t0.6\nchr1\t400\t640\t1.4\nchr2\t80\t190\t0.2\n";
        case "network":
          return "from\tto\tweight\nA\tB\t2\nB\tC\t1\nA\tC\t3\n";
        case "set":
          return "id\tsetA\tsetB\nx1\t1\t0\nx2\t1\t1\nx3\t0\t1\n";
        case "sankey":
          return "from\tto\tweight\tfromLayer\ttoLayer\nL1a\tL2a\t5\t0\t1\nL1a\tL2b\t3\t0\t1\nL1b\tL2a\t2\t0\t1\n";
        case "composition":
          return "label\tT_cells\tB_cells\tMono\nS1\t40\t35\t25\nS2\t55\t20\t25\n";
        case "radial":
          return "axis\ta1\ta2\ta3\ns1\t2.0\t3.5\t1.2\ns2\t1.1\t2.8\t3.3\n";
        case "survival":
          return "time\tevent\tgroup\n12\t1\tA\n24\t0\tA\n18\t1\tB\n30\t0\tB\n48\t1\tA\n42\t1\tB\n";
        case "gwas":
          return "chrom\tpos\tneglog\nchr1\t101\t2.1\nchr1\t404\t4.7\nchr2\t77\t1.3\n";
        case "diagnostic":
          return "fpr\ttpr\n0.0\t0.0\n0.2\t0.6\n0.5\t0.8\n1.0\t1.0\n";
        case "spc":
          return "i\tvalue\n1\t10.2\n2\t10.8\n3\t11.4\n4\t10.1\n";
        case "spatial":
          return "id\tx\ty\tgroup\nc1\t1.2\t-0.3\tT\nc2\t-0.5\t0.8\tB\n";
        case "scatter3d":
        case "molecule":
        case "atomic3d":
        case "msa":
          return "id\tx\ty\tgroup\nm1\t1.0\t2.0\tA\nm2\t2.0\t1.0\tA\nm3\t3.0\t3.0\tB\n";
        default: {
          const missing: never = plotFamily(kind);
          throw new Error(`add a publication sample for plot family ${String(missing)}`);
        }
      }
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
