import { fitFourPl, invertFourPl } from "@/lib/analysis/assays";
import { heatmapSvg, scatterSvg } from "@/lib/pipelines/real/plots";
import {
  benjaminiHochberg,
  kmeans,
  knnPseudotime,
  kruskalWallis,
  mannWhitney,
  pca,
  pearson,
  welchTTest,
} from "@/lib/pipelines/real/stats";
import { headerIndex, parseTable, readMatrix, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner } from "@/lib/pipelines/real/types";

const COLORS = ["#c0392b", "#2471a3", "#1e8449", "#b9770e", "#6c3483"];

function groupColumns(matrix: { colIds: string[] }, metaText: string) {
  const meta = parseTable(metaText);
  const si = headerIndex(meta.header, ["sample", "id"]);
  const gi = headerIndex(meta.header, ["group", "condition"]);
  if (si < 0 || gi < 0) throw new RunnerUserError("metadata 需要 sample 与 group 列");
  const groupOf = new Map(meta.rows.map((r) => [r[si], r[gi]]));
  const idx = matrix.colIds.map((c, i) => ({ c, i, g: groupOf.get(c) })).filter((x) => x.g);
  if (idx.length < 4) throw new RunnerUserError("能匹配到分组的样本少于 4 个");
  const groups = [...new Set(idx.map((x) => x.g as string))];
  if (groups.length < 2) throw new RunnerUserError("至少需要两个分组");
  return { idx, groups };
}

export const proteomicsRunner: RealRunner = {
  pipelineId: "proteomics-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "已搜库强度矩阵的差异丰度（Welch + BH）" }],
  demoFiles: [
    { src: "data/demo/phase1/protein_intensity.tsv", dest: "intensity.tsv" },
    { src: "data/demo/phase1/protein_meta.tsv", dest: "metadata.tsv" },
  ],
  async run(ctx) {
    const intensity = requireInput(ctx.inputs, ["intensity.tsv", "protein.tsv", "counts.tsv"], "蛋白质组差异分析需要强度矩阵（蛋白 × 样本）和 metadata。本步骤不做谱图搜库。");
    const meta = requireInput(ctx.inputs, ["metadata.tsv", "meta.tsv"], "请同时上传 metadata.tsv（sample, group）。");
    const matrix = readMatrix(intensity.text);
    const { idx, groups } = groupColumns(matrix, meta.text);
    const a = groups[0];
    const b = groups[1];
    const ai = idx.filter((x) => x.g === a).map((x) => x.i);
    const bi = idx.filter((x) => x.g === b).map((x) => x.i);
    if (ai.length < 2 || bi.length < 2) throw new RunnerUserError("每个分组至少 2 个样本");
    const rows = matrix.rowIds.map((id, r) => {
      const va = ai.map((j) => Math.log2(matrix.values[r][j] + 1));
      const vb = bi.map((j) => Math.log2(matrix.values[r][j] + 1));
      const test = welchTTest(vb, va);
      const fc = test.diff;
      return { id, log2FC: fc, p: test.p };
    });
    const padj = benjaminiHochberg(rows.map((r) => r.p));
    const ranked = rows
      .map((r, i) => ({ ...r, padj: padj[i] }))
      .sort((x, y) => x.padj - y.padj);
    const sig = ranked.filter((r) => r.padj < 0.05 && Math.abs(r.log2FC) >= 1);
    ctx.log(`[proteomics] proteins=${ranked.length} sig=${sig.length} ${b} vs ${a}`);
    return {
      logs: [],
      summary: `${b} 相对 ${a}，蛋白 ${ranked.length} 个，|log2FC|≥1 且 padj<0.05 的 ${sig.length} 个。前几个：${sig.slice(0, 5).map((r) => r.id).join(", ") || "无"}。`,
      method: "对强度做 log2(x+1)，两组 Welch t 检验，Benjamini–Hochberg 校正。这是定量矩阵的差异丰度，不是 MaxQuant/DIA-NN 搜库。",
      limitations: "没有方差收缩（limma）和缺失值插补。谱图鉴定、翻译后修饰定位不在本 SKU。",
      outputs: [
        {
          id: "proteomics.deg",
          filename: "protein_deg.tsv",
          contents: tsv(
            ["protein", "log2FC", "pvalue", "padj"],
            ranked.map((r) => [r.id, r.log2FC.toFixed(4), r.p.toExponential(3), r.padj.toExponential(3)]),
          ),
          kind: "table",
        },
      ],
    };
  },
};

