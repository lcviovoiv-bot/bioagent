import { mean, mulberry32, nnls, pearson, variance } from "@/lib/analysis/stats";

export type PcaResult = {
  scores: number[][];
  loadings: number[][];
  varianceFraction: number[];
};

/** Column-center observations×features and return the top k principal components. */
export function pca(observations: number[][], k: number): PcaResult {
  const n = observations.length;
  const p = observations[0]?.length ?? 0;
  if (n < 3 || p < 2) throw new Error("PCA 至少需要 3 个观测和 2 个特征");
  const kk = Math.max(1, Math.min(k, n - 1, p));
  const center = Array(p).fill(0);
  for (let j = 0; j < p; j++) center[j] = mean(observations.map((row) => row[j]));
  const x = observations.map((row) => row.map((v, j) => v - center[j]));
  const gram = Array.from({ length: p }, () => Array(p).fill(0));
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < p; a++) {
      for (let b = a; b < p; b++) gram[a][b] += x[i][a] * x[i][b];
    }
  }
  for (let a = 0; a < p; a++) for (let b = 0; b < a; b++) gram[a][b] = gram[b][a];
  const loadings: number[][] = [];
  const eigenvalues: number[] = [];
  const rng = mulberry32(7);
  for (let comp = 0; comp < kk; comp++) {
    let v = Array.from({ length: p }, () => rng() * 2 - 1);
    for (let iter = 0; iter < 40; iter++) {
      const next = Array(p).fill(0);
      for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) next[a] += gram[a][b] * v[b];
      for (const prev of loadings) {
        const dot = next.reduce((s, value, i) => s + value * prev[i], 0);
        for (let a = 0; a < p; a++) next[a] -= dot * prev[a];
      }
      const norm = Math.sqrt(next.reduce((s, value) => s + value * value, 0)) || 1;
      v = next.map((value) => value / norm);
    }
    let lambda = 0;
    const gv = Array(p).fill(0);
    for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) gv[a] += gram[a][b] * v[b];
    for (let a = 0; a < p; a++) lambda += v[a] * gv[a];
    loadings.push(v);
    eigenvalues.push(Math.max(0, lambda));
  }
  const total = eigenvalues.reduce((a, b) => a + b, 0) || 1;
  const scores = x.map((row) => loadings.map((loading) => row.reduce((s, value, j) => s + value * loading[j], 0)));
  return {
    scores,
    loadings,
    varianceFraction: eigenvalues.map((value) => value / total),
  };
}

export type KMeans = { labels: number[]; centroids: number[][]; inertia: number };

export function kmeans(points: number[][], k: number, seed = 3, restarts = 6): KMeans {
  const n = points.length;
  const d = points[0]?.length ?? 0;
  if (n < k) throw new Error(`聚类样本数 ${n} 小于 k=${k}`);
  let best: KMeans | null = null;
  for (let restart = 0; restart < restarts; restart++) {
    const rng = mulberry32(seed + restart * 17);
    const centroids: number[][] = [];
    const first = Math.floor(rng() * n);
    centroids.push(points[first].slice());
    while (centroids.length < k) {
      const dist = points.map((point) => {
        let bestDist = Infinity;
        for (const c of centroids) bestDist = Math.min(bestDist, sqDist(point, c));
        return bestDist;
      });
      const sum = dist.reduce((a, b) => a + b, 0) || 1;
      let pick = rng() * sum;
      let idx = 0;
      for (; idx < n; idx++) {
        pick -= dist[idx];
        if (pick <= 0) break;
      }
      centroids.push(points[Math.min(idx, n - 1)].slice());
    }
    let labels = Array(n).fill(0);
    for (let iter = 0; iter < 40; iter++) {
      let moved = false;
      const next = points.map((point) => {
        let bi = 0;
        let bd = Infinity;
        for (let c = 0; c < k; c++) {
          const dist = sqDist(point, centroids[c]);
          if (dist < bd) {
            bd = dist;
            bi = c;
          }
        }
        return bi;
      });
      for (let i = 0; i < n; i++) if (next[i] !== labels[i]) moved = true;
      labels = next;
      for (let c = 0; c < k; c++) {
        const members = points.filter((_, i) => labels[i] === c);
        if (!members.length) continue;
        centroids[c] = Array.from({ length: d }, (_, j) => mean(members.map((row) => row[j])));
      }
      if (!moved) break;
    }
    let inertia = 0;
    for (let i = 0; i < n; i++) inertia += sqDist(points[i], centroids[labels[i]]);
    if (!best || inertia < best.inertia) best = { labels, centroids, inertia };
  }
  return best!;
}

