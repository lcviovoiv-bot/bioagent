/** Shared statistics for server-side runners. Deterministic given the same seed. */

export function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
}

export function variance(xs: number[]): number {
  const m = mean(xs);
  return xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1);
}

export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const ans =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? ans : 2 - ans;
}

export function normalSurvival(z: number): number {
  return 0.5 * erfc(z / Math.SQRT2);
}

export function twoSidedNormalP(z: number): number {
  return Math.min(1, Math.max(0, 2 * normalSurvival(Math.abs(z))));
}

export function logGamma(z: number): number {
  const p = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < p.length; i++) x += p[i] / (z + i + 1);
  const t = z + p.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

function gammaLowerRegularized(s: number, x: number): number {
  if (x <= 0) return 0;
  if (x < s + 1) {
    let sum = 1 / s;
    let term = sum;
    for (let n = 1; n < 400; n++) {
      term *= x / (s + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-14) break;
    }
    return Math.min(1, Math.exp(-x + s * Math.log(x) - logGamma(s)) * sum);
  }
  let b = x + 1 - s;
  let c = 1 / 1e-30;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 400; i++) {
    const an = -i * (i - s);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = b + an / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  const q = Math.exp(-x + s * Math.log(x) - logGamma(s)) * h;
  return Math.min(1, Math.max(0, 1 - q));
}

/** Upper tail of chi-square with `df` degrees of freedom. */
export function chi2Survival(x: number, df: number): number {
  if (x <= 0) return 1;
  return Math.min(1, Math.max(0, 1 - gammaLowerRegularized(df / 2, x / 2)));
}

export function logChoose(n: number, k: number): number {
  if (k < 0 || k > n) return Number.NEGATIVE_INFINITY;
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

/** Hypergeometric survival P(X >= k) for drawing n items from N with K marked. */
export function hypergeomSurvival(k: number, N: number, K: number, n: number): number {
  if (k <= 0) return 1;
  const lower = Math.max(k, 0);
  const upper = Math.min(n, K);
  if (lower > upper) return 0;
  const logDenom = logChoose(N, n);
  let maxLog = Number.NEGATIVE_INFINITY;
  const terms: number[] = [];
  for (let i = lower; i <= upper; i++) {
    const logP = logChoose(K, i) + logChoose(N - K, n - i) - logDenom;
    terms.push(logP);
    if (logP > maxLog) maxLog = logP;
  }
  let sum = 0;
  for (const t of terms) sum += Math.exp(t - maxLog);
  return Math.min(1, Math.exp(maxLog) * sum);
}

export function benjaminiHochberg(p: number[]): number[] {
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

export function welchTTest(a: number[], b: number[]): { t: number; p: number; diff: number } {
  const n1 = a.length;
  const n2 = b.length;
  const m1 = mean(a);
  const m2 = mean(b);
  const v1 = variance(a);
  const v2 = variance(b);
  const se = Math.sqrt(v1 / n1 + v2 / n2) || 1e-12;
  const t = (m1 - m2) / se;
  return { t, p: twoSidedNormalP(t), diff: m1 - m2 };
}

function ranks(xs: number[]): number[] {
  const order = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = Array(xs.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1].v === order[i].v) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k].i] = avg;
    i = j + 1;
  }
  return out;
}

export function mannWhitney(a: number[], b: number[]): { u: number; p: number } {
  const all = [...a.map((v) => ({ v, g: 0 })), ...b.map((v) => ({ v, g: 1 }))];
  const r = ranks(all.map((x) => x.v));
  let r1 = 0;
  for (let i = 0; i < all.length; i++) if (all[i].g === 0) r1 += r[i];
  const n1 = a.length;
  const n2 = b.length;
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const u = Math.min(u1, n1 * n2 - u1);
  const mu = (n1 * n2) / 2;
  const sigma = Math.sqrt((n1 * n2 * (n1 + n2 + 1)) / 12) || 1e-12;
  const z = (Math.abs(u1 - mu) - 0.5) / sigma;
  return { u, p: twoSidedNormalP(z) };
}

export function kruskalWallis(groups: number[][]): { h: number; p: number } {
  const flat: { v: number; g: number }[] = [];
  groups.forEach((g, gi) => g.forEach((v) => flat.push({ v, g: gi })));
  const r = ranks(flat.map((x) => x.v));
  const N = flat.length;
  const k = groups.length;
  const sumR = Array(k).fill(0);
  const n = groups.map((g) => g.length);
  flat.forEach((item, i) => {
    sumR[item.g] += r[i];
  });
  let h = 0;
  for (let i = 0; i < k; i++) h += (sumR[i] ** 2) / n[i];
  h = (12 / (N * (N + 1))) * h - 3 * (N + 1);
  return { h, p: chi2Survival(Math.max(0, h), Math.max(1, k - 1)) };
}