export const grnRunner: RealRunner = {
  pipelineId: "multiomics-grn-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "Pearson 共表达网络与连通模块" }],
  demoFiles: [{ src: "data/demo/phase1/coexpression.tsv", dest: "expression.tsv" }],
  async run(ctx) {
    const input = requireInput(ctx.inputs, ["expression.tsv", "counts.tsv", "coexpression.tsv"], "共表达网络需要基因 × 样本的表达矩阵（至少 8 个样本、6 个基因）。");
    const matrix = readMatrix(input.text);
    if (matrix.colIds.length < 8) throw new RunnerUserError(`样本只有 ${matrix.colIds.length} 个，共表达至少需要 8 个。`);
    const genes = matrix.rowIds;
    const vectors = matrix.values.map((row) => row.map((v) => Math.log2(Math.abs(v) + 1)));
    const edges: { a: string; b: string; r: number }[] = [];
    for (let i = 0; i < genes.length; i++) {
      for (let j = i + 1; j < genes.length; j++) {
        const r = pearson(vectors[i], vectors[j]);
        if (Math.abs(r) >= 0.7) edges.push({ a: genes[i], b: genes[j], r });
      }
    }
    edges.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
    const parent = new Map(genes.map((g) => [g, g]));
    const find = (x: string): string => {
      const p = parent.get(x) || x;
      if (p === x) return x;
      const root = find(p);
      parent.set(x, root);
      return root;
    };
    for (const e of edges) {
      const ra = find(e.a);
      const rb = find(e.b);
      if (ra !== rb) parent.set(ra, rb);
    }
    const modules = new Map<string, string[]>();
    for (const g of genes) {
      if (!edges.some((e) => e.a === g || e.b === g)) continue;
      const root = find(g);
      modules.set(root, [...(modules.get(root) || []), g]);
    }
    const moduleRows = [...modules.values()].filter((m) => m.length >= 3).sort((a, b) => b.length - a.length);
    ctx.log(`[grn] genes=${genes.length} edges=${edges.length} modules=${moduleRows.length}`);
    const labels = genes.slice(0, 18);
    const idx = labels.map((g) => genes.indexOf(g));
    const corr = idx.map((i) => idx.map((j) => pearson(vectors[i], vectors[j])));
    return {
      logs: [],
      summary: `基因 ${genes.length}，|r|≥0.7 的边 ${edges.length}，规模≥3 的模块 ${moduleRows.length} 个。${moduleRows.slice(0, 2).map((m, i) => `模块${i + 1}: ${m.slice(0, 8).join(", ")}`).join("；")}`,
      method: "对 log2 表达计算 Pearson 相关，|r|≥0.7 连边，用并查集得到连通模块。这是共表达网络，不是 GENIE3/SCENIC 的有向调控推断。",
      limitations: "相关不是因果。样本少时 |r|≥0.7 仍可能偏高。多组学（ATAC/蛋白）联合推断不在本期。",
      outputs: [
        { id: "grn.edges", filename: "edges.tsv", contents: tsv(["gene_a", "gene_b", "pearson_r"], edges.map((e) => [e.a, e.b, e.r.toFixed(4)])), kind: "table" },
        { id: "grn.modules", filename: "modules.tsv", contents: tsv(["module", "size", "genes"], moduleRows.map((m, i) => [`M${i + 1}`, m.length, m.join(",")])), kind: "table" },
        { id: "grn.heatmap", filename: "correlation.svg", contents: heatmapSvg(labels, labels, corr, "Pearson correlation"), kind: "figure" },
      ],
    };
  },
};

