import { readFile } from "fs/promises";
import { join } from "path";
import { kmeans } from "@/lib/pipelines/real/stats";
import { headerIndex, parseTable, readMatrix, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner } from "@/lib/pipelines/real/types";

const LR = "data/genesets/ligand_receptor.tsv";

type Spot = { id: string; x: number; y: number; col: number };

function readCoords(text: string, colIds: string[]): Spot[] {
  const table = parseTable(text);
  const idI = headerIndex(table.header, ["spot", "barcode", "cell"]);
  const xI = headerIndex(table.header, ["x", "array_col", "x_coord"]);
  const yI = headerIndex(table.header, ["y", "array_row", "y_coord"]);
  if (xI < 0 || yI < 0) throw new RunnerUserError("坐标表需要 x 与 y 列。不会用样本序号伪造坐标。");
  const idCol = idI >= 0 ? idI : 0;
  const at = new Map<string, { x: number; y: number }>();
  for (const row of table.rows) {
    const x = Number(row[xI]);
    const y = Number(row[yI]);
    if (!row[idCol] || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    at.set(row[idCol], { x, y });
  }
  const spots = colIds
    .map((id, col) => {
      const hit = at.get(id);
      return hit ? { id, x: hit.x, y: hit.y, col } : null;
    })
    .filter((spot): spot is Spot => Boolean(spot));
  if (spots.length < 4) throw new RunnerUserError(`坐标与表达矩阵匹配到的点只有 ${spots.length} 个，至少需要 4 个。`);
  return spots;
}

function requireCoords(inputs: Map<string, string>, colIds: string[]): Spot[] {
  const found = requireInput(
    inputs,
    ["coords.tsv", "coordinates.tsv", "positions.tsv", "spatial.tsv"],
    "空间分析需要坐标表（spot, x, y）。缺文件时失败，不会用样本序号伪造坐标。",
  );
  return readCoords(found.text, colIds);
}

type Edge = { a: number; b: number; d: number };

function knn(spots: Spot[], k = 4): Edge[] {
  const kk = Math.min(k, spots.length - 1);
  if (kk < 1) throw new RunnerUserError("点太少，无法建邻域。");
  const edges: Edge[] = [];
  for (let i = 0; i < spots.length; i++) {
    const ranked = spots
      .map((spot, j) => ({ j, d: Math.hypot(spots[i].x - spot.x, spots[i].y - spot.y) }))
      .filter((item) => item.j !== i)
      .sort((p, q) => p.d - q.d || p.j - q.j)
      .slice(0, kk);
    for (const item of ranked) edges.push({ a: i, b: item.j, d: item.d });
  }
  return edges;
}

function moran(values: number[], edges: Edge[]): number {
  const n = values.length;
  const mu = values.reduce((a, b) => a + b, 0) / n;
  const den = values.reduce((sum, value) => sum + (value - mu) ** 2, 0);
  if (!den || !edges.length) return 0;
  const num = edges.reduce((sum, edge) => sum + (values[edge.a] - mu) * (values[edge.b] - mu), 0);
  return (n / edges.length) * (num / den);
}

function geary(values: number[], edges: Edge[]): number {
  const n = values.length;
  const mu = values.reduce((a, b) => a + b, 0) / n;
  const den = values.reduce((sum, value) => sum + (value - mu) ** 2, 0);
  if (!den || !edges.length) return 0;
  const num = edges.reduce((sum, edge) => sum + (values[edge.a] - values[edge.b]) ** 2, 0);
  return ((n - 1) / (2 * edges.length)) * (num / den);
}

const GRID = [
  { src: "data/demo/skus/spatial-grid/counts.tsv", dest: "counts.tsv" },
  { src: "data/demo/skus/spatial-grid/coords.tsv", dest: "coords.tsv" },
];

function loadCounts(inputs: Map<string, string>) {
  const found = requireInput(
    inputs,
    ["counts.tsv", "matrix.tsv", "expression.tsv"],
    "空间分析需要基因×spot 表达矩阵和坐标表。",
  );
  return readMatrix(found.text);
}

export const spatialTxRunner: RealRunner = {
  pipelineId: "spatial-tx-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "spot QC 与坐标邻域上的 Moran" }],
  demoFiles: GRID,
  async run(ctx) {
    const matrix = loadCounts(ctx.inputs);
    const spots = requireCoords(ctx.inputs, matrix.colIds);
    const edges = knn(spots, 4);
    const qc = spots.map((spot) => {
      const nCount = matrix.values.reduce((sum, row) => sum + row[spot.col], 0);
      const nFeature = matrix.values.reduce((sum, row) => sum + (row[spot.col] > 0 ? 1 : 0), 0);
      return [spot.id, spot.x, spot.y, nCount.toFixed(0), String(nFeature)];
    });
    const genes = matrix.rowIds.map((gene, gi) => {
      const values = spots.map((spot) => Math.log1p(matrix.values[gi][spot.col]));
      return { gene, moran: moran(values, edges), geary: geary(values, edges) };
    });
    genes.sort((a, b) => Math.abs(b.moran) - Math.abs(a.moran));
    ctx.log(`[spatial-tx] spots=${spots.length} edges=${edges.length}`);
    return {
      logs: [],
      summary: `${spots.length} 个 spot，kNN 边 ${edges.length}。Moran 最高的基因：${genes.slice(0, 3).map((gene) => `${gene.gene} ${gene.moran.toFixed(3)}`).join("，")}。`,
      method: "按坐标做 kNN（k=4），在 log1p 表达上计算 Moran’s I 与 Geary’s C。同时写出每个 spot 的 nCount / nFeature。",
      limitations: "不是 Space Ranger，也不是 Scanpy/Squidpy。缺坐标时失败，不会用样本序号铺网格。没有组织学图像配准。",
      outputs: [
        {
          id: "spatial.qc",
          filename: "spot_qc.tsv",
          kind: "table",
          contents: tsv(["spot", "x", "y", "nCount", "nFeature"], qc),
        },
        {
          id: "spatial.genes",
          filename: "spatial_genes.tsv",
          kind: "table",
          contents: tsv(
            ["gene", "moran_i", "geary_c"],
            genes.map((gene) => [gene.gene, gene.moran.toFixed(4), gene.geary.toFixed(4)]),
          ),
        },
      ],
    };
  },
};

export const spatialNeighborsRunner: RealRunner = {
  pipelineId: "spatial-neighbors-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "坐标 kNN 邻域图" }],
  demoFiles: [{ src: "data/demo/skus/spatial-grid/coords.tsv", dest: "coords.tsv" }],
  async run(ctx) {
    const found = requireInput(
      ctx.inputs,
      ["coords.tsv", "coordinates.tsv", "positions.tsv", "spatial.tsv"],
      "邻域图需要坐标表（spot, x, y）。缺文件时失败。",
    );
    const table = parseTable(found.text);
    const idI = headerIndex(table.header, ["spot", "barcode", "cell"]);
    const xI = headerIndex(table.header, ["x", "array_col"]);
    const yI = headerIndex(table.header, ["y", "array_row"]);
    if (xI < 0 || yI < 0) throw new RunnerUserError("坐标表需要 x 与 y 列。");
    const spots: Spot[] = [];
    table.rows.forEach((row, index) => {
      const x = Number(row[xI]);
      const y = Number(row[yI]);
      const id = idI >= 0 ? row[idI] : row[0];
      if (!id || !Number.isFinite(x) || !Number.isFinite(y)) return;
      spots.push({ id, x, y, col: index });
    });
    if (spots.length < 4) throw new RunnerUserError("有效坐标少于 4 个。");
    const edges = knn(spots, 4);
    ctx.log(`[spatial-neighbors] spots=${spots.length} edges=${edges.length}`);
    return {
      logs: [],
      summary: `${spots.length} 个点，每个点连接 ${Math.min(4, spots.length - 1)} 个最近邻，有向边 ${edges.length}。`,
      method: "欧氏距离 kNN，k=4，距离相同时按下标打破平局。不是 Delaunay，也不是 Squidpy 的半径图。",
      limitations: "请求 squidpy / scanpy 时作业失败。没有组织图像上的像素邻域。",
      outputs: [
        {
          id: "spatial.edges",
          filename: "edges.tsv",
          kind: "table",
          contents: tsv(
            ["spot", "neighbor", "edge_type", "distance"],
            edges.map((edge) => [spots[edge.a].id, spots[edge.b].id, "knn", edge.d.toFixed(4)]),
          ),
        },
      ],
    };
  },
};

export const spatialStatsRunner: RealRunner = {
  pipelineId: "spatial-stats-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "kNN 权重上的 Moran / Geary" }],
  demoFiles: GRID,
  async run(ctx) {
    const matrix = loadCounts(ctx.inputs);
    const spots = requireCoords(ctx.inputs, matrix.colIds);
    const edges = knn(spots, 4);
    const genes = matrix.rowIds.map((gene, gi) => {
      const values = spots.map((spot) => Math.log1p(matrix.values[gi][spot.col]));
      return [gene, moran(values, edges).toFixed(4), geary(values, edges).toFixed(4)];
    });
    ctx.log(`[spatial-stats] spots=${spots.length} genes=${genes.length}`);
    return {
      logs: [],
      summary: `在 ${spots.length} 个 spot 的 kNN 上计算 ${genes.length} 个基因的 Moran’s I 与 Geary’s C。`,
      method: "权重是二值 kNN（k=4）。Moran 用邻居偏离的乘积，Geary 用邻居差的平方。没有置换 p 值。",
      limitations: "不是 Squidpy 的置换检验。空间自相关高不等于因果。缺坐标时失败。",
      outputs: [
        {
          id: "spatial.autocorr",
          filename: "spatial_autocorr.tsv",
          kind: "table",
          contents: tsv(["gene", "moran_i", "geary_c"], genes),
        },
      ],
    };
  },
};

export const spatialDomainsRunner: RealRunner = {
  pipelineId: "spatial-domains-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "表达 k-means 后按空间位置命名结构域" }],
  demoFiles: GRID,
  async run(ctx) {
    const matrix = loadCounts(ctx.inputs);
    const spots = requireCoords(ctx.inputs, matrix.colIds);
    const points = spots.map((spot) => matrix.values.map((row) => Math.log1p(row[spot.col])));
    const k = Math.min(2, spots.length);
    const km = kmeans(points, k, 1);
    const groups = new Map<number, number[]>();
    km.labels.forEach((label, i) => groups.set(label, [...(groups.get(label) || []), spots[i].x]));
    const order = [...groups.entries()].sort((a, b) => {
      const ma = a[1].reduce((s, x) => s + x, 0) / a[1].length;
      const mb = b[1].reduce((s, x) => s + x, 0) / b[1].length;
      return ma - mb;
    });
    const name = new Map(order.map(([label], i) => [label, `domain_${i}`]));
    const rows = spots.map((spot, i) => [spot.id, name.get(km.labels[i]) || "domain_0", spot.x, spot.y]);
    ctx.log(`[spatial-domains] spots=${spots.length} k=${k}`);
    return {
      logs: [],
      summary: `${spots.length} 个 spot 分成 ${order.length} 个结构域，并按平均 x 从左到右命名为 domain_0…。`,
      method: "对 log1p 表达做 k-means（k=2，种子 1），再按每个簇的平均 x 排序命名。不是 SpaGCN，也不用组织学图像。",
      limitations: "请求 spagcn / scanpy 时作业失败。簇编号在重跑时由种子固定，但不是解剖金标准。",
      outputs: [
        {
          id: "spatial.domains",
          filename: "domains.tsv",
          kind: "table",
          contents: tsv(["spot", "domain", "x", "y"], rows),
        },
      ],
    };
  },
};

export const spatialCommRunner: RealRunner = {
  pipelineId: "spatial-comm-v1",
  deps: [
    { id: "node", kind: "node", required: true, purpose: "空间邻居上的配体受体乘积" },
    { id: "lr.table", kind: "data", required: true, path: LR, purpose: "精选配体-受体对" },
  ],
  demoFiles: [...GRID, { src: "data/demo/skus/spatial-grid/metadata.tsv", dest: "metadata.tsv" }],
  async run(ctx) {
    const matrix = loadCounts(ctx.inputs);
    const spots = requireCoords(ctx.inputs, matrix.colIds);
    const meta = requireInput(
      ctx.inputs,
      ["metadata.tsv", "meta.tsv"],
      "空间通讯需要 metadata（spot 与 celltype）以及坐标。COMMOT 未安装。",
    );
    const table = parseTable(meta.text);
    const idI = headerIndex(table.header, ["spot", "barcode", "cell"]);
    const typeI = headerIndex(table.header, ["celltype", "cell_type"]);
    if (idI < 0 || typeI < 0) throw new RunnerUserError("metadata 需要 spot 与 celltype 列。");
    const typeOf = new Map(table.rows.map((row) => [row[idI], row[typeI]]));
    const typed = spots.filter((spot) => typeOf.get(spot.id));
    if (typed.length < 4) throw new RunnerUserError("能匹配到细胞类型的 spot 少于 4 个。");
    const edges = knn(typed, 4);
    const pairs = new Set<string>();
    for (const edge of edges) {
      const a = typeOf.get(typed[edge.a].id) as string;
      const b = typeOf.get(typed[edge.b].id) as string;
      if (a && b && a !== b) pairs.add(`${a}\t${b}`);
    }
    if (!pairs.size) throw new RunnerUserError("不同细胞类型之间没有邻接边，无法计算空间通讯。");
    let lrText: string;
    try {
      lrText = await readFile(join(process.cwd(), LR), "utf8");
    } catch {
      throw new RunnerUserError("缺少 ligand_receptor.tsv。不会返回占位配体受体分数。");
    }
    const lr = parseTable(lrText);
    const ligI = headerIndex(lr.header, ["ligand"]);
    const recI = headerIndex(lr.header, ["receptor"]);
    if (ligI < 0 || recI < 0) throw new RunnerUserError("ligand_receptor.tsv 需要 ligand 与 receptor 列。");
    const geneAt = new Map(matrix.rowIds.map((gene, i) => [gene.toUpperCase(), i]));
    const byType = new Map<string, number[]>();
    typed.forEach((spot, index) => {
      const type = typeOf.get(spot.id) as string;
      byType.set(type, [...(byType.get(type) || []), index]);
    });
    const meanOf = (type: string, gene: string) => {
      const gi = geneAt.get(gene.toUpperCase());
      const members = byType.get(type) || [];
      if (gi === undefined || !members.length) return null;
      const vals = members.map((index) => Math.log1p(matrix.values[gi][typed[index].col]));
      return vals.reduce((a, b) => a + b, 0) / vals.length;
    };
    const rows: (string | number)[][] = [];
    for (const pair of pairs) {
      const [sender, receiver] = pair.split("\t");
      for (const row of lr.rows) {
        const ligand = meanOf(sender, row[ligI]);
        const receptor = meanOf(receiver, row[recI]);
        if (ligand === null || receptor === null) continue;
        const score = ligand * receptor;
        if (score <= 0) continue;
        rows.push([sender, receiver, row[ligI], row[recI], score.toFixed(4)]);
      }
    }
    rows.sort((a, b) => Number(b[4]) - Number(a[4]));
    if (!rows.length) throw new RunnerUserError("邻接类型对上没有能对上的配体受体。");
    ctx.log(`[spatial-comm] pairs=${pairs.size} scores=${rows.length}`);
    return {
      logs: [],
      summary: `邻接细胞类型 ${pairs.size} 对，配体受体分数 ${rows.length} 条。最高：${rows[0][0]}→${rows[0][1]} ${rows[0][2]}-${rows[0][3]}。`,
      method: "只保留 kNN 上实际相邻的不同细胞类型。分数是发送方配体与接收方受体的 log1p 平均表达乘积。",
      limitations: "不是 COMMOT，也不是 CellChat 的置换。配体表是精选子集。请求 commot / squidpy 时作业失败。",
      outputs: [
        {
          id: "spatial.lr",
          filename: "spatial_lr.tsv",
          kind: "table",
          contents: tsv(["sender", "receiver", "ligand", "receptor", "score"], rows),
        },
      ],
    };
  },
};
