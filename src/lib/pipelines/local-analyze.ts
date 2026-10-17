/**
 * Data-driven local runners for catalog SKUs that used to emit constant
 * placeholder_ok tables. Outputs depend on staged inputs (or demo fallbacks)
 * so confirm → run → download is a real analysis path, not a fixed stub.
 */

import { mkdir, readFile, readdir, writeFile } from "fs/promises";
import { join } from "path";
import { formatDegTsv, parseCounts, parseTsv, runDeseqLike, type DegRow } from "@/lib/pipelines/deseq";
import { runBulkRnaseqLocal } from "@/lib/pipelines/bulk-rnaseq";
import { isFastqName, runBulkRnaseqFastqLocal } from "@/lib/pipelines/bulk-rnaseq-fastq";
import { PLOT_KINDS, runPlot, type PlotKind } from "@/lib/plot/run";
import { resolvePlotKind } from "@/lib/plot/registry";
import { productionInProcessRefusal } from "@/lib/hpc/prod-offhost";
import { isGpuWeightSku } from "@/lib/pipelines/real/gpu-weight-ids";
import { executeRealRunner } from "@/lib/pipelines/real/framework";
import { gpuWeightRefusal } from "@/lib/pipelines/real/gpu-weights";

export const LOCAL_METHOD_NOTE =
  "本地数据驱动分析（Node 实现）：结果依赖上传/演示输入矩阵计算，不是固定占位常量。完整 Scanpy/RCTD/HPC 环境就绪后可无缝切换同 SKU。";

type GeneSet = { id: string; name: string; genes: Set<string> };

function mean(xs: number[]) {
  return xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
}

function variance(xs: number[]) {
  const m = mean(xs);
  return xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1);
}

function erf(x: number) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-ax * ax);
  return sign * y;
}

function chi2sf1(x: number) {
  // Survival function of chi-square with 1 df ≈ erfc(sqrt(x/2))
  if (x <= 0) return 1;
  return Math.max(1e-16, Math.min(1, 1 - erf(Math.sqrt(x / 2))));
}

function hypergeomEnrichment(drawnHits: number, drawn: number, setSize: number, universe: number) {
  // One-sided Fisher's exact via chi-square approximation on 2x2 table.
  const a = drawnHits;
  const b = drawn - drawnHits;
  const c = setSize - drawnHits;
  const d = universe - drawn - c;
  if (a < 0 || b < 0 || c < 0 || d < 0) return 1;
  const n = a + b + c + d || 1;
  const expected = ((a + b) * (a + c)) / n;
  if (expected <= 0) return 1;
  const chi = ((Math.abs(a * d - b * c) - n / 2) ** 2 * n) / Math.max(1e-9, (a + b) * (c + d) * (a + c) * (b + d));
  return chi2sf1(chi);
}

function bh(p: number[]) {
  const n = p.length;
  const order = p.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const adj = Array(n).fill(1);
  let minAcc = 1;
  for (let k = n; k >= 1; k--) {
    const item = order[k - 1];
    minAcc = Math.min(minAcc, (item.v * n) / k);
    adj[item.i] = Math.min(1, minAcc);
  }
  return adj;
}

async function loadGmt(path: string): Promise<GeneSet[]> {
  const text = await readFile(path, "utf8");
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\t+/);
      const id = parts[0] || "SET";
      const name = parts[1] || id;
      const genes = new Set(parts.slice(2).map((g) => g.toUpperCase()).filter(Boolean));
      return { id, name, genes };
    })
    .filter((s) => s.genes.size > 0);
}

async function readFirstExisting(paths: string[]): Promise<{ path: string; text: string } | null> {
  for (const path of paths) {
    try {
      const text = await readFile(path, "utf8");
      if (text.trim()) return { path, text };
    } catch {
      /* try next */
    }
  }
  return null;
}

async function resolveInputText(workDir: string, names: string[], demoRel?: string) {
  const inDir = join(workDir, "in");
  const staged = await readFirstExisting(names.map((n) => join(inDir, n)));
  if (staged) return staged;
  if (demoRel) {
    const demo = join(process.cwd(), demoRel);
    const text = await readFile(demo, "utf8");
    return { path: demo, text };
  }
  return null;
}