export const scrnaRunner: RealRunner = {
  pipelineId: "scrna-seq-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "表达矩阵 QC、log 归一化、PCA 与 k-means 聚类" }],
  demoFiles: [{ src: "data/demo/phase1/scrna_counts.tsv", dest: "counts.tsv" }],
  async run(ctx) {
    const input = requireInput(ctx.inputs, ["counts.tsv", "matrix.tsv", "scrna_counts.tsv"], "单细胞标准分析需要基因 × 细胞的计数矩阵。FASTQ / Cell Ranger 不在本 SKU。");
    const matrix = readMatrix(input.text);
    const genes = matrix.rowIds;
    const cells = matrix.colIds;
    if (cells.length < 20) throw new RunnerUserError(`细胞只有 ${cells.length} 个，至少需要 20 个。`);
    const nCount = cells.map((_, j) => genes.reduce((s, _g, i) => s + matrix.values[i][j], 0));
    const nFeature = cells.map((_, j) => genes.reduce((s, _g, i) => s + (matrix.values[i][j] > 0 ? 1 : 0), 0));
    const mtIdx = genes.map((g, i) => (/^MT-/i.test(g) ? i : -1)).filter((i) => i >= 0);
    const pctMt = cells.map((_, j) => {
      if (!mtIdx.length || nCount[j] === 0) return 0;
      const mt = mtIdx.reduce((s, i) => s + matrix.values[i][j], 0);
      return (100 * mt) / nCount[j];
    });
    const keep = cells.map((_, j) => nFeature[j] >= 3 && nCount[j] > 0);
    const kept = cells.map((c, j) => (keep[j] ? j : -1)).filter((j) => j >= 0);
    if (kept.length < 20) throw new RunnerUserError("QC 后细胞不足 20 个");
    const med = kept.map((j) => nCount[j]).sort((a, b) => a - b)[Math.floor(kept.length / 2)] || 1;
    const norm = genes.map((_, i) => kept.map((j) => Math.log1p((matrix.values[i][j] / nCount[j]) * med)));
    const variable = norm
      .map((row, i) => {
        const m = row.reduce((a, b) => a + b, 0) / row.length;
        const v = row.reduce((a, b) => a + (b - m) ** 2, 0) / row.length;
        return { i, v };
      })
      .sort((a, b) => b.v - a.v)
      .slice(0, Math.min(20, genes.length))
      .map((x) => x.i);
    const points = kept.map((_, col) => variable.map((gi) => norm[gi][col]));
    const pcs = pca(points, 5);
    const embedding = pcs.scores.map((s) => s.slice(0, Math.min(5, s.length)));
    const k = Math.min(4, Math.max(2, Number(ctx.params.clusters) || 3));
    const km = kmeans(embedding.map((row) => (row.length ? row : [0])), k, 3);
    const counts = Array(k).fill(0);
    km.labels.forEach((l) => counts[l]++);
    const markers: { cluster: number; gene: string; log2FC: number; p: number }[] = [];
    for (let c = 0; c < k; c++) {
      const inC = km.labels.map((l, i) => (l === c ? i : -1)).filter((i) => i >= 0);
      const outC = km.labels.map((l, i) => (l !== c ? i : -1)).filter((i) => i >= 0);
      const scored = variable.map((gi) => {
        const a = inC.map((i) => norm[gi][i]);
        const b = outC.map((i) => norm[gi][i]);
        const test = welchTTest(a, b);
        return { cluster: c, gene: genes[gi], log2FC: test.diff / Math.LN2, p: test.p };
      });
      scored.sort((a, b) => a.p - b.p);
      markers.push(...scored.slice(0, 3));
    }
    ctx.log(`[scrna] cells=${cells.length} kept=${kept.length} clusters=${k}`);
    const qc = tsv(
      ["cell", "nCount", "nFeature", "pct_mt", "cluster"],
      kept.map((j, i) => [cells[j], nCount[j].toFixed(0), String(nFeature[j]), pctMt[j].toFixed(2), String(km.labels[i])]),
    );
    return {
      logs: [],
      summary: `细胞 ${cells.length}，QC 后 ${kept.length}，k-means k=${k}，各群 ${counts.join("/")}。标记基因：${markers.slice(0, 6).map((m) => `${m.gene}@c${m.cluster}`).join(", ")}。`,
      method: "按细胞统计 nCount / nFeature / 线粒体比例（基因名以 MT- 开头）。保留基因数≥3 的细胞，按文库大小归一化到中位文库后 log1p。取高变基因做 PCA，在前几个主成分上 k-means。标记基因是群内对群外的 Welch 检验。",
      limitations: "不是 Scanpy/Leiden，也不是 Cell Ranger。没有双细胞模型、Harmony 批次校正或参考注释。FASTQ 比对属于后续 HPC 阶段。",
      outputs: [
        { id: "scrna.qc", filename: "cell_qc.tsv", contents: qc, kind: "table" },
        { id: "scrna.markers", filename: "markers.tsv", contents: tsv(["cluster", "gene", "log2FC", "pvalue"], markers.map((m) => [m.cluster, m.gene, m.log2FC.toFixed(3), m.p.toExponential(3)])), kind: "table" },
        {
          id: "scrna.pca",
          filename: "pca.svg",
          contents: scatterSvg(
            pcs.scores.map((s, i) => ({ x: s[0] || 0, y: s[1] || 0, color: COLORS[km.labels[i] % COLORS.length] })),
            "scRNA PCA",
            "PC1",
            "PC2",
          ),
          kind: "figure",
        },
      ],
    };
  },
};

