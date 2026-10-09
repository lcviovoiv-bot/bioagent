import { readFile } from "fs/promises";
import { join } from "path";
import { headerIndex, parseTable, readMatrix, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner } from "@/lib/pipelines/real/types";

const MARKERS = "data/genesets/celltype_markers.tsv";

async function markerTable(): Promise<Map<string, string[]>> {
  let text: string;
  try {
    text = await readFile(join(process.cwd(), MARKERS), "utf8");
  } catch {
    throw new RunnerUserError("缺少 celltype_markers.tsv。不会调用 CellTypist，也不会返回占位标签。");
  }
  const table = parseTable(text);
  const typeI = headerIndex(table.header, ["celltype", "type", "label"]);
  const geneI = headerIndex(table.header, ["gene", "marker"]);
  if (typeI < 0 || geneI < 0) throw new RunnerUserError("celltype_markers.tsv 需要 celltype 与 gene 列。");
  const markers = new Map<string, string[]>();
  for (const row of table.rows) {
    const type = row[typeI];
    const gene = row[geneI]?.toUpperCase();
    if (!type || !gene) continue;
    markers.set(type, [...(markers.get(type) || []), gene]);
  }
  if (!markers.size) throw new RunnerUserError("marker 表是空的。");
  return markers;
}

export const scAnnotationRunner: RealRunner = {
  pipelineId: "sc-annotation-v1",
  deps: [
    { id: "node", kind: "node", required: true, purpose: "离线 marker 均值打分" },
    { id: "markers", kind: "data", required: true, path: MARKERS, purpose: "精选细胞类型 marker，不是 CellTypist 模型" },
  ],
  demoFiles: [{ src: "data/demo/phase1/scrna_counts.tsv", dest: "counts.tsv" }],
  async run(ctx) {
    const input = requireInput(
      ctx.inputs,
      ["counts.tsv", "matrix.tsv", "scrna_counts.tsv"],
      "单细胞注释需要基因×细胞计数矩阵。CellTypist / SingleR / Azimuth / scPred 不在本 SKU。",
    );
    const markers = await markerTable();
    const matrix = readMatrix(input.text);
    if (matrix.colIds.length < 4) throw new RunnerUserError("细胞少于 4 个，无法注释。");
    const nCount = matrix.colIds.map((_, j) => matrix.values.reduce((s, row) => s + row[j], 0));
    const sorted = nCount.slice().sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)] || 1;
    const geneAt = new Map(matrix.rowIds.map((gene, i) => [gene.toUpperCase(), i]));
    const used = new Map<string, string[]>();
    for (const [type, genes] of markers) {
      const hit = genes.filter((gene) => geneAt.has(gene));
      if (hit.length) used.set(type, hit);
    }
    if (!used.size) throw new RunnerUserError("marker 基因在矩阵中一个都没有。请换 marker 表或检查基因名。");
    const rows = matrix.colIds.map((cell, j) => {
      const lib = nCount[j] || 1;
      const scores = [...used.entries()].map(([type, genes]) => {
        const vals = genes.map((gene) => Math.log1p((matrix.values[geneAt.get(gene) as number][j] / lib) * med));
        return { type, score: vals.reduce((a, b) => a + b, 0) / vals.length };
      });
      scores.sort((a, b) => b.score - a.score || a.type.localeCompare(b.type));
      const best = scores[0];
      const second = scores[1]?.score ?? 0;
      return [cell, best.type, best.score.toFixed(4), (best.score - second).toFixed(4)];
    });
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(String(row[1]), (counts.get(String(row[1])) || 0) + 1);
    const summary = [...counts.entries()].map(([type, n]) => `${type} ${n}`).join("，");
    ctx.log(`[sc-annotation] cells=${rows.length} types=${counts.size}`);
    return {
      logs: [],
      summary: `按离线 marker 均值给 ${rows.length} 个细胞打标签：${summary}。`,
      method:
        "文库归一化到中位文库后 log1p，对每个细胞取各类型 marker 的平均表达，取得分最高的类型。margin 是第一名与第二名的差。",
      limitations:
        "不是 CellTypist、SingleR、Azimuth 或 scPred。请求这些工具时作业失败，不会联网下载模型，也不会返回占位标签。marker 表是精选子集。",
      outputs: [
        {
          id: "annotation.labels",
          filename: "labels.tsv",
          kind: "table",
          contents: tsv(["cell", "celltype", "score", "margin"], rows),
        },
      ],
    };
  },
};