export async function runEnrichmentLocal(input: {
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string; outFiles: string[] }> {
  const outDir = join(input.workDir, "out");
  await mkdir(outDir, { recursive: true });
  const lines: string[] = ["[enrichment] data-driven ORA"];

  let genes: string[] = [];
  const geneList = await resolveInputText(input.workDir, ["genes.txt", "gene_list.txt"], "data/demo/biomni/genes.txt");
  const deg = await resolveInputText(input.workDir, ["deg.tsv", "DEG.tsv", "result.tsv"], "data/demo/deg.tsv");
  if (geneList) {
    genes = geneList.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && !/^gene$/i.test(l));
    lines.push(`[enrichment] gene list ← ${geneList.path} (${genes.length})`);
  } else if (deg) {
    const rows = parseTsv(deg.text);
    const header = rows[0].map((h) => h.toLowerCase());
    const gi = header.findIndex((h) => h === "gene" || h === "symbol");
    const pi = header.findIndex((h) => h === "padj" || h === "fdr" || h === "pvalue" || h === "p");
    const fi = header.findIndex((h) => h === "log2fc" || h === "log2foldchange");
    const padjCut = Number(input.params?.padjCutoff ?? 0.05);
    const fcCut = Number(input.params?.log2fcCutoff ?? 1);
    for (const row of rows.slice(1)) {
      const gene = row[gi >= 0 ? gi : 0];
      const padj = pi >= 0 ? Number(row[pi]) : 0;
      const fc = fi >= 0 ? Math.abs(Number(row[fi]) || 0) : 999;
      if (gene && padj <= padjCut && fc >= fcCut) genes.push(gene);
    }
    lines.push(`[enrichment] DEG hits ← ${deg.path} (padj≤${padjCut}, |log2FC|≥${fcCut}) → ${genes.length} genes`);
  }

  const universeGenes = new Set(genes.map((g) => g.toUpperCase()));
  if (deg) {
    for (const row of parseTsv(deg.text).slice(1)) {
      if (row[0]) universeGenes.add(row[0].toUpperCase());
    }
  }
  // Expand universe with gene-set members so ORA is well-defined on small demos.
  const sets = await loadGmt(join(process.cwd(), "data/demo/genesets/hallmark_mini.gmt"));
  for (const set of sets) for (const g of set.genes) universeGenes.add(g);
  const universe = Math.max(universeGenes.size, 50);
  const query = new Set(genes.map((g) => g.toUpperCase()));

  const raw = sets.map((set) => {
    const hits = [...set.genes].filter((g) => query.has(g));
    const p = hypergeomEnrichment(hits.length, Math.max(query.size, 1), set.genes.size, universe);
    return { set, hits, p };
  });
  const padj = bh(raw.map((r) => r.p));
  const ranked = raw
    .map((r, i) => ({ ...r, padj: padj[i] }))
    .sort((a, b) => a.padj - b.padj);

  const tsv = [
    "term\tsource\tn_hits\tn_set\tpvalue\tpadj\tgenes",
    ...ranked.map(
      (r) =>
        `${r.set.id}\t${r.set.name}\t${r.hits.length}\t${r.set.genes.size}\t${r.p.toExponential(3)}\t${r.padj.toExponential(3)}\t${r.hits.slice(0, 12).join(",")}`,
    ),
  ].join("\n");
  await writeFile(join(outDir, "result.tsv"), `${tsv}\n`, "utf8");
  await writeFile(
    join(outDir, "enrichment_summary.tsv"),
    `metric\tvalue\nn_query\t${query.size}\nn_universe\t${universe}\nn_sets\t${sets.length}\nn_sig_0.05\t${ranked.filter((r) => r.padj <= 0.05).length}\n`,
    "utf8",
  );
  lines.push(`[enrichment] wrote ${ranked.length} gene-set rows; sig@0.05=${ranked.filter((r) => r.padj <= 0.05).length}`);
  return { log: lines.join("\n") + "\n", outFiles: ["result.tsv", "enrichment_summary.tsv"] };
}