export function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  const ma = mean(a.slice(0, n));
  const mb = mean(b.slice(0, n));
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const den = Math.sqrt(da * db);
  return den === 0 ? 0 : num / den;
}

export function spearman(a: number[], b: number[]): number {
  return pearson(ranks(a), ranks(b));
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function matVec(m: number[][], v: number[]): number[] {
  return m.map((row) => row.reduce((s, x, j) => s + x * v[j], 0));
}

function dot(a: number[], b: number[]): number {
  return a.reduce((s, x, i) => s + x * b[i], 0);
}

/** Top principal components of a samples × features matrix. Columns are centered. */
export function pca(matrix: number[][], components: number): { scores: number[][]; variance: number[]; loadings: number[][] } {
  const n = matrix.length;
  const p = matrix[0]?.length ?? 0;
  if (n < 2 || p < 1) return { scores: [], variance: [], loadings: [] };
  const colMean = Array.from({ length: p }, (_, j) => mean(matrix.map((row) => row[j])));
  const X = matrix.map((row) => row.map((v, j) => v - colMean[j]));
  const cov: number[][] = Array.from({ length: p }, () => Array(p).fill(0));
  for (let i = 0; i < p; i++) {
    for (let j = i; j < p; j++) {
      let s = 0;
      for (let r = 0; r < n; r++) s += X[r][i] * X[r][j];
      cov[i][j] = cov[j][i] = s / (n - 1);
    }
  }
  const k = Math.min(components, p);
  const loadings: number[][] = [];
  const variance: number[] = [];
  const work = cov.map((row) => row.slice());
  for (let c = 0; c < k; c++) {
    let v: number[] = Array.from({ length: p }, (_, i) => (i === c % p ? 1 : 0.01));
    let norm = Math.hypot(...v) || 1;
    v = v.map((x) => x / norm);
    let value = 0;
    for (let iter = 0; iter < 80; iter++) {
      const next = matVec(work, v);
      norm = Math.hypot(...next) || 1;
      v = next.map((x) => x / norm);
      value = dot(v, matVec(work, v));
    }
    loadings.push(v);
    variance.push(Math.max(0, value));
    for (let i = 0; i < p; i++) {
      for (let j = 0; j < p; j++) work[i][j] -= value * v[i] * v[j];
    }
  }
  const scores = X.map((row) => loadings.map((vec) => dot(row, vec)));
  const total = variance.reduce((a, b) => a + b, 0) || 1;
  return { scores, variance: variance.map((v) => v / total), loadings };
}

export function kmeans(points: number[][], k: number, seed = 1): { labels: number[]; centers: number[][] } {
  const n = points.length;
  const dim = points[0]?.length ?? 0;
  const kk = Math.max(1, Math.min(k, n));
  const rng = mulberry32(seed);
  let centers = Array.from({ length: kk }, () => points[Math.floor(rng() * n)].slice());
  let labels = Array(n).fill(0);
  for (let iter = 0; iter < 40; iter++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < kk; c++) {
        let d = 0;
        for (let j = 0; j < dim; j++) d += (points[i][j] - centers[c][j]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (labels[i] !== best) moved = true;
      labels[i] = best;
    }
    const next = Array.from({ length: kk }, () => Array(dim).fill(0));
    const counts = Array(kk).fill(0);
    for (let i = 0; i < n; i++) {
      counts[labels[i]]++;
      for (let j = 0; j < dim; j++) next[labels[i]][j] += points[i][j];
    }
    for (let c = 0; c < kk; c++) {
      if (counts[c] === 0) {
        next[c] = points[Math.floor(rng() * n)].slice();
      } else {
        for (let j = 0; j < dim; j++) next[c][j] /= counts[c];
      }
    }
    centers = next;
    if (!moved) break;
  }
  return { labels, centers };
}

/** Average-linkage order of items. `dist` is a symmetric matrix. */
export function averageLinkageOrder(dist: number[][]): number[] {
  const n = dist.length;
  if (n <= 2) return Array.from({ length: n }, (_, i) => i);
  type Node = { members: number[]; left?: Node; right?: Node };
  let nodes: Node[] = Array.from({ length: n }, (_, i) => ({ members: [i] }));
  const d = (a: Node, b: Node) => {
    let s = 0;
    for (const i of a.members) for (const j of b.members) s += dist[i][j];
    return s / (a.members.length * b.members.length);
  };
  while (nodes.length > 1) {
    let bi = 0;
    let bj = 1;
    let best = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const v = d(nodes[i], nodes[j]);
        if (v < best) {
          best = v;
          bi = i;
          bj = j;
        }
      }
    }
    const merged: Node = {
      members: [...nodes[bi].members, ...nodes[bj].members],
      left: nodes[bi],
      right: nodes[bj],
    };
    nodes = nodes.filter((_, idx) => idx !== bi && idx !== bj);
    nodes.push(merged);
  }
  const order: number[] = [];
  const walk = (node: Node) => {
    if (!node.left || !node.right) {
      order.push(...node.members);
      return;
    }
    walk(node.left);
    walk(node.right);
  };
  walk(nodes[0]);
  return order;
}

