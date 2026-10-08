import { readFile, readdir } from "fs/promises";
import { join } from "path";
import {
  classifyEdits,
  differentialTable,
  findNGlycosylation,
  findOrfs,
  findRestrictionSites,
  fitCosinor,
  fitFourPl,
  fitMichaelisMenten,
  groupComparison,
  invertFourPl,
  kaplanMeier,
  ligandReceptorScores,
  logRank,
  primerTm,
  scanMotif,
} from "@/lib/analysis/assays";
import { overRepresentation, prerankedGsea } from "@/lib/analysis/enrichment";
import { parseGmt, type GeneSet } from "@/lib/analysis/gene-sets";
import {
  chooseK,
  clusterMarkers,
  deconvolve,
  diffusionPseudotime,
  highlyVariable,
  kmeans,
  libraryNormalize,
  pca,
  wgcnaLite,
} from "@/lib/analysis/multivariate";
import { colIndex, fmt, numericMatrix, parseFasta, parseTable, toTsv, type Table } from "@/lib/analysis/table";
import { boxSvg, heatmapSvg, kmSvg, pcaSvg } from "@/lib/plot/extra";
import { volcanoSvg, type DegRow } from "@/lib/plot/run";
import { registerRunner, RunnerInputError, type Artifact, type ToolDep } from "@/lib/pipelines/real-runner";

const NODE: ToolDep = {
  kind: "node",
  note: "in-process TypeScript implementation; R/Python packages are not required",
};

const DEFAULT_LR = [
  ["IFNG", "IFNGR1"],
  ["IFNG", "IFNGR2"],
  ["CXCL12", "CXCR4"],
  ["CD40LG", "CD40"],
  ["IL2", "IL2RA"],
  ["TNF", "TNFRSF1A"],
  ["CCL2", "CCR2"],
  ["CCL5", "CCR5"],
  ["VEGFA", "KDR"],
  ["TGFB1", "TGFBR2"],
  ["FASLG", "FAS"],
  ["CXCL10", "CXCR3"],
  ["CXCL9", "CXCR3"],
  ["IL6", "IL6R"],
  ["CD28", "CD80"],
].map(([ligand, receptor]) => ({ ligand, receptor }));

function art(id: string, filename: string, description: string, body: string): Artifact {
  return { id, filename, description, body };
}

async function readNamed(dir: string, names: string[], label: string): Promise<{ name: string; text: string }> {
  const present = await readdir(dir).catch(() => [] as string[]);
  const wanted = new Map(names.map((name) => [name.toLowerCase(), name]));
  const hit = present.find((name) => wanted.has(name.toLowerCase()));
  if (!hit) {
    throw new RunnerInputError(`缺少${label}（需要 ${names.join(" 或 ")}）。请上传该文件，或勾选「使用演示数据」。`);
  }
  return { name: hit, text: await readFile(join(dir, hit), "utf8") };
}

async function maybeRead(dir: string, names: string[]): Promise<{ name: string; text: string } | null> {
  try {
    return await readNamed(dir, names, names[0]);
  } catch {
    return null;
  }
}

function num(cell: string): number {
  const n = Number(cell);
  return Number.isFinite(n) ? n : NaN;
}

async function loadGeneSets(): Promise<GeneSet[]> {
  const path = process.env.BIOGENIUS_GENE_SET_GMT || join(process.cwd(), "data/reference/gene-sets/human_curated.gmt");
  try {
    return parseGmt(await readFile(path, "utf8"));
  } catch (error) {
    throw new RunnerInputError(
      `无法读取离线基因集 ${path}。${error instanceof Error ? error.message : error} 可设置 BIOGENIUS_GENE_SET_GMT 指向 GMT 文件。`,
    );
  }
}

async function loadLigandReceptor(): Promise<{ ligand: string; receptor: string }[]> {
  const path = process.env.BIOGENIUS_LR_PAIRS || join(process.cwd(), "data/reference/ligand-receptor/pairs.tsv");
  try {
    const table = parseTable(await readFile(path, "utf8"));
    const li = colIndex(table.header, ["ligand", "ligand_symbol"]);
    const ri = colIndex(table.header, ["receptor", "receptor_symbol"]);
    if (li < 0 || ri < 0) return DEFAULT_LR;
    const pairs = table.rows
      .map((row) => ({ ligand: row[li], receptor: row[ri] }))
      .filter((pair) => pair.ligand && pair.receptor);
    return pairs.length ? pairs : DEFAULT_LR;
  } catch {
    return DEFAULT_LR;
  }
}

function groupsFromMeta(table: Table, samples: string[]): { groups: string[]; treat: string; ctrl: string } {
  const si = colIndex(table.header, ["sample", "id"]);
  const gi = colIndex(table.header, ["group", "condition"]);
  if (si < 0 || gi < 0) throw new RunnerInputError("metadata 需要 sample 与 group 两列。");
  const map = new Map(table.rows.map((row) => [row[si], row[gi]]));
  const groups = samples.map((sample) => {
    const group = map.get(sample);
    if (!group) throw new RunnerInputError(`metadata 缺少样本 ${sample} 的分组。`);
    return group;
  });
  const unique = [...new Set(groups)];
  if (unique.length < 2) throw new RunnerInputError("metadata 只有一个分组，无法比较。");
  return { groups, ctrl: unique[0], treat: unique[1] };
}