export const scBatchRunner: RealRunner = {
  pipelineId: "sc-batch-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "按批次减均值的位置校正" }],
  demoFiles: [
    { src: "data/demo/skus/sc-batch-v1/counts.tsv", dest: "counts.tsv" },
    { src: "data/demo/skus/sc-batch-v1/metadata.tsv", dest: "metadata.tsv" },
  ],
  async run(ctx) {
    const counts = requireInput(
      ctx.inputs,
      ["counts.tsv", "matrix.tsv"],
      "批次校正需要基因×细胞计数矩阵和带 batch 列的 metadata。",
    );
    const meta = requireInput(
      ctx.inputs,
      ["metadata.tsv", "meta.tsv"],
      "批次校正需要 metadata.tsv（细胞 id 与 batch 列）。Harmony / scVI 未安装。",
    );
    const matrix = readMatrix(counts.text);
    const table = parseTable(meta.text);
    const idI = headerIndex(table.header, ["cell", "barcode", "sample", "spot"]);
    const batchI = headerIndex(table.header, ["batch"]);
    if (idI < 0 || batchI < 0) {
      throw new RunnerUserError("metadata 需要细胞 id 与 batch 列。缺 batch 列时失败，不会假装已经做过 Harmony。");
    }
    const batchOf = new Map(table.rows.map((row) => [row[idI], row[batchI]]));
    const keep = matrix.colIds.map((cell, j) => (batchOf.get(cell) ? j : -1)).filter((j) => j >= 0);
    const batches = new Map<string, number[]>();
    for (const j of keep) {
      const batch = batchOf.get(matrix.colIds[j]) as string;
      batches.set(batch, [...(batches.get(batch) || []), j]);
    }
    if (batches.size < 2 || [...batches.values()].some((members) => members.length < 2)) {
      throw new RunnerUserError("至少需要两个批次，且每个批次至少 2 个细胞。");
    }
    const names = [...batches.keys()];
    const log = matrix.values.map((row) => row.map((value) => Math.log1p(value)));
    const effect: (string | number)[][] = [];
    const corrected = matrix.rowIds.map((gene, gi) => {
      const values = log[gi];
      const global = keep.reduce((sum, j) => sum + values[j], 0) / keep.length;
      const batchMean = new Map(names.map((name) => [name, 0]));
      for (const name of names) {
        const members = batches.get(name) as number[];
        batchMean.set(name, members.reduce((sum, j) => sum + values[j], 0) / members.length);
      }
      const a = batchMean.get(names[0]) as number;
      const b = batchMean.get(names[1]) as number;
      const before = Math.abs(a - b);
      let afterSumA = 0;
      let afterSumB = 0;
      const row = matrix.colIds.map((_, j) => {
        const batch = batchOf.get(matrix.colIds[j]);
        if (!batch || !batchMean.has(batch)) return values[j].toFixed(4);
        return (values[j] - (batchMean.get(batch) as number) + global).toFixed(4);
      });
      const correctedNum = row.map(Number);
      const membersA = batches.get(names[0]) as number[];
      const membersB = batches.get(names[1]) as number[];
      afterSumA = membersA.reduce((sum, j) => sum + correctedNum[j], 0) / membersA.length;
      afterSumB = membersB.reduce((sum, j) => sum + correctedNum[j], 0) / membersB.length;
      effect.push([gene, before.toFixed(6), Math.abs(afterSumA - afterSumB).toFixed(6)]);
      return [gene, ...row];
    });
    const meanBefore = effect.reduce((sum, row) => sum + Number(row[1]), 0) / effect.length;
    ctx.log(`[sc-batch] genes=${matrix.rowIds.length} batches=${names.join(",")}`);
    return {
      logs: [],
      summary: `对 ${names.length} 个批次做位置校正。前两个批次在 log1p 空间的平均绝对差从 ${meanBefore.toFixed(3)} 降到约 0。`,
      method: "对每个基因做 log1p，减去该批次均值再加回全体均值。这是 ComBat 的位置项，没有经验贝叶斯收缩。",
      limitations: "不是 Harmony，也不是 scVI。请求 harmony / scvi 时作业失败。非线性批次和计数深度差异不会被这一步消掉。",
      outputs: [
        {
          id: "batch.effect",
          filename: "batch_effect.tsv",
          kind: "table",
          contents: tsv(["gene", "delta_before", "delta_after"], effect),
        },
        {
          id: "batch.corrected",
          filename: "corrected.tsv",
          kind: "table",
          contents: tsv(["gene", ...matrix.colIds], corrected),
        },
      ],
    };
  },
};
