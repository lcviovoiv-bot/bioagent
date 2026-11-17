import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { renderPlotScript } from "../src/lib/execution/customer-code";
import { runPlot } from "../src/lib/plot/run";
import { runPlotIsolated } from "../src/lib/plot/isolated";

const N = 64_000;

function syntheticDeg(rows = N): string {
  const lines = ["gene\tbaseMean\tlog2FC\tpvalue\tpadj\tsymbol"];
  for (let i = 0; i < rows; i++) {
    const log2fc = ((i % 200) - 100) / 25;
    let padj: string;
    if (i < 30) padj = "0";
    else if (i % 50 === 0) padj = "NA";
    else if (i === 40) padj = "1e-320";
    else if (i < 800) padj = (1e-6 / (i + 1)).toExponential(3);
    else padj = (0.2 + (i / rows) * 0.7).toFixed(4);
    lines.push(
      `ENSG${String(i).padStart(11, "0")}\t${(10 + (i % 100)).toFixed(2)}\t${log2fc.toFixed(4)}\t${padj}\t${padj}\tGENE${i}`,
    );
  }
  return lines.join("\n") + "\n";
}

function decodePng(png: Buffer): { width: number; height: number; rgb: Buffer } {
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 3;
  const idats: Buffer[] = [];
  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString("latin1");
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      channels = data[9] === 6 ? 4 : 3;
    } else if (type === "IDAT") {
      idats.push(Buffer.from(data));
    } else if (type === "IEND") break;
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idats));
  const stride = width * channels;
  const rgb = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1;
    for (let x = 0; x < width; x++) {
      const src = row + x * channels;
      const dst = (y * width + x) * 3;
      rgb[dst] = raw[src];
      rgb[dst + 1] = raw[src + 1];
      rgb[dst + 2] = raw[src + 2];
    }
  }
  return { width, height, rgb };
}

function inkIn(rgb: Buffer, width: number, x0: number, y0: number, x1: number, y1: number): number {
  let n = 0;
  for (let y = y0; y < y1; y += 3) {
    for (let x = x0; x < x1; x += 3) {
      const i = (y * width + x) * 3;
      if (rgb[i] !== 255 || rgb[i + 1] !== 255 || rgb[i + 2] !== 255) n += 1;
    }
  }
  return n;
}

function assertPublicationVolcano(svg: string, table: string, summary: string, index: string, png: Buffer, plotted: number) {
  assert.match(svg, /<svg\b/);
  assert.equal(/<!DOCTYPE/i.test(svg), false, "external SVG doctype breaks <img> thumbnails");
  assert.equal(svg.slice(0, svg.search(/<svg\b/)).includes("<?xml"), false);
  assert.match(svg, /DejaVu Sans|font-family/);
  assert.match(svg, /log2 fold change/);
  assert.match(svg, /-log10 adjusted p/);
  assert.match(svg, /stroke-dasharray/);
  assert.match(svg, /Volcano plot/);
  assert.match(svg, /Up /);
  assert.match(svg, /Down /);
  assert.match(svg, /NS /);
  assert.match(svg, /GENE0/);
  assert.equal(svg.includes("Infinity"), false);
  assert.equal(svg.includes("NaN"), false);
  assert.match(svg, new RegExp(`n_plotted=${plotted}`));
  const dataRows = table.trim().split("\n");
  assert.equal(dataRows[0], "gene\tsymbol\tbaseMean\tlog2FC\tpvalue\tpadj\tnegLog10Padj\tcategory");
  assert.equal(dataRows.length, N + 1);
  assert.equal(dataRows.some((line) => line.endsWith("\tup")), true);
  assert.equal(dataRows.some((line) => line.endsWith("\tdown")), true);
  assert.equal(dataRows.some((line) => line.endsWith("\tns")), true);
  assert.equal(dataRows.some((line) => line.endsWith("\tna")), true);
  const categories = dataRows.slice(1).map((line) => line.split("\t").at(-1));
  assert.equal(categories.filter((item) => item === "up" || item === "down" || item === "ns" || item === "na").length, N);
  assert.equal(table.includes("n_features"), false);
  assert.match(summary, /n_genes\t64000/);
  assert.match(summary, new RegExp(`n_plotted\t${plotted}`));
  assert.match(summary, /n_padj_capped\t/);
  assert.match(summary, /capped at/);
  assert.match(summary, /deg\.tsv|table\.tsv|input/);
  assert.match(index, /volcano\.svg/);
  assert.match(index, /volcano\.png/);
  assert.match(index, /volcano\.pdf/);
  assert.equal(index.includes("未生成图片"), false);
  const decoded = decodePng(png);
  assert.ok(decoded.width >= 2400, `png width ${decoded.width}`);
  assert.ok(decoded.height >= 1800, `png height ${decoded.height}`);
  const upper = inkIn(decoded.rgb, decoded.width, 200, 140, 1900, 860);
  const lower = inkIn(decoded.rgb, decoded.width, 200, 900, 1900, 1600);
  assert.ok(upper > 20, `upper half ink ${upper}`);
  assert.ok(lower > 20, `lower half ink ${lower}`);
}

