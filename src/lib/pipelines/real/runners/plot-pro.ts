import { seriesColor } from "@/lib/plot/publication-style";
import { volcanoSvg } from "@/lib/plot/run";
import { boxSvg, heatmapSvg, kmSvg, scatterSvg } from "@/lib/pipelines/real/plots";
import {
  averageLinkageOrder,
  kaplanMeier,
  logRank,
  pca,
  pearson,
  welchTTest,
} from "@/lib/pipelines/real/stats";
import { findInput, headerIndex, parseTable, readMatrix, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerOutput } from "@/lib/pipelines/real/types";
import type { DegRow } from "@/lib/pipelines/deseq";

function zscore(row: number[]): number[] {
  const m = row.reduce((a, b) => a + b, 0) / (row.length || 1);
  const sd = Math.sqrt(row.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, row.length - 1)) || 1;
  return row.map((v) => (v - m) / sd);
}

export const plotProRunner: RealRunner = {
  pipelineId: "plot-pro-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "服务器端 SVG 组图、PCA、热图、生存曲线" }],
  demoFiles: [
    { src: "data/demo/deg.tsv", dest: "deg.tsv" },
    { src: "data/demo/phase1/expression.tsv", dest: "counts.tsv" },
    { src: "data/demo/phase1/expression_meta.tsv", dest: "metadata.tsv" },
    { src: "data/demo/phase1/survival.tsv", dest: "survival.tsv" },
  ],
  async run(ctx) {
    const kind = String(ctx.params.kind || "panel");
    const outputs: RunnerOutput[] = [];
    const notes: string[] = [];
    const degFile = findInput(ctx.inputs, ["deg.tsv", "table.tsv"]);
    const countsFile = findInput(ctx.inputs, ["counts.tsv", "expression.tsv"]);
    const metaFile = findInput(ctx.inputs, ["metadata.tsv", "meta.tsv"]);
    const survFile = findInput(ctx.inputs, ["survival.tsv"]);
    if (!degFile && !countsFile && !survFile) {
      throw new RunnerUserError("发表级图版需要差异表、表达矩阵或生存表中的至少一种。请上传文件，或选择演示数据。");
    }
    if (degFile && (kind === "panel" || kind === "volcano")) {
      const table = parseTable(degFile.text);
      const gi = headerIndex(table.header, ["gene"]);
      const fi = headerIndex(table.header, ["log2"]);
      const pi = headerIndex(table.header, ["padj", "pvalue"]);
      if (gi < 0 || fi < 0) throw new RunnerUserError("火山图需要 gene 与 log2FC 列");
      const rows: DegRow[] = table.rows.slice(0, 400).map((r) => ({
        gene: r[gi],
        baseMean: 0,
        log2FC: Number(r[fi]) || 0,
        pvalue: Number(r[pi] || 1) || 1,
        padj: Number(r[headerIndex(table.header, ["padj"])] || r[pi] || 1) || 1,
      }));
      outputs.push({ id: "plot.volcano", filename: "volcano.svg", contents: volcanoSvg(rows, "Differential expression"), kind: "figure" });
      notes.push(`火山图 ${rows.length} 个基因。`);
    }
    if (countsFile && metaFile && (kind === "panel" || kind === "heatmap" || kind === "pca" || kind === "box")) {
      const matrix = readMatrix(countsFile.text);
      const meta = parseTable(metaFile.text);
      const si = headerIndex(meta.header, ["sample", "id"]);
      const gi = headerIndex(meta.header, ["group", "condition"]);
      if (si < 0 || gi < 0) throw new RunnerUserError("metadata 需要 sample 与 group 列");
      const groupOf = new Map(meta.rows.map((r) => [r[si], r[gi]]));
      const colIdx = matrix.colIds.map((c, i) => (groupOf.has(c) ? i : -1)).filter((i) => i >= 0);
      if (colIdx.length < 4) throw new RunnerUserError("表达矩阵里能对上分组的样本少于 4 个");
      const samples = colIdx.map((i) => matrix.colIds[i]);
      const groups = samples.map((s) => groupOf.get(s) || "NA");
      const sub = matrix.values.map((row) => colIdx.map((j) => row[j]));
      const variance = sub.map((row) => {
        const m = row.reduce((a, b) => a + b, 0) / row.length;
        return row.reduce((a, b) => a + (b - m) ** 2, 0);
      });
      const order = variance.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v).slice(0, 15).map((x) => x.i);
      const z = order.map((i) => zscore(sub[i].map((v) => Math.log2(v + 1))));
      const dist = z.map((a, i) => z.map((b, j) => (i === j ? 0 : 1 - Math.abs(pearson(a, b)))));
      const leaf = averageLinkageOrder(dist);
      if (kind === "panel" || kind === "heatmap") {
        outputs.push({
          id: "plot.heatmap",
          filename: "heatmap.svg",
          contents: heatmapSvg(leaf.map((i) => matrix.rowIds[order[i]]), samples, leaf.map((i) => z[i]), "Top variable genes"),
          kind: "figure",
        });
      }
      const sampleMat = samples.map((_, j) => order.map((i) => Math.log2(sub[i][j] + 1)));
      const pcs = pca(sampleMat, 2);
      const uniq = [...new Set(groups)];
      if (kind === "panel" || kind === "pca") {
        outputs.push({
          id: "plot.pca",
          filename: "pca.svg",
          contents: scatterSvg(
            pcs.scores.map((s, i) => ({ x: s[0] || 0, y: s[1] || 0, color: seriesColor(uniq.indexOf(groups[i])) })),
            "PCA",
            `PC1 (${((pcs.variance[0] || 0) * 100).toFixed(1)}%)`,
            `PC2 (${((pcs.variance[1] || 0) * 100).toFixed(1)}%)`,
          ),
          kind: "figure",
        });
      }
      const topGene = order[0];
      const boxGroups = uniq.map((name) => ({
        name,
        values: samples.map((s, i) => (groups[i] === name ? Math.log2(sub[topGene][i] + 1) : NaN)).filter((v) => Number.isFinite(v)),
      }));
      if (kind === "panel" || kind === "box") {
        outputs.push({
          id: "plot.box",
          filename: "box.svg",
          contents: boxSvg(boxGroups, matrix.rowIds[topGene], "log2(count+1)"),
          kind: "figure",
        });
      }
      if (uniq.length === 2) {
        const a = boxGroups[0].values;
        const b = boxGroups[1].values;
        const test = welchTTest(a, b);
        outputs.push({
          id: "plot.stats",
          filename: "group_stats.tsv",
          contents: tsv(
            ["gene", "group_a", "group_b", "mean_a", "mean_b", "welch_p"],
            [[matrix.rowIds[topGene], uniq[0], uniq[1], (a.reduce((x, y) => x + y, 0) / a.length).toFixed(3), (b.reduce((x, y) => x + y, 0) / b.length).toFixed(3), test.p.toExponential(3)]],
          ),
          kind: "table",
        });
        notes.push(`${matrix.rowIds[topGene]} 的 Welch p=${test.p.toExponential(2)}。`);
      }
      notes.push(`PCA/热图使用 ${samples.length} 个样本、方差最高的 ${order.length} 个基因。`);
    }
    if (survFile && (kind === "panel" || kind === "survival")) {
      const table = parseTable(survFile.text);
      const sampleCol = headerIndex(table.header, ["sample"]);
      const timeCol = headerIndex(table.header, ["time", "os", "pfs"]);
      const eventCol = headerIndex(table.header, ["event", "status"]);
      const groupCol = headerIndex(table.header, ["group"]);
      if (timeCol < 0 || eventCol < 0 || groupCol < 0) throw new RunnerUserError("生存表需要 time、event、group 列");
      const groups = [...new Set(table.rows.map((r) => r[groupCol]))];
      if (groups.length < 2) throw new RunnerUserError("生存分析至少需要两个分组");
      const series = groups.slice(0, 4).map((name, idx) => {
        const rows = table.rows.filter((r) => r[groupCol] === name);
        return {
          name,
          color: seriesColor(idx),
          curve: kaplanMeier(rows.map((r) => Number(r[timeCol])), rows.map((r) => Number(r[eventCol]))),
        };
      });
      const times = table.rows.map((r) => Number(r[timeCol]));
      const events = table.rows.map((r) => Number(r[eventCol]));
      const gs = table.rows.map((r) => r[groupCol]);
      const lr = logRank(times, events, gs, groups[0], groups[1]);
      outputs.push({ id: "plot.survival", filename: "survival.svg", contents: kmSvg(series, "Kaplan-Meier"), kind: "figure" });
      outputs.push({
        id: "plot.logrank",
        filename: "logrank.tsv",
        contents: tsv(["group_a", "group_b", "chi2", "pvalue", "n"], [[groups[0], groups[1], lr.chi2.toFixed(3), lr.p.toExponential(3), String(table.rows.length)]]),
        kind: "table",
      });
      notes.push(`log-rank ${groups[0]} vs ${groups[1]} p=${lr.p.toExponential(2)}（n=${table.rows.length}${sampleCol >= 0 ? "" : ""}）。`);
    }
    if (!outputs.length) throw new RunnerUserError(`kind=${kind} 没有匹配到可用输入。`);
    ctx.log(`[plot-pro] files=${outputs.map((o) => o.filename).join(",")}`);
    return {
      logs: [],
      summary: notes.join("\n"),
      method: "火山图沿用平台 SVG 渲染。热图按基因 z-score 与平均连锁排序。PCA 对 log2 表达做列中心化后取前两个主成分。两组比较使用 Welch t 检验。生存曲线为 Kaplan–Meier，两组 log-rank。",
      limitations: "本地 SVG 使用与天河 theme.R 相同的 Okabe–Ito 色板、DejaVu Sans 和经典坐标轴；多面板仍由 plot-pro 的 panel 一次出火山图、热图、PCA、箱线图和 Kaplan–Meier。复杂协变量 Cox 模型不在本期。",
      outputs,
    };
  },
};