export type KmPoint = { time: number; survival: number; atRisk: number };

export function kaplanMeier(times: number[], events: number[]): KmPoint[] {
  const rows = times
    .map((time, i) => ({ time, event: events[i] ? 1 : 0 }))
    .sort((a, b) => a.time - b.time);
  const out: KmPoint[] = [{ time: 0, survival: 1, atRisk: rows.length }];
  let s = 1;
  let i = 0;
  let atRisk = rows.length;
  while (i < rows.length) {
    const t = rows[i].time;
    let deaths = 0;
    let j = i;
    while (j < rows.length && rows[j].time === t) {
      deaths += rows[j].event;
      j++;
    }
    if (atRisk > 0 && deaths > 0) s *= 1 - deaths / atRisk;
    atRisk -= j - i;
    out.push({ time: t, survival: Math.max(0, s), atRisk });
    i = j;
  }
  return out;
}

export function logRank(times: number[], events: number[], groups: string[], g1: string, g2: string): { chi2: number; p: number } {
  const rows = times
    .map((time, i) => ({ time, event: events[i] ? 1 : 0, group: groups[i] }))
    .filter((r) => r.group === g1 || r.group === g2)
    .sort((a, b) => a.time - b.time);
  const uniq = [...new Set(rows.filter((r) => r.event).map((r) => r.time))];
  let o1 = 0;
  let e1 = 0;
  let v = 0;
  for (const t of uniq) {
    const risk = rows.filter((r) => r.time >= t);
    const deaths = rows.filter((r) => r.time === t && r.event);
    const n = risk.length;
    const d = deaths.length;
    const n1 = risk.filter((r) => r.group === g1).length;
    const d1 = deaths.filter((r) => r.group === g1).length;
    if (n <= 1) continue;
    const expected = (n1 * d) / n;
    o1 += d1;
    e1 += expected;
    v += (n1 * (n - n1) * d * (n - d)) / (n * n * (n - 1));
  }
  const chi2 = v > 0 ? (o1 - e1) ** 2 / v : 0;
  return { chi2, p: chi2Survival(chi2, 1) };
}

export function fitMichaelisMenten(substrate: number[], velocity: number[]): { vmax: number; km: number; r2: number } {
  const pts = substrate
    .map((s, i) => ({ s, v: velocity[i] }))
    .filter((p) => p.s > 0 && Number.isFinite(p.v) && p.v > 0);
  if (pts.length < 4) throw new Error("米氏方程至少需要 4 个底物浓度大于 0 的测定点");
  let vmax = Math.max(...pts.map((p) => p.v)) * 1.2;
  const ordered = pts.slice().sort((a, b) => a.v - b.v);
  const half = ordered[Math.floor(ordered.length / 2)];
  let km = Math.max(1e-6, half.s);
  const predict = (s: number) => (vmax * s) / (km + s);
  for (let iter = 0; iter < 40; iter++) {
    let j11 = 0;
    let j12 = 0;
    let j22 = 0;
    let r1 = 0;
    let r2 = 0;
    for (const p of pts) {
      const den = km + p.s;
      const dv = p.s / den;
      const dk = (-vmax * p.s) / den ** 2;
      const resid = p.v - predict(p.s);
      j11 += dv * dv;
      j12 += dv * dk;
      j22 += dk * dk;
      r1 += dv * resid;
      r2 += dk * resid;
    }
    const det = j11 * j22 - j12 * j12;
    if (Math.abs(det) < 1e-18) break;
    const stepV = (r1 * j22 - r2 * j12) / det;
    const stepK = (j11 * r2 - j12 * r1) / det;
    vmax = Math.max(1e-8, vmax + stepV);
    km = Math.max(1e-8, km + stepK);
  }
  const ys = pts.map((p) => p.v);
  const ybar = mean(ys);
  let ssTot = 0;
  let ssRes = 0;
  for (const p of pts) {
    ssTot += (p.v - ybar) ** 2;
    ssRes += (p.v - predict(p.s)) ** 2;
  }
  return { vmax, km, r2: ssTot === 0 ? 1 : 1 - ssRes / ssTot };
}