describe("publication volcano", () => {
  it("plots a 64k DEG table with padj=0 rows inside the child-process runner", async () => {
    const text = syntheticDeg();
    const workDir = await mkdtemp(join(tmpdir(), "volcano-64k-"));
    const started = Date.now();
    const result = await runPlotIsolated({
      workDir,
      kind: "volcano",
      sourceText: text,
      outDir: join(workDir, "out"),
      sourceName: "deg.tsv",
    });
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 60_000, `64k volcano took ${elapsed}ms`);
    const plotted = text.split("\n").filter((line) => line.startsWith("ENSG") && !line.includes("\tNA\t")).length;
    assert.match(result.log, new RegExp(`genes=${plotted}`));
    assert.match(result.log, /isolation=/);
    const out = join(workDir, "out");
    const svg = await readFile(join(out, "volcano.svg"), "utf8");
    const table = await readFile(join(out, "results", "result.tsv"), "utf8");
    const summary = await readFile(join(out, "results", "summary.tsv"), "utf8");
    const index = await readFile(join(out, "figures", "FIGURE_INDEX.md"), "utf8");
    const png = await readFile(join(out, "volcano.png"));
    assertPublicationVolcano(svg, table, summary, index, png, plotted);
    assert.match(summary, /deg\.tsv/);
    assert.match(await readFile(join(out, "REPORT.md"), "utf8"), /deg\.tsv/);
  });

  it("rewrites the same 64k table from plot_figures.py without a placeholder result", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "volcano-py-"));
    await mkdir(join(workDir, "in"), { recursive: true });
    await mkdir(join(workDir, "out"), { recursive: true });
    await mkdir(join(workDir, "code"), { recursive: true });
    await writeFile(join(workDir, "in", "table.tsv"), syntheticDeg(), "utf8");
    const script = renderPlotScript();
    assert.equal(script.includes("[:400]"), false);
    assert.match(script, /步骤 1/);
    assert.match(script, /步骤 3/);
    assert.equal(script.includes("n_features"), false);
    assert.equal(script.includes("5x7"), false);
    await writeFile(join(workDir, "code", "plot_figures.py"), script, "utf8");
    await writeFile(
      join(workDir, "code", "params.json"),
      JSON.stringify({ figure: { kind: "volcano", padj: 0.05, absLog2Fc: 1, topN: 10, title: "Volcano plot", inputName: "deg.tsv" } }),
      "utf8",
    );
    const started = Date.now();
    const run = spawnSync("python3", ["code/plot_figures.py"], { cwd: workDir, encoding: "utf8" });
    const elapsed = Date.now() - started;
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.ok(elapsed < 20_000, `python 64k volcano took ${elapsed}ms`);
    const svg = await readFile(join(workDir, "out", "figures", "volcano.svg"), "utf8");
    const table = await readFile(join(workDir, "out", "results", "result.tsv"), "utf8");
    const summary = await readFile(join(workDir, "out", "results", "summary.tsv"), "utf8");
    const index = await readFile(join(workDir, "out", "figures", "FIGURE_INDEX.md"), "utf8");
    const png = await readFile(join(workDir, "out", "figures", "volcano.png"));
    const plotted = syntheticDeg().split("\n").filter((line) => line.startsWith("ENSG") && !line.includes("\tNA\t")).length;
    assertPublicationVolcano(svg, table, summary, index, png, plotted);
    assert.match(await readFile(join(workDir, "out", "REPORT.md"), "utf8"), /作图参数/);
    assert.match(summary, /deg\.tsv/);
  });

  it("writes real bar and pca tables instead of a heritability placeholder", async () => {
    const barDir = await mkdtemp(join(tmpdir(), "plot-bar-"));
    const bar = await runPlot({
      kind: "bar",
      sourceText: "lab\tvalue\nAlpha\t3\nBeta\t1\n",
      outDir: barDir,
      sourceName: "counts.tsv",
    });
    const barTable = await readFile(join(barDir, "results", "result.tsv"), "utf8");
    assert.match(barTable, /Alpha\t3/);
    assert.equal(barTable.includes("n_features"), false);
    assert.match(await readFile(join(barDir, "figures", "FIGURE_INDEX.md"), "utf8"), /bar\.svg/);
    assert.match(bar.log, /kind=bar/);

    const pcaDir = await mkdtemp(join(tmpdir(), "plot-pca-"));
    const matrix = [
      "gene\ts1\ts2\ts3\ts4",
      "g1\t100\t110\t10\t12",
      "g2\t5\t6\t80\t90",
      "g3\t40\t42\t41\t39",
      "g4\t3\t4\t60\t70",
    ].join("\n") + "\n";
    await runPlot({ kind: "pca", sourceText: matrix, outDir: pcaDir, sourceName: "matrix.tsv" });
    const pcaTable = await readFile(join(pcaDir, "results", "result.tsv"), "utf8");
    assert.match(pcaTable, /^sample\tPC1\tPC2/);
    assert.equal(pcaTable.includes("sample\tmean"), false, "pca must not be the old sample-mean bar chart");
    const rows = pcaTable.trim().split("\n").slice(1).map((r) => r.split("\t"));
    assert.equal(rows.length, 4);
    // s1/s2 and s3/s4 are two clear clusters, so PC1 must separate them.
    const pc1 = Object.fromEntries(rows.map((r) => [r[0], Number(r[1])]));
    assert.ok(Math.sign(pc1.s1) === Math.sign(pc1.s2) && Math.sign(pc1.s3) === Math.sign(pc1.s4));
    assert.notEqual(Math.sign(pc1.s1), Math.sign(pc1.s3));
    const pcaSummary = await readFile(join(pcaDir, "results", "summary.tsv"), "utf8");
    assert.match(pcaSummary, /variance_pc1\t0\.\d+/);
    const pcaSvg = await readFile(join(pcaDir, "pca.svg"), "utf8");
    assert.match(pcaSvg, /PC1 \(\d+\.\d% variance\)/);
    await assert.rejects(
      runPlot({ kind: "pca", sourceText: "gene\ts1\ts2\ng1\t1\t4\ng2\t3\t2\n", outDir: pcaDir }),
      /至少 3 个样本/,
    );

    const workDir = await mkdtemp(join(tmpdir(), "plot-py-bar-"));
    await mkdir(join(workDir, "in"), { recursive: true });
    await mkdir(join(workDir, "out"), { recursive: true });
    await mkdir(join(workDir, "code"), { recursive: true });
    await writeFile(join(workDir, "in", "bars.tsv"), "lab\tvalue\nAlpha\t4\nBeta\t2\n", "utf8");
    await writeFile(join(workDir, "code", "plot_figures.py"), renderPlotScript(), "utf8");
    await writeFile(
      join(workDir, "code", "params.json"),
      JSON.stringify({ figure: { kind: "bar", title: "Bar chart", inputName: "bars.tsv" } }),
      "utf8",
    );
    const run = spawnSync("python3", ["code/plot_figures.py"], { cwd: workDir, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const table = await readFile(join(workDir, "out", "results", "result.tsv"), "utf8");
    assert.match(table, /Alpha\t4/);
    assert.equal(table.includes("n_features"), false);
  });

  it("plots a small airway-shaped table, dropping NA and capping pvalue 0", async () => {
    const text = [
      "gene\tbaseMean\tlog2FC\tpvalue\tpadj",
      "ENSG00000003096\t383.312\t-1.0241\t1.000e-12\t4.273e-10",
      "ENSG00000070388\t5.807\t2.7366\t1.000e-12\t4.273e-10",
      "ENSG00000198804\t12.500\t0.2000\t0.400\t0.800",
      "ENSG00000200000\t8.000\t3.1000\t0\t0",
      "ENSG00000200001\t1.000\t-2.5000\tNA\tNA",
    ].join("\n") + "\n";
    const outDir = await mkdtemp(join(tmpdir(), "volcano-airway-sample-"));
    const result = await runPlot({
      kind: "volcano",
      sourceText: text,
      outDir,
      sourceName: "deg.tsv",
      title: "Airway treated vs untreated",
    });
    assert.match(result.log, /genes=4/);
    assert.match(result.log, /capped=1/);
    const svg = await readFile(result.file, "utf8");
    assert.match(svg, /DejaVu Sans/);
    assert.match(svg, /ENSG00000003096/);
    assert.match(svg, /Airway treated vs untreated/);
    assert.equal(svg.includes("ENSG00000200001"), false);
    const table = await readFile(join(outDir, "results", "result.tsv"), "utf8");
    assert.match(table, /ENSG00000003096\t\t383\.312\t-1\.0241/);
    assert.match(table, /ENSG00000070388.*\tup$/m);
    assert.match(table, /ENSG00000003096.*\tdown$/m);
    assert.match(table, /ENSG00000200000.*\tup$/m);
    assert.match(table, /ENSG00000200001.*\tna$/m);
    const summary = await readFile(join(outDir, "results", "summary.tsv"), "utf8");
    assert.match(summary, /n_na\t1/);
    assert.match(summary, /n_padj_capped\t1/);
    assert.match(summary, /deg\.tsv/);
    const png = await readFile(join(outDir, "volcano.png"));
    const decoded = decodePng(png);
    assert.ok(decoded.width >= 2400 && decoded.height >= 1800);
    const pdf = await readFile(join(outDir, "volcano.pdf"));
    assert.equal(pdf.subarray(0, 4).toString("utf8"), "%PDF");
    const index = await readFile(join(outDir, "figures", "FIGURE_INDEX.md"), "utf8");
    assert.match(index, /volcano\.svg/);
    assert.match(index, /volcano\.png/);
    assert.match(index, /volcano\.pdf/);
    assert.equal(index.includes("未生成图片"), false);
  });
});