export const trajectoryRunner: RealRunner = {
  pipelineId: "trajectory-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "PCA 邻域图上的拟时序（Dijkstra）" }],
  demoFiles: [{ src: "data/demo/phase1/scrna_counts.tsv", dest: "counts.tsv" }],
  async run(ctx) {
    const input = requireInput(ctx.inputs, ["counts.tsv", "matrix.tsv"], "拟时序需要基因 × 细胞的表达矩阵。没有 spliced/unspliced 计数时不算 RNA velocity。");
    const matrix = readMatrix(input.text);
    if (matrix.colIds.length < 20) throw new RunnerUserError("细胞数少于 20，无法构建轨迹");
    const genes = matrix.rowIds;
    const cells = matrix.colIds;
    const nCount = cells.map((_, j) => genes.reduce((s, _g, i) => s + matrix.values[i][j], 0) || 1);
    const norm = genes.map((_, i) => cells.map((_, j) => Math.log1p((matrix.values[i][j] / nCount[j]) * 1000)));
    const variable = norm
      .map((row, i) => ({ i, v: row.reduce((s, x) => s + x * x, 0) }))
      .sort((a, b) => b.v - a.v)
      .slice(0, Math.min(15, genes.length))
      .map((x) => x.i);
    const points = cells.map((_, j) => variable.map((gi) => norm[gi][j]));
    const pcs = pca(points, 5);
    const embedding = pcs.scores.map((s) => [s[0] || 0, s[1] || 0, s[2] || 0]);
    const traj = knnPseudotime(embedding, 8);
    const order = traj.pseudotime.map((t, i) => ({ t, i })).sort((a, b) => a.t - b.t);
    const early = order.slice(0, Math.floor(cells.length / 3)).map((x) => x.i);
    const late = order.slice(-Math.floor(cells.length / 3)).map((x) => x.i);
    const changing = variable
      .map((gi) => {
        const a = early.map((j) => norm[gi][j]);
        const b = late.map((j) => norm[gi][j]);
        const test = welchTTest(b, a);
        return { gene: genes[gi], delta: test.diff, p: test.p };
      })
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    ctx.log(`[trajectory] cells=${cells.length} root=${cells[traj.root]}`);
    return {
      logs: [],
      summary: `以 PC1 最小的细胞 ${cells[traj.root]} 为根，在 kNN 图上计算拟时序。沿轨迹变化较大的基因：${changing.slice(0, 5).map((g) => g.gene).join(", ")}。本次没有 RNA velocity。`,
      method: "log 归一化后取高变基因 PCA，在前三维上建 kNN 图，从根细胞做最短路距离并缩放到 0–1。早晚期三分位用 Welch 比较基因变化。",
      limitations: "不是 Monocle/Slingshot，也不是 scVelo。未提供 spliced 与 unspliced 计数，因此不报告速度。",
      outputs: [
        {
          id: "trajectory.pseudotime",
          filename: "pseudotime.tsv",
          contents: tsv(["cell", "pseudotime", "pc1", "pc2"], cells.map((c, i) => [c, traj.pseudotime[i].toFixed(4), (pcs.scores[i][0] || 0).toFixed(4), (pcs.scores[i][1] || 0).toFixed(4)])),
          kind: "table",
        },
        {
          id: "trajectory.genes",
          filename: "trajectory_genes.tsv",
          contents: tsv(["gene", "late_minus_early", "pvalue"], changing.map((g) => [g.gene, g.delta.toFixed(3), g.p.toExponential(3)])),
          kind: "table",
        },
        {
          id: "trajectory.scatter",
          filename: "pseudotime.svg",
          contents: scatterSvg(
            pcs.scores.map((s, i) => {
              const t = traj.pseudotime[i];
              const red = Math.round(40 + t * 180);
              return { x: s[0] || 0, y: s[1] || 0, color: `rgb(${red},80,${220 - Math.round(t * 140)})` };
            }),
            "Pseudotime on PCA",
            "PC1",
            "PC2",
          ),
          kind: "figure",
        },
      ],
    };
  },
};