registerRunner({
  id: "enrichment-v1",
  dependencies: [NODE],
  async run(ctx) {
    const input = await readNamed(ctx.inDir, ["deg.tsv", "genes.tsv", "ranked.tsv", "gene_list.tsv"], "基因列表或差异表");
    const table = parseTable(input.text);
    const geneCol = colIndex(table.header, ["gene", "symbol", "genes", "id"]);
    if (geneCol < 0) throw new RunnerInputError("表格需要 gene 列（人类 Gene Symbol）。");
    const padjCol = colIndex(table.header, ["padj", "fdr", "qvalue"]);
    const lfcCol = colIndex(table.header, ["log2fc", "log2foldchange"]);
    const pCol = colIndex(table.header, ["pvalue", "p.value", "pval"]);
    const scoreCol = colIndex(table.header, ["score", "stat", "t"]);
    const genes = table.rows.map((row) => row[geneCol]).filter(Boolean);
    let query = genes;
    let ranked = genes.map((gene, i) => ({ gene, score: genes.length - i }));
    if (padjCol >= 0 && lfcCol >= 0) {
      query = table.rows
        .filter((row) => num(row[padjCol]) < 0.05 && Math.abs(num(row[lfcCol])) >= 1)
        .map((row) => row[geneCol]);
      ranked = table.rows.map((row) => ({
        gene: row[geneCol],
        score: Math.sign(num(row[lfcCol]) || 0) * -Math.log10(Math.max(num(row[padjCol]) || num(row[pCol]) || 1, 1e-12)),
      }));
    } else if (scoreCol >= 0) {
      ranked = table.rows.map((row) => ({ gene: row[geneCol], score: num(row[scoreCol]) || 0 }));
      query = ranked.filter((row) => Math.abs(row.score) >= 1).map((row) => row.gene);
    }
    const sets = await loadGeneSets();
    const universe = padjCol >= 0 ? genes : [...new Set([...genes, ...sets.flatMap((set) => set.genes)])];
    ctx.log(`[enrichment] query=${query.length} universe=${new Set(universe).size} sets=${sets.length} source=${input.name}`);
    const ora = overRepresentation(query, universe, sets);
    const gsea = prerankedGsea(ranked, sets, { permutations: 100, seed: 11 });
    const oraTsv = toTsv(
      ["term", "description", "overlap", "setSize", "querySize", "universe", "pvalue", "padj", "genes"],
      ora.map((row) => [row.id, row.description, row.overlap, row.setSize, row.querySize, row.universe, fmt(row.pvalue), fmt(row.padj), row.genes.join(",")]),
    );
    const gseaTsv = toTsv(
      ["term", "description", "size", "es", "nes", "pvalue", "padj", "leadingEdge"],
      gsea.map((row) => [row.id, row.description, row.size, fmt(row.es), fmt(row.nes), fmt(row.pvalue), fmt(row.padj), row.leadingEdge.join(",")]),
    );
    const sig = ora.filter((row) => row.padj < 0.05).length;
    ctx.log(`[enrichment] ORA terms padj<0.05: ${sig}; top=${ora[0]?.id ?? "none"}`);
    return {
      report: `# GO / 通路富集

- 输入：\`${input.name}\`
- 查询基因：${query.length}
- 离线基因集：${sets.length}（精选 GO 生物学过程与通路风格集合，不是 KEGG/Reactome 全库）
- ORA padj<0.05：${sig}
- 首个 ORA 条目：${ora[0] ? `${ora[0].id}（overlap ${ora[0].overlap}，padj ${fmt(ora[0].padj)}）` : "无"}
- 首个 GSEA 条目：${gsea[0] ? `${gsea[0].id}（NES ${fmt(gsea[0].nes)}，padj ${fmt(gsea[0].padj)}）` : "无"}

统计：超几何过度表示 + Benjamini-Hochberg；预排序 GSEA 为加权 KS 与基因标签置换（100 次）。基因符号按人类 Gene Symbol 匹配。替换基因集请设置 \`BIOGENIUS_GENE_SET_GMT\`。
`,
      artifacts: [
        art("result", "result.tsv", "ORA enrichment table", oraTsv),
        art("enrichment.ora", "enrichment.tsv", "ORA enrichment table", oraTsv),
        art("enrichment.gsea", "gsea.tsv", "preranked GSEA table", gseaTsv),
      ],
    };
  },
});