function sqDist(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return s;
}

export function meanSilhouette(points: number[][], labels: number[]): number {
  const n = points.length;
  const clusters = [...new Set(labels)];
  if (clusters.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const same = labels.map((label, j) => (label === labels[i] && j !== i ? j : -1)).filter((j) => j >= 0);
    const a = same.length ? mean(same.map((j) => Math.sqrt(sqDist(points[i], points[j])))) : 0;
    let b = Infinity;
    for (const cluster of clusters) {
      if (cluster === labels[i]) continue;
      const others = labels.map((label, j) => (label === cluster ? j : -1)).filter((j) => j >= 0);
      if (!others.length) continue;
      b = Math.min(b, mean(others.map((j) => Math.sqrt(sqDist(points[i], points[j])))));
    }
    const denom = Math.max(a, b) || 1;
    total += (b - a) / denom;
  }
  return total / n;
}

export function chooseK(points: number[][], minK: number, maxK: number): { k: number; fit: KMeans } {
  let bestK = minK;
  let bestScore = -Infinity;
  let bestFit = kmeans(points, minK);
  const upper = Math.min(maxK, points.length - 1);
  for (let k = minK; k <= upper; k++) {
    const fit = kmeans(points, k, 11 + k);
    const score = meanSilhouette(points, fit.labels);
    if (score > bestScore) {
      bestScore = score;
      bestK = k;
      bestFit = fit;
    }
  }
  return { k: bestK, fit: bestFit };
}

export type WgcnaModule = { name: string; genes: string[]; eigengene: number[] };

export function wgcnaLite(genes: string[], samples: string[], values: number[][]): {
  power: number;
  scaleFreeR2: number;
  modules: WgcnaModule[];
  kme: { gene: string; module: string; kme: number }[];
} {
  const nGene = genes.length;
  const nSample = samples.length;
  if (nGene < 8 || nSample < 6) throw new Error("WGCNA-lite 至少需要 8 个基因和 6 个样本。");
  const cor = Array.from({ length: nGene }, () => Array(nGene).fill(0));
  for (let i = 0; i < nGene; i++) {
    cor[i][i] = 1;
    for (let j = i + 1; j < nGene; j++) {
      const r = pearson(values[i], values[j]);
      cor[i][j] = r;
      cor[j][i] = r;
    }
  }
  let bestPower = 6;
  let bestR2 = -Infinity;
  for (const power of [1, 2, 4, 6, 8, 10, 12]) {
    const k = connectivity(cor, power);
    const r2 = scaleFreeR2(k);
    if (r2 > bestR2) {
      bestR2 = r2;
      bestPower = power;
    }
  }
  const adj = cor.map((row) => row.map((value) => Math.max(0, value) ** bestPower));
  for (let i = 0; i < nGene; i++) adj[i][i] = 0;
  const tom = topologicalOverlap(adj);
  const dist = tom.map((row, i) => row.map((value, j) => (i === j ? 0 : 1 - value)));
  const labels = cutAverageLinkage(dist, 0.45);
  const buckets = new Map<number, number[]>();
  labels.forEach((label, i) => {
    const list = buckets.get(label) ?? [];
    list.push(i);
    buckets.set(label, list);
  });
  const palette = ["turquoise", "blue", "brown", "yellow", "green", "red", "black", "pink", "magenta", "purple"];
  const modules: WgcnaModule[] = [];
  const assignment = Array(nGene).fill("grey");
  let color = 0;
  for (const members of [...buckets.values()].sort((a, b) => b.length - a.length)) {
    if (members.length < 3) continue;
    const name = palette[color] ?? `module${color + 1}`;
    color++;
    const block = members.map((i) => values[i]);
    const eigengene = firstComponent(block, nSample);
    modules.push({ name, genes: members.map((i) => genes[i]), eigengene });
    for (const i of members) assignment[i] = name;
  }
  if (!modules.length) throw new Error("相关网络没有形成至少 3 个基因的模块。请提供更多共表达基因或样本。");
  const kme = genes.map((gene, i) => {
    const module = modules.find((item) => item.name === assignment[i]);
    return {
      gene,
      module: assignment[i],
      kme: module ? pearson(values[i], module.eigengene) : 0,
    };
  });
  return { power: bestPower, scaleFreeR2: Math.max(0, bestR2), modules, kme };
}