export const flowRunner: RealRunner = {
  pipelineId: "flow-cyto-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "事件表上的 k-means 免疫分型" }],
  demoFiles: [{ src: "data/demo/phase1/flow_events.tsv", dest: "events.tsv" }],
  async run(ctx) {
    const input = requireInput(ctx.inputs, ["events.tsv", "flow.tsv", "fcs.tsv"], "流式分型需要事件 × 通道的数值表（不是 FCS 二进制）。");
    const table = parseTable(input.text);
    const numericCols = table.header
      .map((h, i) => ({ h, i, numeric: table.rows.filter((r) => Number.isFinite(Number(r[i]))).length > table.rows.length * 0.8 }))
      .filter((c) => c.numeric && !/event|id|sample/i.test(c.h));
    if (numericCols.length < 2) throw new RunnerUserError("至少需要两个数值通道");
    if (table.rows.length < 30) throw new RunnerUserError("事件少于 30 行");
    const points = table.rows.map((r) => numericCols.map((c) => Number(r[c.i]) || 0));
    const k = Math.min(4, Math.max(2, Number(ctx.params.clusters) || 2));
    const km = kmeans(points, k, 5);
    const sizes = Array(k).fill(0);
    km.labels.forEach((l) => sizes[l]++);
    const medians = km.centers.map((center, cluster) => [cluster, sizes[cluster], ...center.map((v) => v.toFixed(3))]);
    ctx.log(`[flow] events=${table.rows.length} channels=${numericCols.map((c) => c.h).join(",")} k=${k}`);
    return {
      logs: [],
      summary: `事件 ${table.rows.length}，通道 ${numericCols.map((c) => c.h).join("/")}，k=${k}，各群 ${sizes.join("/")}。`,
      method: "在数值通道上做 k-means。散点使用前两个通道。这是已导出的事件表分群，不解析 FCS，也不连接分选仪。",
      limitations: "没有补偿矩阵、双峰阈值或 FlowSOM。请先把 FCS 导出成 TSV。",
      outputs: [
        { id: "flow.clusters", filename: "clusters.tsv", contents: tsv(["cluster", "n", ...numericCols.map((c) => `median_${c.h}`)], medians), kind: "table" },
        {
          id: "flow.scatter",
          filename: "scatter.svg",
          contents: scatterSvg(
            points.slice(0, 800).map((p, i) => ({ x: p[0], y: p[1], color: COLORS[km.labels[i] % COLORS.length] })),
            "Flow clusters",
            numericCols[0].h,
            numericCols[1].h,
          ),
          kind: "figure",
        },
      ],
    };
  },
};