registerRunner({
  id: "plot-pro-v1",
  dependencies: [NODE],
  async run(ctx) {
    const artifacts: Artifact[] = [];
    const notes: string[] = [];
    const deg = await maybeRead(ctx.inDir, ["deg.tsv", "table.tsv"]);
    if (deg) {
      const table = parseTable(deg.text);
      const geneCol = colIndex(table.header, ["gene", "symbol", "id"]);
      const lfcCol = colIndex(table.header, ["log2fc"]);
      const padjCol = colIndex(table.header, ["padj", "pvalue"]);
      if (geneCol >= 0 && lfcCol >= 0 && padjCol >= 0) {
        const rows: DegRow[] = table.rows.map((row) => ({
          gene: row[geneCol],
          baseMean: 0,
          log2FC: num(row[lfcCol]) || 0,
          pvalue: num(row[padjCol]) || 1,
          padj: num(row[padjCol]) || 1,
        }));
        artifacts.push(art("plot.volcano", "volcano.svg", "volcano plot", volcanoSvg(rows, "Differential expression")));
        notes.push(`火山图 ${rows.length} 个基因`);
      }
    }
    const matrixFile = await maybeRead(ctx.inDir, ["expression.tsv", "matrix.tsv"]);
    if (matrixFile) {
      const matrix = numericMatrix(parseTable(matrixFile.text));
      const bySample = matrix.columns.map((_, j) => matrix.values.map((row) => row[j]));
      const fit = pca(bySample, 2);
      artifacts.push(art("plot.heatmap", "heatmap.svg", "expression heatmap", heatmapSvg(matrix.ids, matrix.columns, matrix.values, "Expression")));
      artifacts.push(art("plot.pca", "pca.svg", "PCA of samples", pcaSvg(fit.scores, matrix.columns, "PCA")));
      notes.push(`热图/PCA：${matrix.ids.length} 基因 × ${matrix.columns.length} 样本`);
    }
    const survival = await maybeRead(ctx.inDir, ["survival.tsv", "clinical.tsv"]);
    let logrankP = "";
    if (survival) {
      const table = parseTable(survival.text);
      const timeCol = colIndex(table.header, ["time", "os_time", "days"]);
      const eventCol = colIndex(table.header, ["status", "event", "os_event"]);
      const groupCol = colIndex(table.header, ["group", "arm"]);
      if (timeCol < 0 || eventCol < 0 || groupCol < 0) {
        throw new RunnerInputError("survival.tsv 需要 time、status（1=事件）、group 三列。");
      }
      const time = table.rows.map((row) => num(row[timeCol]));
      const event = table.rows.map((row) => (num(row[eventCol]) > 0 ? 1 : 0));
      const group = table.rows.map((row) => row[groupCol]);
      const names = [...new Set(group)];
      if (names.length !== 2) throw new RunnerInputError("生存分析目前比较两个 group。");
      const test = logRank(time, event, group);
      logrankP = fmt(test.p);
      const series = names.map((name) => ({
        name,
        points: kaplanMeier(
          time.filter((_, i) => group[i] === name),
          event.filter((_, i) => group[i] === name),
        ),
      }));
      artifacts.push(art("plot.km", "survival.svg", "Kaplan-Meier curves", kmSvg(series, "Kaplan-Meier")));
      notes.push(`Kaplan-Meier n=${time.length}，log-rank p=${logrankP}`);
    }
    const boxes = await maybeRead(ctx.inDir, ["values.tsv", "groups.tsv"]);
    if (boxes) {
      const table = parseTable(boxes.text);
      const valueCol = colIndex(table.header, ["value", "y"]);
      const groupCol = colIndex(table.header, ["group", "arm"]);
      if (valueCol >= 0 && groupCol >= 0) {
        const bucket = new Map<string, number[]>();
        for (const row of table.rows) {
          const list = bucket.get(row[groupCol]) ?? [];
          const value = num(row[valueCol]);
          if (Number.isFinite(value)) list.push(value);
          bucket.set(row[groupCol], list);
        }
        const groups = [...bucket.entries()].map(([name, values]) => ({ name, values }));
        artifacts.push(art("plot.box", "box.svg", "group box plot", boxSvg(groups, "Group comparison")));
        notes.push(`箱线图 ${groups.length} 组`);
      }
    }
    if (!notes.length) {
      throw new RunnerInputError("没有可画的表。请提供 deg.tsv、expression.tsv、survival.tsv 或 values.tsv 中的至少一种，或勾选「使用演示数据」。");
    }
    ctx.log(`[plot-pro] ${notes.join("；")}`);
    const result = toTsv(
      ["item", "detail"],
      notes.map((note, i) => [`figure_${i + 1}`, note]).concat([["logrank_p", logrankP || "NA"]]),
    );
    artifacts.unshift(art("plot.summary", "result.tsv", "figure summary", result));
    return {
      report: `# 发表级图\n\n${notes.map((note) => `- ${note}`).join("\n")}\n\n图中只有坐标轴与数据，不含产品水印。生存曲线为 Kaplan-Meier，组间比较为 log-rank。\n`,
      artifacts,
    };
  },
});