function connectivity(cor: number[][], power: number): number[] {
  return cor.map((row, i) => row.reduce((sum, value, j) => (i === j ? sum : sum + Math.abs(value) ** power), 0));
}

function scaleFreeR2(k: number[]): number {
  const positive = k.filter((value) => value > 0).sort((a, b) => a - b);
  if (positive.length < 6) return 0;
  const bins = 6;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let b = 0; b < bins; b++) {
    const lo = Math.floor((b * positive.length) / bins);
    const hi = Math.floor(((b + 1) * positive.length) / bins);
    const mid = positive[Math.min(positive.length - 1, Math.floor((lo + hi) / 2))];
    const p = (hi - lo) / positive.length;
    if (mid > 0 && p > 0) {
      xs.push(Math.log10(mid));
      ys.push(Math.log10(p));
    }
  }
  return xs.length >= 4 ? pearson(xs, ys) ** 2 : 0;
}

function topologicalOverlap(adj: number[][]): number[][] {
  const n = adj.length;
  const degree = adj.map((row) => row.reduce((a, b) => a + b, 0));
  const tom = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    tom[i][i] = 1;
    for (let j = i + 1; j < n; j++) {
      let shared = 0;
      for (let u = 0; u < n; u++) shared += adj[i][u] * adj[j][u];
      const denom = Math.min(degree[i], degree[j]) + 1 - adj[i][j];
      const value = denom > 0 ? (shared + adj[i][j]) / denom : 0;
      tom[i][j] = value;
      tom[j][i] = value;
    }
  }
  return tom;
}

function cutAverageLinkage(dist: number[][], cut: number): number[] {
  const n = dist.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const members = Array.from({ length: n }, (_, i) => [i]);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  type Pair = { i: number; j: number; d: number };
  const pairs: Pair[] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push({ i, j, d: dist[i][j] });
  pairs.sort((a, b) => a.d - b.d);
  const active = new Set(parent);
  for (const pair of pairs) {
    if (pair.d > cut) break;
    const a = find(pair.i);
    const b = find(pair.j);
    if (a === b || !active.has(a) || !active.has(b)) continue;
    const distAB = averageBetween(dist, members[a], members[b]);
    if (distAB > cut) continue;
    parent[b] = a;
    members[a] = members[a].concat(members[b]);
    active.delete(b);
  }
  return parent.map((unused, i) => find(i));
}

function averageBetween(dist: number[][], a: number[], b: number[]): number {
  let s = 0;
  for (const i of a) for (const j of b) s += dist[i][j];
  return s / (a.length * b.length);
}

function firstComponent(genesByRow: number[][], nSample: number): number[] {
  const centered = genesByRow.map((row) => {
    const m = mean(row);
    return row.map((value) => value - m);
  });
  const fit = pca(
    Array.from({ length: nSample }, (_, sample) => centered.map((row) => row[sample])),
    1,
  );
  const scores = fit.scores.map((row) => row[0]);
  const sd = Math.sqrt(variance(scores)) || 1;
  return scores.map((value) => value / sd);
}