export type GseaResult = {
  es: number;
  nes: number;
  pvalue: number;
  leading: string[];
};

export function gseaPreranked(
  ranked: { gene: string; score: number }[],
  geneSet: Set<string>,
  permutations = 99,
  seed = 1,
): GseaResult | null {
  const genes = ranked.filter((g) => Number.isFinite(g.score)).slice().sort((a, b) => b.score - a.score);
  const hitIdx = genes.map((g, i) => (geneSet.has(g.gene) ? i : -1)).filter((i) => i >= 0);
  if (hitIdx.length < 5) return null;
  const esOf = (order: { gene: string; score: number }[]) => {
    const N = order.length;
    const hits = order.filter((g) => geneSet.has(g.gene));
    const Nh = hits.length;
    const Nr = hits.reduce((s, g) => s + Math.abs(g.score), 0) || 1;
    let running = 0;
    let maxEs = 0;
    let minEs = 0;
    let maxAt = 0;
    order.forEach((g, i) => {
      if (geneSet.has(g.gene)) running += Math.abs(g.score) / Nr;
      else running -= 1 / Math.max(1, N - Nh);
      if (running > maxEs) {
        maxEs = running;
        maxAt = i;
      }
      if (running < minEs) minEs = running;
    });
    const es = Math.abs(maxEs) >= Math.abs(minEs) ? maxEs : minEs;
    return { es, maxAt, positive: es >= 0 };
  };
  const observed = esOf(genes);
  const rng = mulberry32(seed);
  const nulls: number[] = [];
  const scores = genes.map((g) => g.score);
  for (let p = 0; p < permutations; p++) {
    const shuffled = scores.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const perm = genes.map((g, i) => ({ gene: g.gene, score: shuffled[i] }));
    nulls.push(esOf(perm).es);
  }
  const extreme = nulls.filter((v) => (observed.es >= 0 ? v >= observed.es : v <= observed.es)).length;
  const pvalue = (extreme + 1) / (permutations + 1);
  const sameSide = nulls.filter((v) => (observed.es >= 0 ? v >= 0 : v < 0));
  const meanNull = mean(sameSide.map((v) => Math.abs(v))) || 1;
  const leading = genes
    .slice(0, observed.positive ? observed.maxAt + 1 : genes.length)
    .filter((g) => geneSet.has(g.gene))
    .map((g) => g.gene);
  return { es: observed.es, nes: observed.es / meanNull, pvalue, leading };
}

/** Dijkstra distances on an undirected kNN graph. `points` are rows. */
export function knnPseudotime(points: number[][], k = 8): { root: number; pseudotime: number[] } {
  const n = points.length;
  const kk = Math.max(1, Math.min(k, n - 1));
  const neighbors: { j: number; d: number }[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    const dist = points.map((p, j) => {
      if (i === j) return { j, d: Infinity };
      let d = 0;
      for (let t = 0; t < p.length; t++) d += (points[i][t] - p[t]) ** 2;
      return { j, d: Math.sqrt(d) };
    });
    dist.sort((a, b) => a.d - b.d);
    neighbors[i] = dist.slice(0, kk);
  }
  let root = 0;
  for (let i = 1; i < n; i++) if (points[i][0] < points[root][0]) root = i;
  const dist = Array(n).fill(Infinity);
  dist[root] = 0;
  const used = Array(n).fill(false);
  for (let step = 0; step < n; step++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!used[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u < 0) break;
    used[u] = true;
    for (const edge of neighbors[u]) {
      const alt = dist[u] + edge.d;
      if (alt < dist[edge.j]) dist[edge.j] = alt;
    }
    for (let i = 0; i < n; i++) {
      if (neighbors[i].some((e) => e.j === u)) {
        const w = neighbors[i].find((e) => e.j === u)!.d;
        const alt = dist[u] + w;
        if (alt < dist[i]) dist[i] = alt;
      }
    }
  }
  const finite = dist.filter((d) => Number.isFinite(d));
  const max = Math.max(...finite, 1);
  return { root, pseudotime: dist.map((d) => (Number.isFinite(d) ? d / max : 1)) };
}