registerRunner({
  id: "scrna-seq-v1",
  dependencies: [NODE],
  async run(ctx) {
    const input = await readNamed(ctx.inDir, ["counts.tsv", "matrix.tsv"], "细胞×基因计数矩阵");
    const matrix = numericMatrix(parseTable(input.text));
    if (matrix.columns.length < 30 || matrix.ids.length < 20) {
      throw new RunnerInputError("单细胞计数矩阵至少需要 20 个基因和 30 个细胞。这不是 FASTQ / Cell Ranger 流程。");
    }
    const cells = matrix.columns.map((cell, j) => matrix.values.map((row) => row[j]));
    const totals = cells.map((row) => row.reduce((a, b) => a + b, 0));
    const keepCells = totals.map((total, i) => (total >= 50 ? i : -1)).filter((i) => i >= 0);
    if (keepCells.length < 30) throw new RunnerInputError("质控后细胞不足 30 个（每个细胞至少 50 counts）。");
    const filtered = keepCells.map((i) => cells[i]);
    const cellIds = keepCells.map((i) => matrix.columns[i]);
    const normalized = libraryNormalize(filtered);
    const geneIndex = highlyVariable(
      matrix.ids.map((_, g) => normalized.map((row) => row[g])),
      Math.min(30, matrix.ids.length),
    );
    const reduced = normalized.map((row) => geneIndex.map((g) => row[g]));
    const fit = pca(reduced, Math.min(8, reduced[0].length));
    const chosen = chooseK(fit.scores, 2, Math.min(6, Math.floor(cellIds.length / 15)));
    const markers = clusterMarkers(normalized, matrix.ids, chosen.fit.labels, 6);
    ctx.log(`[scrna] cells=${cellIds.length} genes=${matrix.ids.length} k=${chosen.k} hvg=${geneIndex.length}`);
    const clusterTsv = toTsv(
      ["cell", "cluster"],
      cellIds.map((id, i) => [id, chosen.fit.labels[i]]),
    );
    const markerTsv = toTsv(
      ["cluster", "gene", "log2FC", "score"],
      markers.map((row) => [row.cluster, row.gene, fmt(row.log2Fc), fmt(row.pvalue)]),
    );
    const markerGenes = [...new Set(markers.map((row) => row.gene))].slice(0, 18);
    const heatGenes = markerGenes.map((gene) => matrix.ids.indexOf(gene)).filter((i) => i >= 0);
    const shown = cellIds.map((_, i) => i).filter((_, i) => i % Math.ceil(cellIds.length / 24) === 0);
    const heat = heatGenes.map((g) => shown.map((c) => normalized[c][g]));
    return {
      report: `# 单细胞计数矩阵聚类

- 输入：\`${input.name}\`，${matrix.ids.length} 基因 × ${matrix.columns.length} 细胞
- 质控后细胞：${cellIds.length}（文库 < 50 counts 的细胞已去掉）
- 高变基因：${geneIndex.length}
- 聚类数：${chosen.k}（PCA 空间轮廓系数选择的 k-means）
- 每个簇的 marker 见 markers.tsv

这是服务器端的计数矩阵分析，不是 Cell Ranger，也不从 FASTQ 比对。归一化为每细胞 10,000 counts 后 log1p。
`,
      artifacts: [
        art("scrna.clusters", "result.tsv", "cell cluster labels", clusterTsv),
        art("scrna.clusters", "clusters.tsv", "cell cluster labels", clusterTsv),
        art("scrna.markers", "markers.tsv", "marker genes per cluster", markerTsv),
        art("scrna.pca", "pca.svg", "PCA colored by cluster", pcaSvg(fit.scores, chosen.fit.labels.map(String), "scRNA PCA")),
        art("scrna.heatmap", "heatmap.svg", "marker heatmap", heatmapSvg(heatGenes.map((g) => matrix.ids[g]), shown.map((c) => cellIds[c]), heat, "Markers")),
      ],
    };
  },
});

registerRunner({
  id: "proteomics-v1",
  dependencies: [NODE],
  async run(ctx) {
    const intensities = await readNamed(ctx.inDir, ["intensities.tsv", "protein.tsv", "counts.tsv"], "蛋白强度矩阵");
    const meta = await readNamed(ctx.inDir, ["metadata.tsv"], "样本分组");
    const matrix = numericMatrix(parseTable(intensities.text));
    const grouping = groupsFromMeta(parseTable(meta.text), matrix.columns);
    const logged = matrix.values.map((row) => row.map((value) => Math.log2(value + 1)));
    const deg = differentialTable(matrix.ids, logged, grouping.groups, grouping.treat, grouping.ctrl);
    const sig = deg.filter((row) => row.padj < 0.05 && Math.abs(row.log2Fc) >= 1);
    ctx.log(`[proteomics] proteins=${deg.length} treat=${grouping.treat} ctrl=${grouping.ctrl} sig=${sig.length}`);
    const tsv = toTsv(
      ["protein", "baseMean", "log2FC", "pvalue", "padj"],
      deg.map((row) => [row.id, fmt(row.baseMean), fmt(row.log2Fc), fmt(row.pvalue), fmt(row.padj)]),
    );
    return {
      report: `# 蛋白强度差异

- 蛋白数：${deg.length}
- 对照 ${grouping.ctrl}（n=${grouping.groups.filter((g) => g === grouping.ctrl).length}） vs 处理 ${grouping.treat}
- |log2FC|≥1 且 padj<0.05：${sig.length}
- 方法：log2(强度+1) 后 Welch t 检验，Benjamini-Hochberg 校正

这是强度表差异分析，不是质谱搜库。
`,
      artifacts: [art("proteomics.deg", "result.tsv", "differential protein abundance", tsv)],
    };
  },
});

registerRunner({
  id: "multiomics-grn-v1",
  dependencies: [NODE],
  async run(ctx) {
    const input = await readNamed(ctx.inDir, ["expression.tsv", "counts.tsv", "matrix.tsv"], "表达矩阵");
    const matrix = numericMatrix(parseTable(input.text));
    const limitedGenes = matrix.ids.slice(0, 40);
    const limited = matrix.values.slice(0, 40);
    ctx.log(`[wgcna] genes=${limitedGenes.length} samples=${matrix.columns.length}`);
    const fit = wgcnaLite(limitedGenes, matrix.columns, limited);
    const moduleTsv = toTsv(
      ["module", "n_genes", "genes"],
      fit.modules.map((mod) => [mod.name, mod.genes.length, mod.genes.join(",")]),
    );
    const kmeTsv = toTsv(
      ["gene", "module", "kME"],
      fit.kme.map((row) => [row.gene, row.module, fmt(row.kme)]),
    );
    return {
      report: `# 共表达网络（WGCNA-lite）

- 基因：${limitedGenes.length}（超过 40 个时只用前 40 个）
- 样本：${matrix.columns.length}
- 软阈值 power=${fit.power}，scale-free R²≈${fmt(fit.scaleFreeR2)}
- 模块：${fit.modules.map((mod) => `${mod.name}(${mod.genes.length})`).join("，")}

方法：Pearson 相关、signed 邻接 max(r,0)^β、拓扑重叠、平均连锁并在差异度 0.45 处切模块。负相关基因不会并进同一模块。这不是完整 WGCNA（没有动态剪枝与外部性状相关的全部诊断）。
`,
      artifacts: [
        art("wgcna.modules", "result.tsv", "coexpression modules", moduleTsv),
        art("wgcna.kme", "kme.tsv", "gene-module membership", kmeTsv),
      ],
    };
  },
});