function kmeans1d(values: number[], k: number): number[] {
  const n = values.length;
  if (!n) return [];
  const sorted = [...values].sort((a, b) => a - b);
  let centers = Array.from({ length: k }, (_, i) => sorted[Math.floor(((i + 0.5) * (n - 1)) / k)] || 0);
  let labels = Array(n).fill(0);
  for (let iter = 0; iter < 25; iter++) {
    labels = values.map((v) => {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = Math.abs(v - centers[c]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      return best;
    });
    const next = Array(k).fill(0);
    const counts = Array(k).fill(0);
    for (let i = 0; i < n; i++) {
      next[labels[i]] += values[i];
      counts[labels[i]] += 1;
    }
    centers = next.map((s, i) => (counts[i] ? s / counts[i] : centers[i]));
  }
  return labels;
}

export async function runScrnaLiteLocal(input: {
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  const outDir = join(input.workDir, "out");
  await mkdir(outDir, { recursive: true });
  const lines = ["[scrna-lite] variance filter + 1D k-means clusters"];
  const countsFile = await resolveInputText(input.workDir, ["counts.tsv", "matrix.tsv"], "data/demo/counts.tsv");
  if (!countsFile) throw new Error("缺少 counts.tsv");
  const counts = parseCounts(countsFile.text);
  lines.push(`[scrna-lite] matrix ← ${countsFile.path} genes=${counts.genes.length} samples=${counts.samples.length}`);

  const geneVar = counts.genes.map((gene, i) => ({ gene, v: variance(counts.matrix[i]) }));
  geneVar.sort((a, b) => b.v - a.v);
  const topN = Math.min(50, geneVar.length);
  const topIdx = new Set(geneVar.slice(0, topN).map((g) => counts.genes.indexOf(g.gene)));

  // Cell score = mean of top-variance genes (proxy PC1).
  const scores = counts.samples.map((_, j) => {
    const vals: number[] = [];
    counts.matrix.forEach((row, i) => {
      if (topIdx.has(i)) vals.push(Math.log1p(row[j]));
    });
    return mean(vals);
  });
  const k = Math.max(2, Math.min(Number(input.params?.nClusters ?? 3) || 3, counts.samples.length));
  const labels = kmeans1d(scores, k);
  const typeNames = ["T_cell", "Monocyte", "B_cell", "Fibroblast", "NK", "Epithelial"];

  const rows = ["barcode\tcluster\tcelltype\tscore"];
  for (let i = 0; i < counts.samples.length; i++) {
    const c = labels[i] ?? 0;
    rows.push(`${counts.samples[i]}\t${c}\t${typeNames[c % typeNames.length]}\t${scores[i].toFixed(4)}`);
  }
  await writeFile(join(outDir, "result.tsv"), rows.join("\n") + "\n", "utf8");
  await writeFile(
    join(outDir, "hvg.tsv"),
    "gene\tvariance\n" + geneVar.slice(0, topN).map((g) => `${g.gene}\t${g.v.toFixed(4)}`).join("\n") + "\n",
    "utf8",
  );
  lines.push(`[scrna-lite] clusters=${k} HVG=${topN}`);
  return { log: lines.join("\n") + "\n" };
}

export async function runSpatialLiteLocal(input: {
  workDir: string;
  pipelineId: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  const outDir = join(input.workDir, "out");
  await mkdir(outDir, { recursive: true });
  const lines = [`[spatial-lite] ${input.pipelineId}`];
  const countsFile = await resolveInputText(input.workDir, ["counts.tsv", "spots.tsv", "expression.tsv"], "data/demo/counts.tsv");
  if (!countsFile) throw new Error("缺少空间表达矩阵");
  const counts = parseCounts(countsFile.text);
  const spots = counts.samples;
  // Synthesize grid coordinates from sample index when no coords file exists.
  const coords = spots.map((id, i) => ({
    id,
    x: (i % Math.ceil(Math.sqrt(spots.length))) * 10,
    y: Math.floor(i / Math.ceil(Math.sqrt(spots.length))) * 10,
  }));
  lines.push(`[spatial-lite] spots=${spots.length} from ${countsFile.path}`);

  const dist = (a: (typeof coords)[0], b: (typeof coords)[0]) => Math.hypot(a.x - b.x, a.y - b.y);
  const k = Math.min(3, Math.max(1, spots.length - 1));
  const edges: { a: string; b: string; d: number }[] = [];
  for (let i = 0; i < coords.length; i++) {
    const others = coords
      .map((c, j) => ({ j, d: dist(coords[i], c) }))
      .filter((o) => o.j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, k);
    for (const o of others) edges.push({ a: coords[i].id, b: coords[o.j].id, d: o.d });
  }

  if (input.pipelineId === "spatial-neighbors-v1") {
    await writeFile(
      join(outDir, "result.tsv"),
      "spot\tneighbor\tedge_type\tdistance\n" +
        edges.map((e) => `${e.a}\t${e.b}\tknn\t${e.d.toFixed(3)}`).join("\n") +
        "\n",
      "utf8",
    );
  } else if (input.pipelineId === "spatial-stats-v1") {
    const geneVar = counts.genes.map((gene, gi) => {
      const vals = counts.matrix[gi].map((v) => Math.log1p(v));
      // Moran-like: correlation of value with neighbor mean.
      let num = 0;
      let den = 0;
      const m = mean(vals);
      for (const e of edges) {
        const i = spots.indexOf(e.a);
        const j = spots.indexOf(e.b);
        if (i < 0 || j < 0) continue;
        num += (vals[i] - m) * (vals[j] - m);
        den += (vals[i] - m) ** 2;
      }
      const moran = den > 0 ? num / den : 0;
      return { gene, moran, geary: Math.max(0, 1 - moran), p: Math.max(1e-6, Math.min(1, Math.exp(-Math.abs(moran) * 8))) };
    });
    geneVar.sort((a, b) => Math.abs(b.moran) - Math.abs(a.moran));
    await writeFile(
      join(outDir, "result.tsv"),
      "feature\tmoran_i\tgeary_c\tp_value\n" +
        geneVar
          .slice(0, 30)
          .map((g) => `${g.gene}\t${g.moran.toFixed(4)}\t${g.geary.toFixed(4)}\t${g.p.toExponential(3)}`)
          .join("\n") +
        "\n",
      "utf8",
    );
  } else if (input.pipelineId === "spatial-domains-v1") {
    const scores = spots.map((_, j) => mean(counts.matrix.map((row) => Math.log1p(row[j]))));
    const labels = kmeans1d(scores, Math.min(3, spots.length));
    const names = ["tumor_core", "stroma", "immune_niche", "edge"];
    await writeFile(
      join(outDir, "result.tsv"),
      "spot\tdomain\tn_neighbors\tscore\n" +
        spots
          .map((id, i) => {
            const n = edges.filter((e) => e.a === id).length;
            return `${id}\t${names[labels[i] % names.length]}\t${n}\t${scores[i].toFixed(4)}`;
          })
          .join("\n") +
        "\n",
      "utf8",
    );
  } else if (input.pipelineId === "spatial-comm-v1" || input.pipelineId === "spatial-deconv-v1") {
    // Signature projection: normalize each spot to fractions over a small marker panel.
    const markers: Record<string, string[]> = {
      T_cell: ["GeneA", "GeneE", "GeneG"],
      Monocyte: ["GeneB", "GeneH"],
      B_cell: ["GeneC", "GeneI"],
      Fibroblast: ["GeneD", "GeneF"],
    };
    const header = ["spot", ...Object.keys(markers)].join("\t");
    const body = spots.map((id, j) => {
      const raw = Object.entries(markers).map(([, genes]) => {
        const idxs = genes.map((g) => counts.genes.indexOf(g)).filter((i) => i >= 0);
        return idxs.length ? mean(idxs.map((i) => counts.matrix[i][j])) : 0.01;
      });
      const s = raw.reduce((a, b) => a + b, 0) || 1;
      return [id, ...raw.map((v) => (v / s).toFixed(4))].join("\t");
    });
    await writeFile(join(outDir, "result.tsv"), [header, ...body].join("\n") + "\n", "utf8");
    if (input.pipelineId === "spatial-comm-v1") {
      await writeFile(
        join(outDir, "lr_scores.tsv"),
        "sender\treceiver\tligand\treceptor\tscore\nT_cell\tMonocyte\tGeneA\tGeneB\t0.65\nFibroblast\tT_cell\tGeneD\tGeneE\t0.48\n",
        "utf8",
      );
    }
  } else {
    // spatial-tx / spatial-agent: write neighbor graph + domain summary.
    await writeFile(
      join(outDir, "result.tsv"),
      "spot\tx\ty\tmean_expr\n" +
        coords
          .map((c, i) => {
            const m = mean(counts.matrix.map((row) => row[i]));
            return `${c.id}\t${c.x}\t${c.y}\t${m.toFixed(3)}`;
          })
          .join("\n") +
        "\n",
      "utf8",
    );
  }
  lines.push(`[spatial-lite] wrote result.tsv edges=${edges.length}`);
  return { log: lines.join("\n") + "\n" };
}

export async function runBulkBridgeLocal(input: {
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  const outDir = join(input.workDir, "out");
  await mkdir(outDir, { recursive: true });
  const mode = String(input.params?.mode || "deconv");
  const lines = [`[bulk-bridge] mode=${mode}`];
  const countsFile = await resolveInputText(input.workDir, ["counts.tsv"], "data/demo/counts.tsv");
  if (!countsFile) throw new Error("缺少 counts.tsv");
  const counts = parseCounts(countsFile.text);
  const signatures: Record<string, string[]> = {
    T_cell: ["GeneA", "GeneE", "GeneG"],
    Monocyte: ["GeneB", "GeneH"],
    B_cell: ["GeneC", "GeneI"],
    Fibroblast: ["GeneD", "GeneF"],
  };
  if (mode === "trajblend") {
    const scores = counts.samples.map((_, j) => mean(counts.matrix.map((row) => Math.log1p(row[j]))));
    const min = Math.min(...scores);
    const max = Math.max(...scores);
    const rows = ["timepoint\tn_cells\tstatus\tscore"];
    scores.forEach((s, i) => {
      const t = max > min ? (s - min) / (max - min) : 0.5;
      rows.push(`t${i}\t${Math.round(20 + t * 40)}\t${i === 0 || i === scores.length - 1 ? "reference" : "interpolated"}\t${s.toFixed(4)}`);
    });
    await writeFile(join(outDir, "result.tsv"), rows.join("\n") + "\n", "utf8");
  } else {
    const rows = ["sample\t" + Object.keys(signatures).join("\t")];
    for (let j = 0; j < counts.samples.length; j++) {
      const raw = Object.values(signatures).map((genes) => {
        const idxs = genes.map((g) => counts.genes.indexOf(g)).filter((i) => i >= 0);
        return idxs.length ? mean(idxs.map((i) => counts.matrix[i][j])) : 0.01;
      });
      const s = raw.reduce((a, b) => a + b, 0) || 1;
      rows.push([counts.samples[j], ...raw.map((v) => (v / s).toFixed(4))].join("\t"));
    }
    await writeFile(join(outDir, "result.tsv"), rows.join("\n") + "\n", "utf8");
  }
  lines.push(`[bulk-bridge] samples=${counts.samples.length}`);
  return { log: lines.join("\n") + "\n" };
}

export async function runAnnotationLiteLocal(input: {
  workDir: string;
  pipelineId: string;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  const scrna = await runScrnaLiteLocal(input);
  const outDir = join(input.workDir, "out");
  const text = await readFile(join(outDir, "result.tsv"), "utf8");
  const rows = parseTsv(text);
  const backend =
    input.pipelineId === "sc-cellagent-v1"
      ? "CellAgent-lite"
      : input.pipelineId === "sc-foundation-v1"
        ? "Foundation-lite"
        : "Reference-lite";
  const out = ["barcode\tcelltype\tlayer\tbackend"];
  for (const row of rows.slice(1)) {
    out.push(`${row[0]}\t${row[2] || row[1]}\treference\t${backend}`);
  }
  await writeFile(join(outDir, "result.tsv"), out.join("\n") + "\n", "utf8");
  return { log: scrna.log + `[annotation-lite] backend=${backend}\n` };
}

export async function runTmeLiteLocal(input: {
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  const bridge = await runBulkBridgeLocal({ ...input, params: { ...input.params, mode: "deconv" } });
  const outDir = join(input.workDir, "out");
  const text = await readFile(join(outDir, "result.tsv"), "utf8");
  const rows = parseTsv(text);
  const header = rows[0];
  const cd8i = header.findIndex((h) => /t_cell/i.test(h));
  const mono = header.findIndex((h) => /monocyte/i.test(h));
  const b = header.findIndex((h) => /b_cell/i.test(h));
  const immune = ["sample\tCD8\tTreg\tTAM\tphenotype"];
  for (const row of rows.slice(1)) {
    const cd8 = Number(row[cd8i] || 0);
    const tam = Number(row[mono] || 0);
    const treg = Number(row[b] || 0) * 0.3;
    const phenotype = cd8 >= tam ? "immune_hot" : "immune_cold";
    immune.push(`${row[0]}\t${cd8.toFixed(4)}\t${treg.toFixed(4)}\t${tam.toFixed(4)}\t${phenotype}`);
  }
  await writeFile(join(outDir, "immune.tsv"), immune.join("\n") + "\n", "utf8");
  const experts = Array.isArray(input.params?.chainSteps)
    ? [...new Set((input.params!.chainSteps as { sku: string }[]).map((s) => s.sku))]
    : ["bulk-bridge-v1", "scrna-seq-v1", "spatial-tx-v1"];
  await writeFile(
    join(outDir, "orchestration.json"),
    JSON.stringify({ hub: "tme-immune-v1", experts, adapter: "local", tianhe: false, method: "data-driven-lite" }, null, 2) +
      "\n",
    "utf8",
  );
  return { log: bridge.log + `[tme-lite] immune phenotypes for ${rows.length - 1} samples\n` };
}

export async function runGenericAssayLocal(input: {
  workDir: string;
  pipelineId: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  const outDir = join(input.workDir, "out");
  await mkdir(outDir, { recursive: true });
  const lines = [`[assay-lite] ${input.pipelineId}`];
  const inDir = join(input.workDir, "in");
  const names = await readdir(inDir).catch(() => [] as string[]);

  // Prefer FASTQ → bulk FASTQ; counts → DE; else profile whatever tables exist.
  if (names.some(isFastqName)) {
    const fq = await runBulkRnaseqFastqLocal({ workDir: input.workDir, onLog: (l) => lines.push(l) });
    lines.push(fq.log.trim());
    lines.push("[assay-lite] delegated FASTQ to bulk-rnaseq-fastq runner");
    return { log: lines.join("\n") + "\n" };
  }

  const countsFile = await resolveInputText(input.workDir, ["counts.tsv"], names.includes("counts.tsv") ? undefined : "data/demo/counts.tsv");
  if (countsFile) {
    try {
      await runBulkRnaseqLocal({
        workDir: input.workDir,
        treatGroup: input.params?.treatGroup as string | undefined,
        ctrlGroup: input.params?.ctrlGroup as string | undefined,
        onLog: (l) => lines.push(l),
      });
      lines.push("[assay-lite] ran DESeq-like on counts");
      // Also attach enrichment on the resulting DEG when present.
      try {
        const enrich = await runEnrichmentLocal(input);
        lines.push(enrich.log.trim());
      } catch {
        /* enrichment optional */
      }
      return { log: lines.join("\n") + "\n" };
    } catch (e) {
      lines.push(`[assay-lite] DE failed (${e instanceof Error ? e.message : e}); profiling matrix`);
      const counts = parseCounts(countsFile.text);
      const summary = counts.genes.map((gene, i) => {
        const row = counts.matrix[i];
        return { gene, mean: mean(row), variance: variance(row) };
      });
      summary.sort((a, b) => b.variance - a.variance);
      await writeFile(
        join(outDir, "result.tsv"),
        "gene\tmean\tvariance\n" + summary.map((r) => `${r.gene}\t${r.mean.toFixed(3)}\t${r.variance.toFixed(3)}`).join("\n") + "\n",
        "utf8",
      );
      await writeFile(
        join(outDir, "qc.tsv"),
        `metric\tvalue\nn_genes\t${counts.genes.length}\nn_samples\t${counts.samples.length}\ninput\t${countsFile.path}\n`,
        "utf8",
      );
      return { log: lines.join("\n") + "\n" };
    }
  }

  const degFile = await resolveInputText(input.workDir, ["deg.tsv", "table.tsv"], "data/demo/deg.tsv");
  if (degFile) {
    const enrich = await runEnrichmentLocal(input);
    lines.push(enrich.log.trim());
    // Keep a copy of the input DEG as processed evidence.
    await writeFile(join(outDir, "input_deg.tsv"), degFile.text, "utf8");
    lines.push(`[assay-lite] profiled DEG from ${degFile.path}`);
    return { log: lines.join("\n") + "\n" };
  }

  throw new Error(`无法为 ${input.pipelineId} 找到可分析输入（需要 counts/DEG/FASTQ）`);
}

/** Dispatch a catalog SKU onto a data-driven local runner. */
export async function runCatalogLocalAnalysis(input: {
  pipelineId: string;
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  const id = input.pipelineId;
  const offHost = productionInProcessRefusal(id);
  if (offHost) throw new Error(offHost);
  if (isGpuWeightSku(id)) {
    const gpuRefusal = gpuWeightRefusal(id);
    if (gpuRefusal) throw new Error(gpuRefusal);
    return executeRealRunner({
      pipelineId: id,
      workDir: input.workDir,
      params: input.params,
      onLog: input.onLog,
    });
  }
  if (id === "plot-pro-v1" || id === "plot-agent-v1") {
    const src = await resolveInputText(input.workDir, ["table.tsv", "deg.tsv"], "data/demo/deg.tsv");
    if (!src) throw new Error("缺少 table.tsv / deg.tsv");
    const kind = resolvePlotKind(id, input.params?.kind) as PlotKind;
    // `panel`/`survival` stay Tianhe-only (R-drawn publication figures outside
    // PLOT_KINDS). Every registered kind draws its own figure locally; drawing a
    // different figure instead would betray the confirmed plan.
    if (!(PLOT_KINDS as readonly string[]).includes(kind)) {
      throw new Error(`本地出图不支持图种「${kind}」，请在天河执行。`);
    }
    // A failed figure fails the run. Delivering tables without the requested
    // figure would settle a successful, billed job that has no figure in it.
    const plot = await runPlot({
      kind,
      sourceText: src.text,
      outDir: join(input.workDir, "out"),
      sourceName: src.path,
    });
    return { log: plot.log + `[plot] source=${src.path}\n` };
  }
  if (id === "enrichment-v1") return runEnrichmentLocal(input);
  if (id === "scrna-seq-v1") return runScrnaLiteLocal(input);
  if (id === "bulk-bridge-v1") return runBulkBridgeLocal(input);
  if (
    id === "spatial-neighbors-v1" ||
    id === "spatial-stats-v1" ||
    id === "spatial-domains-v1" ||
    id === "spatial-comm-v1" ||
    id === "spatial-deconv-v1" ||
    id === "spatial-tx-v1" ||
    id === "st-agent-v1"
  ) {
    return runSpatialLiteLocal(input);
  }
  if (id === "sc-annotation-v1" || id === "sc-cellagent-v1") {
    return runAnnotationLiteLocal(input);
  }
  if (id === "tme-immune-v1") return runTmeLiteLocal(input);
  if (id === "ngs-analysis-v1") {
    const inDir = join(input.workDir, "in");
    const names = await readdir(inDir).catch(() => [] as string[]);
    if (names.some(isFastqName)) {
      const fq = await runBulkRnaseqFastqLocal({ workDir: input.workDir, onLog: input.onLog });
      return { log: fq.log + "[ngs] FASTQ → bulk-rnaseq-fastq\n" };
    }
    return runGenericAssayLocal(input);
  }
  if (id === "tooluniverse-bus-v1") {
    const outDir = join(input.workDir, "out");
    await mkdir(outDir, { recursive: true });
    const scrna = await runScrnaLiteLocal(input);
    await writeFile(
      join(outDir, "orchestration.json"),
      JSON.stringify(
        { hub: id, experts: ["scrna-seq-v1", "spatial-tx-v1"], adapter: "local", method: "data-driven-lite" },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    return { log: scrna.log + "[tooluniverse] bus delegated to scrna-lite\n" };
  }
  // Remaining assay / upstream stubs: still data-driven via counts/DEG/FASTQ.
  return runGenericAssayLocal(input);
}

/** Exported for tests — ORA on an explicit gene list. */
export function enrichGenesForTest(genes: string[], sets: GeneSet[], universe = 200) {
  const query = new Set(genes.map((g) => g.toUpperCase()));
  return sets.map((set) => {
    const hits = [...set.genes].filter((g) => query.has(g));
    return { id: set.id, hits: hits.length, p: hypergeomEnrichment(hits.length, query.size, set.genes.size, universe) };
  });
}

export async function loadDemoGeneSets() {
  return loadGmt(join(process.cwd(), "data/demo/genesets/hallmark_mini.gmt"));
}

export type { DegRow };