export function libraryNormalize(counts: number[][]): number[][] {
  return counts.map((row) => {
    const total = row.reduce((a, b) => a + b, 0) || 1;
    return row.map((value) => Math.log1p((value / total) * 1e4));
  });
}

export function highlyVariable(geneValues: number[][], keep: number): number[] {
  const score = geneValues.map((row, i) => ({ i, v: variance(row) }));
  score.sort((a, b) => b.v - a.v);
  return score.slice(0, Math.min(keep, score.length)).map((row) => row.i);
}

export type Marker = { cluster: number; gene: string; log2Fc: number; pvalue: number };

export function clusterMarkers(
  logExprByCell: number[][],
  genes: string[],
  labels: number[],
  topN = 8,
): Marker[] {
  const clusters = [...new Set(labels)].sort((a, b) => a - b);
  const markers: Marker[] = [];
  for (const cluster of clusters) {
    const scored: Marker[] = [];
    for (let g = 0; g < genes.length; g++) {
      const inside: number[] = [];
      const outside: number[] = [];
      for (let c = 0; c < labels.length; c++) {
        const value = logExprByCell[c][g];
        if (labels[c] === cluster) inside.push(value);
        else outside.push(value);
      }
      if (inside.length < 3 || outside.length < 3) continue;
      const diff = mean(inside) - mean(outside);
      const p = Math.min(1, Math.exp(-Math.abs(diff) * Math.sqrt(Math.min(inside.length, outside.length))));
      scored.push({ cluster, gene: genes[g], log2Fc: diff / Math.LN2, pvalue: p });
    }
    scored.sort((a, b) => b.log2Fc - a.log2Fc);
    markers.push(...scored.slice(0, topN));
  }
  return markers;
}

export function diffusionPseudotime(points: number[][], neighbors = 8): { pseudotime: number[]; root: number } {
  const n = points.length;
  if (n < 10) throw new Error("拟时序至少需要 10 个细胞。");
  const k = Math.min(neighbors, n - 1);
  const adj = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    const dist = points.map((point, j) => ({ j, d: i === j ? Infinity : Math.sqrt(sqDist(points[i], point)) }));
    dist.sort((a, b) => a.d - b.d);
    for (let t = 0; t < k; t++) {
      const { j, d } = dist[t];
      const w = d > 0 ? d : 1e-6;
      adj[i][j] = w;
      adj[j][i] = w;
    }
  }
  let root = 0;
  for (let i = 1; i < n; i++) if (points[i][0] < points[root][0]) root = i;
  const dist = dijkstra(adj, root);
  const finite = dist.filter((value) => Number.isFinite(value));
  const max = Math.max(...finite, 1e-9);
  return { pseudotime: dist.map((value) => (Number.isFinite(value) ? value / max : 1)), root };
}

function dijkstra(adj: number[][], source: number): number[] {
  const n = adj.length;
  const dist = Array(n).fill(Infinity);
  const used = Array(n).fill(false);
  dist[source] = 0;
  for (let iter = 0; iter < n; iter++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!used[i] && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || !Number.isFinite(dist[u])) break;
    used[u] = true;
    for (let v = 0; v < n; v++) {
      if (adj[u][v] > 0) dist[v] = Math.min(dist[v], dist[u] + adj[u][v]);
    }
  }
  return dist;
}

export function deconvolve(signature: number[][], bulk: number[]): { fractions: number[]; rmse: number } {
  const raw = nnls(signature, bulk);
  const sum = raw.reduce((a, b) => a + b, 0);
  const fractions = sum > 0 ? raw.map((value) => value / sum) : raw.map(() => 1 / Math.max(1, raw.length));
  let sse = 0;
  for (let i = 0; i < bulk.length; i++) {
    let pred = 0;
    for (let j = 0; j < fractions.length; j++) pred += signature[i][j] * raw[j];
    sse += (pred - bulk[i]) ** 2;
  }
  return { fractions, rmse: Math.sqrt(sse / Math.max(1, bulk.length)) };
}