registerRunner({
  id: "enzyme-kinetics-v1",
  dependencies: [NODE],
  async run(ctx) {
    const input = await readNamed(ctx.inDir, ["kinetics.tsv", "assay.tsv"], "酶动力学表");
    const table = parseTable(input.text);
    const sCol = colIndex(table.header, ["substrate", "s", "concentration"]);
    const vCol = colIndex(table.header, ["velocity", "v", "rate"]);
    if (sCol < 0 || vCol < 0) throw new RunnerInputError("kinetics.tsv 需要 substrate 与 velocity 两列。");
    const substrate = table.rows.map((row) => num(row[sCol]));
    const velocity = table.rows.map((row) => num(row[vCol]));
    if (substrate.some((v) => !Number.isFinite(v) || v < 0) || velocity.some((v) => !Number.isFinite(v))) {
      throw new RunnerInputError("底物和速度必须是非负数字。");
    }
    const fit = fitMichaelisMenten(substrate, velocity);
    ctx.log(`[kinetics] n=${substrate.length} Vmax=${fit.vmax.toFixed(3)} Km=${fit.km.toFixed(3)} R2=${fit.r2.toFixed(3)}`);
    return {
      report: `# 米氏方程

- 点数：${substrate.length}
- Vmax = ${fmt(fit.vmax)}
- Km = ${fmt(fit.km)}
- R² = ${fmt(fit.r2)}

拟合为非线性最小二乘，v = Vmax·S / (Km + S)。圆二色谱、ITC 与 RNA 二级结构不在本期范围。
`,
      artifacts: [
        art(
          "kinetics.mm",
          "result.tsv",
          "Michaelis-Menten fit",
          toTsv(["parameter", "value"], [["Vmax", fmt(fit.vmax)], ["Km", fmt(fit.km)], ["R2", fmt(fit.r2)], ["n", String(substrate.length)]]),
        ),
      ],
    };
  },
});

registerRunner({
  id: "cell-comm-v1",
  dependencies: [NODE],
  async run(ctx) {
    const input = await readNamed(ctx.inDir, ["expression.tsv", "counts.tsv"], "细胞类型表达矩阵");
    const matrix = numericMatrix(parseTable(input.text));
    const pairs = await loadLigandReceptor();
    const scores = ligandReceptorScores(matrix.columns, matrix.ids, matrix.values, pairs, 30);
    const top = scores.slice(0, 30);
    ctx.log(`[cell-comm] celltypes=${matrix.columns.length} pairs_scored=${scores.length} top=${top[0]?.ligand}-${top[0]?.receptor}`);
    const tsv = toTsv(
      ["sender", "receiver", "ligand", "receptor", "score", "pvalue"],
      top.map((row) => [row.sender, row.receiver, row.ligand, row.receptor, fmt(row.score), fmt(row.pvalue)]),
    );
    return {
      report: `# 配体-受体打分

- 细胞类型：${matrix.columns.join("、")}
- 使用的配体-受体对来自内置精选表（不是 CellChat 全库）
- 最高分：${top[0] ? `${top[0].sender} → ${top[0].receiver} ${top[0].ligand}-${top[0].receptor}（score ${fmt(top[0].score)}，p ${fmt(top[0].pvalue)}）` : "无"}

分数是 sqrt(配体表达 × 受体表达)。p 值来自表达在细胞类型间的置换，仅作排序参考。
`,
      artifacts: [art("cellcomm.scores", "result.tsv", "ligand-receptor scores", tsv)],
    };
  },
});

registerRunner({
  id: "flow-cyto-v1",
  dependencies: [NODE],
  async run(ctx) {
    const input = await readNamed(ctx.inDir, ["events.tsv", "markers.tsv"], "事件×标记强度表");
    const matrix = numericMatrix(parseTable(input.text));
    if (matrix.columns.length < 3 || matrix.ids.length < 40) {
      throw new RunnerInputError("流式表至少需要 40 个事件和 3 个标记。请上传 FlowJo/FCS 导出的数值表，不是 FCS 二进制。");
    }
    const fit = kmeans(matrix.values, 3, 5);
    const medians = [0, 1, 2].map((cluster) =>
      matrix.columns.map((_, j) => {
        const vals = matrix.values.filter((_, i) => fit.labels[i] === cluster).map((row) => row[j]).sort((a, b) => a - b);
        return vals.length ? vals[Math.floor(vals.length / 2)] : 0;
      }),
    );
    ctx.log(`[flow] events=${matrix.ids.length} markers=${matrix.columns.join(",")} k=3`);
    const assign = toTsv(["event", "population"], matrix.ids.map((id, i) => [id, `P${fit.labels[i] + 1}`]));
    const medianTsv = toTsv(
      ["population", "n", ...matrix.columns],
      medians.map((row, cluster) => [`P${cluster + 1}`, matrix.values.filter((_, i) => fit.labels[i] === cluster).length, ...row.map((v) => fmt(v, 2))]),
    );
    return {
      report: `# 流式群体

- 事件：${matrix.ids.length}
- 标记：${matrix.columns.join("、")}
- 方法：标记强度上的 k-means（k=3）
- 各群中位强度见 result.tsv

这不是 FCS 门控，也不调用 FACS 仪器。
`,
      artifacts: [
        art("flow.medians", "result.tsv", "population median marker intensities", medianTsv),
        art("flow.events", "events_assigned.tsv", "event population labels", assign),
      ],
    };
  },
});