export const immunologyRunner: RealRunner = {
  pipelineId: "immunology-assay-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "分组检测指标的 Welch / Mann–Whitney / Kruskal–Wallis" }],
  demoFiles: [{ src: "data/demo/phase1/assay.tsv", dest: "assay.tsv" }],
  async run(ctx) {
    if (ctx.inputs.has("standards.tsv") && ctx.inputs.has("unknowns.tsv")) {
      const standards = parseTable(ctx.inputs.get("standards.tsv") || "");
      const unknowns = parseTable(ctx.inputs.get("unknowns.tsv") || "");
      const ci = headerIndex(standards.header, ["concentration", "conc", "dose"]);
      const ri = headerIndex(standards.header, ["od", "response", "signal"]);
      const si = headerIndex(unknowns.header, ["sample", "id"]);
      const ui = headerIndex(unknowns.header, ["od", "response", "signal"]);
      if (ci < 0 || ri < 0 || ui < 0) throw new RunnerUserError("ELISA 需要 standards.tsv 的 concentration/od，以及 unknowns.tsv 的 od。");
      if (standards.rows.length > 500 || unknowns.rows.length > 5000) {
        throw new RunnerUserError("ELISA 标准点或未知样本超过上限（500 / 5000）。");
      }
      const fit = fitFourPl(
        standards.rows.map((row) => Number(row[ci])),
        standards.rows.map((row) => Number(row[ri])),
      );
      const quantified = unknowns.rows.map((row) => {
        const od = Number(row[ui]);
        const conc = invertFourPl(od, fit);
        return [si >= 0 ? row[si] : row[0], Number.isFinite(od) ? od.toFixed(4) : "", conc == null ? "" : conc.toFixed(4)];
      });
      ctx.log(`[elisa] standards=${standards.rows.length} unknowns=${unknowns.rows.length} r2=${fit.r2.toFixed(3)}`);
      return {
        logs: [],
        summary: `四参数 logistic 拟合 R²=${fit.r2.toFixed(3)}，EC50≈${fit.c.toFixed(3)}。定量 ${quantified.length} 个未知样本。`,
        method: "标准曲线用 Nelder–Mead 拟合四参数 logistic（下限、斜率、EC50、上限），再把未知样本的 OD 反解成浓度。",
        limitations: "曲线必须落在标准品范围内，超出范围的点留空。这不是临床试剂盒的合规定量。",
        outputs: [
          {
            id: "elisa.fit",
            filename: "elisa_fit.tsv",
            kind: "table",
            contents: tsv(
              ["a", "b", "c_ec50", "d", "r2"],
              [[fit.a.toFixed(4), fit.b.toFixed(4), fit.c.toFixed(4), fit.d.toFixed(4), fit.r2.toFixed(4)]],
            ),
          },
          {
            id: "elisa.unknowns",
            filename: "elisa_unknowns.tsv",
            kind: "table",
            contents: tsv(["sample", "od", "concentration"], quantified),
          },
        ],
      };
    }
    const input = requireInput(ctx.inputs, ["assay.tsv", "cytokine.tsv", "metadata.tsv"], "免疫表型统计需要 sample、group，以及至少一个数值指标列。若做 ELISA，请改传 standards.tsv 与 unknowns.tsv。");
    const table = parseTable(input.text);
    const gi = headerIndex(table.header, ["group", "condition"]);
    if (gi < 0) throw new RunnerUserError("需要 group 列");
    const measures = table.header
      .map((h, i) => ({ h, i }))
      .filter((c) => c.i !== gi && !/sample|id/i.test(c.h) && table.rows.some((r) => Number.isFinite(Number(r[c.i]))));
    if (!measures.length) throw new RunnerUserError("没有数值指标列");
    const groups = [...new Set(table.rows.map((r) => r[gi]))];
    if (groups.length < 2) throw new RunnerUserError("至少两个分组");
    const rows = measures.map((m) => {
      const by = groups.map((g) => table.rows.filter((r) => r[gi] === g).map((r) => Number(r[m.i])).filter((v) => Number.isFinite(v)));
      if (groups.length === 2) {
        const welch = welchTTest(by[1], by[0]);
        const mw = mannWhitney(by[0], by[1]);
        return [m.h, groups.join(","), welch.diff.toFixed(3), welch.p.toExponential(3), mw.p.toExponential(3), ""];
      }
      const kw = kruskalWallis(by);
      return [m.h, groups.join(","), "", "", "", kw.p.toExponential(3)];
    });
    ctx.log(`[assay] measures=${measures.length} groups=${groups.join("/")}`);
    return {
      logs: [],
      summary: `指标 ${measures.map((m) => m.h).join(", ")}，分组 ${groups.join(" / ")}。${rows.map((r) => `${r[0]} p=${r[3] || r[5]}`).join("；")}`,
      method: groups.length === 2 ? "两组：Welch t 检验与 Mann–Whitney U（正态近似，含连续性校正）。" : "多组：Kruskal–Wallis，卡方上尾近似。",
      limitations: "没有配对设计、混合模型和临床协变量。ELISA 四参数曲线在同时提供 standards.tsv 与 unknowns.tsv 时另算。",
      outputs: [
        {
          id: "assay.stats",
          filename: "stats.tsv",
          contents: tsv(["measure", "groups", "mean_diff_last_minus_first", "welch_p", "mannwhitney_p", "kruskal_p"], rows),
          kind: "table",
        },
      ],
    };
  },
};