registerRunner({
  id: "immunology-assay-v1",
  dependencies: [NODE],
  async run(ctx) {
    const standards = await readNamed(ctx.inDir, ["standards.tsv"], "ELISA 标准曲线");
    const unknowns = await readNamed(ctx.inDir, ["unknowns.tsv"], "ELISA 样本");
    const std = parseTable(standards.text);
    const unk = parseTable(unknowns.text);
    const cCol = colIndex(std.header, ["concentration", "conc", "x"]);
    const oCol = colIndex(std.header, ["od", "response", "y"]);
    const idCol = colIndex(unk.header, ["sample", "id", "name"]);
    const uOd = colIndex(unk.header, ["od", "response", "y"]);
    if (cCol < 0 || oCol < 0 || idCol < 0 || uOd < 0) {
      throw new RunnerInputError("standards.tsv 需要 concentration、od；unknowns.tsv 需要 sample、od。");
    }
    const conc = std.rows.map((row) => num(row[cCol]));
    const od = std.rows.map((row) => num(row[oCol]));
    const fit = fitFourPl(conc, od);
    const calls = unk.rows.map((row) => {
      const response = num(row[uOd]);
      const estimated = invertFourPl(response, fit);
      return { id: row[idCol], od: response, concentration: estimated };
    });
    ctx.log(`[elisa] standards=${conc.length} unknowns=${calls.length} R2=${fit.r2.toFixed(3)}`);
    return {
      report: `# ELISA 四参数曲线

- 标准点：${conc.length}
- 拟合 R² = ${fmt(fit.r2)}
- 参数 a=${fmt(fit.a)} b=${fmt(fit.b)} c=${fmt(fit.c)} d=${fmt(fit.d)}
- 样本：${calls.filter((row) => row.concentration !== null).length} 个落在曲线可反解范围内

模型 y = d + (a-d) / (1 + (x/c)^b)。CFSE、IHC 与病毒滴度不在本期。
`,
      artifacts: [
        art(
          "elisa.concentrations",
          "result.tsv",
          "interpolated sample concentrations",
          toTsv(
            ["sample", "od", "concentration"],
            calls.map((row) => [row.id, fmt(row.od), row.concentration === null ? "NA" : fmt(row.concentration)]),
          ),
        ),
      ],
    };
  },
});

registerRunner({
  id: "physiology-v1",
  dependencies: [NODE],
  async run(ctx) {
    const rhythm = await maybeRead(ctx.inDir, ["rhythm.tsv"]);
    const groupsFile = await maybeRead(ctx.inDir, ["groups.tsv", "values.tsv"]);
    if (!rhythm && !groupsFile) throw new RunnerInputError("请提供 rhythm.tsv（hour, value）或 groups.tsv（group, value）。");
    const lines: string[] = [];
    const rows: (string | number)[][] = [];
    if (rhythm) {
      const table = parseTable(rhythm.text);
      const tCol = colIndex(table.header, ["hour", "time"]);
      const vCol = colIndex(table.header, ["value", "y"]);
      if (tCol < 0 || vCol < 0) throw new RunnerInputError("rhythm.tsv 需要 hour 与 value。");
      const fit = fitCosinor(table.rows.map((row) => num(row[tCol])), table.rows.map((row) => num(row[vCol])), 24);
      lines.push(`余弦节律（周期 24）：mesor ${fmt(fit.mesor)}，振幅 ${fmt(fit.amplitude)}，相位 ${fmt(fit.phase)} rad，R² ${fmt(fit.r2)}`);
      rows.push(["cosinor_mesor", fmt(fit.mesor)], ["cosinor_amplitude", fmt(fit.amplitude)], ["cosinor_phase_rad", fmt(fit.phase)], ["cosinor_r2", fmt(fit.r2)]);
    }
    if (groupsFile) {
      const table = parseTable(groupsFile.text);
      const gCol = colIndex(table.header, ["group"]);
      const vCol = colIndex(table.header, ["value", "y"]);
      if (gCol < 0 || vCol < 0) throw new RunnerInputError("groups.tsv 需要 group 与 value。");
      const bucket: Record<string, number[]> = {};
      for (const row of table.rows) {
        const value = num(row[vCol]);
        if (!Number.isFinite(value)) continue;
        (bucket[row[gCol]] ??= []).push(value);
      }
      const cmp = groupComparison(bucket);
      lines.push(`单因素方差分析 F=${fmt(cmp.anova.f)}，p=${fmt(cmp.anova.p)}`);
      rows.push(["anova_f", fmt(cmp.anova.f)], ["anova_p", fmt(cmp.anova.p)]);
      for (const pair of cmp.pairs) {
        lines.push(`${pair.a} - ${pair.b}：差值 ${fmt(pair.diff)}，Welch padj ${fmt(pair.padj)}`);
        rows.push([`${pair.a}_vs_${pair.b}_padj`, fmt(pair.padj)]);
      }
    }
    ctx.log(`[physiology] ${lines.join(" | ")}`);
    return {
      report: `# 生理节律与分组比较\n\n${lines.map((line) => `- ${line}`).join("\n")}\n\n余弦拟合固定周期 24。分组比较是 Welch t 与单因素 ANOVA。影像生理与纤毛频率不在本期。\n`,
      artifacts: [art("physiology.stats", "result.tsv", "cosinor and group tests", toTsv(["stat", "value"], rows))],
    };
  },
});

registerRunner({
  id: "glycoengineering-v1",
  dependencies: [NODE],
  async run(ctx) {
    const input = await readNamed(ctx.inDir, ["proteins.fasta", "proteins.fa"], "蛋白 FASTA");
    const records = parseFasta(input.text);
    const sites = findNGlycosylation(records);
    ctx.log(`[glyco] proteins=${records.length} N-X-S/T sites=${sites.length}`);
    return {
      report: `# N-糖基化基序

- 序列：${records.length}
- N-X-S/T（X 不是 P）位点：${sites.length}

这是序列模体扫描，不是实验验证的糖基化位点，也不查询糖工程数据库。
`,
      artifacts: [
        art(
          "glyco.sites",
          "result.tsv",
          "predicted N-glycosylation sequons",
          toTsv(["protein", "position", "motif"], sites.map((site) => [site.protein, site.position, site.motif])),
        ),
      ],
    };
  },
});

registerRunner({
  id: "trajectory-v1",
  dependencies: [NODE],
  async run(ctx) {
    const input = await readNamed(ctx.inDir, ["counts.tsv", "expression.tsv"], "细胞表达矩阵");
    const matrix = numericMatrix(parseTable(input.text));
    if (matrix.columns.length < 20) throw new RunnerInputError("拟时序至少需要 20 个细胞。");
    const cells = matrix.columns.map((id, j) => ({ id, expr: matrix.values.map((row) => Math.log1p(row[j])) }));
    const geneKeep = highlyVariable(
      matrix.ids.map((_, g) => cells.map((cell) => cell.expr[g])),
      Math.min(20, matrix.ids.length),
    );
    const points = cells.map((cell) => geneKeep.map((g) => cell.expr[g]));
    const fit = pca(points, 2);
    const pseudo = diffusionPseudotime(fit.scores, 6);
    ctx.log(`[trajectory] cells=${cells.length} root=${cells[pseudo.root].id}`);
    const tsv = toTsv(
      ["cell", "pseudotime", "pc1", "pc2"],
      cells.map((cell, i) => [cell.id, fmt(pseudo.pseudotime[i]), fmt(fit.scores[i][0]), fmt(fit.scores[i][1] ?? 0)]),
    );
    return {
      report: `# 扩散拟时序

- 细胞：${cells.length}
- 起点细胞（PC1 极端）：${cells[pseudo.root].id}
- 方法：log1p 后 PCA，在前两个主成分上建 k 近邻图，拟时序为到起点的图距离

这不是 RNA velocity，也不使用剪接/未剪接计数。
`,
      artifacts: [
        art("trajectory.pseudotime", "result.tsv", "diffusion pseudotime", tsv),
        art("trajectory.pca", "pca.svg", "PCA used for the trajectory graph", pcaSvg(fit.scores, cells.map(() => "cell"), "Trajectory PCA")),
      ],
    };
  },
});

registerRunner({
  id: "bulk-bridge-v1",
  dependencies: [NODE],
  async run(ctx) {
    const bulk = await readNamed(ctx.inDir, ["bulk.tsv", "counts.tsv"], "bulk 表达矩阵");
    const signature = await readNamed(ctx.inDir, ["signature.tsv"], "细胞类型特征矩阵");
    const bulkM = numericMatrix(parseTable(bulk.text));
    const sigM = numericMatrix(parseTable(signature.text));
    const sigIndex = new Map(sigM.ids.map((id, i) => [id, i]));
    const shared = bulkM.ids.filter((id) => sigIndex.has(id));
    if (shared.length < 8) throw new RunnerInputError("bulk 与 signature 共同基因不足 8 个。");
    ctx.log(`[deconv] shared_genes=${shared.length} samples=${bulkM.columns.length} types=${sigM.columns.length}`);
    const rows = bulkM.columns.map((sample) => {
      const b = shared.map((gene) => bulkM.values[bulkM.ids.indexOf(gene)][bulkM.columns.indexOf(sample)]);
      const a = shared.map((gene) => sigM.values[sigIndex.get(gene)!]);
      const fit = deconvolve(a, b);
      return { sample, fractions: fit.fractions, rmse: fit.rmse };
    });
    const tsv = toTsv(
      ["sample", ...sigM.columns, "rmse"],
      rows.map((row) => [row.sample, ...row.fractions.map((v) => fmt(v)), fmt(row.rmse)]),
    );
    return {
      report: `# Bulk 细胞比例（NNLS）

- 样本：${bulkM.columns.length}
- 细胞类型：${sigM.columns.join("、")}
- 共同基因：${shared.length}
- 方法：特征矩阵上的非负最小二乘，再归一化成比例

这不是单细胞参考的高阶反卷积，也不做轨迹插值。
`,
      artifacts: [art("deconv.fractions", "result.tsv", "cell-type fractions", tsv)],
    };
  },
});

registerRunner({
  id: "tf-motif-v1",
  dependencies: [NODE],
  async run(ctx) {
    const fasta = await readNamed(ctx.inDir, ["sequences.fasta", "sequences.fa"], "核酸 FASTA");
    const records = parseFasta(fasta.text);
    const motifFile = await maybeRead(ctx.inDir, ["motifs.tsv"]);
    const motifs = motifFile
      ? parseTable(motifFile.text).rows.map((row) => ({ name: row[0], iupac: row[1] })).filter((row) => row.name && row.iupac)
      : [{ name: "STAT_like", iupac: "TTCCNGGAA" }];
    const hits = motifs.flatMap((motif) => scanMotif(records, motif.iupac).map((hit) => ({ ...hit, motif: motif.name, iupac: motif.iupac })));
    ctx.log(`[motif] sequences=${records.length} motifs=${motifs.length} hits=${hits.length}`);
    return {
      report: `# IUPAC 模体扫描

- 序列：${records.length}
- 模体：${motifs.map((motif) => `${motif.name}:${motif.iupac}`).join("，")}
- 命中：${hits.length}（正负链精确匹配）

这不是 HOMER 富集，也没有背景序列的统计检验。
`,
      artifacts: [
        art(
          "motif.hits",
          "result.tsv",
          "IUPAC motif matches",
          toTsv(["sequence", "motif", "iupac", "position", "strand", "match"], hits.map((hit) => [hit.id, hit.motif, hit.iupac, hit.pos, hit.strand, hit.match])),
        ),
      ],
    };
  },
});

registerRunner({
  id: "molbio-clone-v1",
  dependencies: [NODE],
  async run(ctx) {
    const fasta = await readNamed(ctx.inDir, ["plasmid.fasta", "plasmid.fa", "sequence.fasta"], "质粒或片段 FASTA");
    const records = parseFasta(fasta.text);
    const seq = records.map((rec) => rec.seq).join("");
    const orfs = findOrfs(seq);
    const sites = findRestrictionSites(seq);
    const primers = await maybeRead(ctx.inDir, ["primers.tsv"]);
    const primerRows: (string | number)[][] = [];
    if (primers) {
      const table = parseTable(primers.text);
      const nameCol = colIndex(table.header, ["name", "id"]);
      const seqCol = colIndex(table.header, ["sequence", "seq"]);
      if (seqCol < 0) throw new RunnerInputError("primers.tsv 需要 sequence 列。");
      for (const row of table.rows) {
        const oligo = row[seqCol];
        primerRows.push([nameCol >= 0 ? row[nameCol] : oligo, oligo.length, fmt(primerTm(oligo), 2)]);
      }
    }
    ctx.log(`[molbio] length=${seq.length} orfs=${orfs.length} sites=${sites.length} primers=${primerRows.length}`);
    const summary = [
      ["sequence_bp", String(seq.length)],
      ["longest_orf_aa", orfs[0] ? String(orfs[0].lengthAa) : "0"],
      ["restriction_sites", String(sites.length)],
    ];
    return {
      report: `# 分子克隆辅助

- 序列长度：${seq.length} bp
- 最长 ORF：${orfs[0] ? `${orfs[0].lengthAa} aa（frame ${orfs[0].frame}，${orfs[0].start}-${orfs[0].end}）` : "未找到 ≥30 aa 的 ORF"}
- 限制性位点：${sites.map((site) => `${site.enzyme}@${site.position}`).join("，") || "无"}
- 引物 Tm：${primerRows.length} 条（SantaLucia 简化式，Na+ 50 mM）

Golden Gate 组装与质粒数据库注释不在本期。
`,
      artifacts: [
        art("molbio.summary", "result.tsv", "clone summary", toTsv(["item", "value"], summary)),
        art("molbio.sites", "restriction.tsv", "restriction sites", toTsv(["enzyme", "site", "position"], sites.map((site) => [site.enzyme, site.site, site.position]))),
        art("molbio.primers", "primers.tsv", "primer melting temperatures", toTsv(["name", "length", "tm_c"], primerRows.length ? primerRows : [["none", 0, "NA"]])),
      ],
    };
  },
});

registerRunner({
  id: "crispr-edit-v1",
  dependencies: [NODE],
  async run(ctx) {
    const refFile = await readNamed(ctx.inDir, ["reference.fasta", "reference.fa"], "参考序列");
    const clonesFile = await readNamed(ctx.inDir, ["clones.tsv", "clones.fasta"], "克隆序列");
    const reference = parseFasta(refFile.text)[0];
    let clones: { id: string; seq: string }[];
    if (clonesFile.name.toLowerCase().endsWith(".fasta") || clonesFile.name.toLowerCase().endsWith(".fa")) {
      clones = parseFasta(clonesFile.text);
    } else {
      const table = parseTable(clonesFile.text);
      const idCol = colIndex(table.header, ["id", "clone", "name"]);
      const seqCol = colIndex(table.header, ["sequence", "seq"]);
      if (idCol < 0 || seqCol < 0) throw new RunnerInputError("clones.tsv 需要 id 与 sequence。");
      clones = table.rows.map((row) => ({ id: row[idCol], seq: row[seqCol] }));
    }
    if (clones.length < 8) throw new RunnerInputError("至少需要 8 条克隆序列才能估计编辑效率。");
    const calls = classifyEdits(reference.seq, clones);
    const edited = calls.filter((call) => call.kind !== "unedited").length;
    const rate = edited / calls.length;
    ctx.log(`[crispr] clones=${calls.length} edited=${edited} rate=${rate.toFixed(3)}`);
    return {
      report: `# CRISPR 编辑结局

- 参考：${reference.id}（${reference.seq.length} bp）
- 克隆：${calls.length}
- 未编辑：${calls.filter((call) => call.kind === "unedited").length}
- 替换：${calls.filter((call) => call.kind === "substitution").length}
- indel：${calls.filter((call) => call.kind === "indel").length}
- 编辑效率：${fmt(rate)}

分类使用与参考序列的编辑距离。这不是扩增子深度测序，也不是 Perturb-seq。
`,
      artifacts: [
        art(
          "crispr.calls",
          "result.tsv",
          "per-clone edit calls",
          toTsv(["clone", "kind", "distance"], calls.map((call) => [call.id, call.kind, call.distance])),
        ),
      ],
    };
  },
});
