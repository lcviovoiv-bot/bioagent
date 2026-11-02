/** Numerical helpers shared by the Phase 1 runners. No R/Python runtime. */

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

export function logGamma(z: number): number {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  let x = LANCZOS[0];
  const zz = z - 1;
  for (let i = 1; i < LANCZOS.length; i++) x += LANCZOS[i] / (zz + i);
  const t = zz + LANCZOS.length - 1.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

export function logChoose(n: number, k: number): number {
  if (k < 0 || n < 0 || k > n) return Number.NEGATIVE_INFINITY;
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

function betacf(a: number, b: number, x: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-12) break;
  }
  return h;
}

/** Regularized incomplete beta I_x(a, b). */
export function regularizedBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

export function mean(xs: number[]): number {
  if (!xs.length) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function variance(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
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
  return pearson(rank(a), rank(b));
}

export function rank(xs: number[]): number[] {
  const order = xs.map((v, i) => ({ v, i })).sort((p, q) => p.v - q.v);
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

/** An input for which the requested statistical test cannot be estimated. */
export class StatisticalInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StatisticalInputError";
  }
}

function requireObservations(sample: number[]): void {
  if (sample.length < 2) throw new StatisticalInputError("每组至少需要 2 个有效观测。");
  if (!sample.every(Number.isFinite)) throw new StatisticalInputError("统计观测必须全部是有限数值。");
}

function requireFiniteStatistics(values: number[]): void {
  if (!values.every(Number.isFinite)) {
    throw new StatisticalInputError("输入数值超出可计算范围，无法可靠估计检验统计量。");
  }
}

/** Two-sided Welch t-test; zero total variance is explicitly not estimable. */
export function welchP(a: number[], b: number[]): { t: number; df: number; p: number; diff: number } {
  requireObservations(a);
  requireObservations(b);
  const n1 = a.length;
  const n2 = b.length;
  const m1 = mean(a);
  const m2 = mean(b);
  const v1 = variance(a);
  const v2 = variance(b);
  const se2 = v1 / n1 + v2 / n2;
  if (se2 === 0) throw new StatisticalInputError("两组均无组内变异（零方差），无法估计 Welch 检验；请检查观测数据。");
  const se = Math.sqrt(se2);
  const t = (m1 - m2) / se;
  const df = se2 ** 2 / ((v1 / n1) ** 2 / Math.max(1, n1 - 1) + (v2 / n2) ** 2 / Math.max(1, n2 - 1));
  const p = studentTwoSided(t, Math.max(1, df));
  requireFiniteStatistics([t, df, p, m1 - m2]);
  return { t, df, p, diff: m1 - m2 };
}

export function studentTwoSided(t: number, df: number): number {
  const x = df / (df + t * t);
  const p = regularizedBeta(x, df / 2, 0.5);
  return Math.min(1, Math.max(0, p));
}

export function bhAdjust(p: number[]): number[] {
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

/** Survival function of a Hypergeometric(N, K, n) draw: P(X >= k). */
export function hypergeometricSf(k: number, N: number, K: number, n: number): number {
  if (n <= 0 || N <= 0 || K < 0 || k > Math.min(K, n)) return k > Math.min(K, n) ? 0 : 1;
  const lower = Math.max(0, n - (N - K));
  const start = Math.max(k, lower);
  const end = Math.min(K, n);
  if (start > end) return 0;
  const logDen = logChoose(N, n);
  let maxLog = Number.NEGATIVE_INFINITY;
  const logs: number[] = [];
  for (let i = start; i <= end; i++) {
    const term = logChoose(K, i) + logChoose(N - K, n - i) - logDen;
    logs.push(term);
    if (term > maxLog) maxLog = term;
  }
  if (!Number.isFinite(maxLog)) return 0;
  const sum = logs.reduce((acc, term) => acc + Math.exp(term - maxLog), 0);
  return Math.min(1, Math.max(0, Math.exp(maxLog) * sum));
}

export function oneWayAnova(groups: number[][]): { f: number; df1: number; df2: number; p: number } {
  if (groups.length < 2) throw new StatisticalInputError("方差分析至少需要 2 组。");
  groups.forEach(requireObservations);
  const k = groups.length;
  const all = groups.flat();
  const n = all.length;
  const grand = mean(all);
  let ssb = 0;
  let ssw = 0;
  for (const g of groups) {
    const m = mean(g);
    ssb += g.length * (m - grand) ** 2;
    ssw += g.reduce((acc, v) => acc + (v - m) ** 2, 0);
  }
  const df1 = k - 1;
  const df2 = n - k;
  if (ssw === 0) throw new StatisticalInputError("所有组均无组内变异（零方差），无法估计方差分析；请检查观测数据。");
  const msb = ssb / df1;
  const msw = ssw / df2;
  const f = msb / msw;
  const p = fSurvival(f, df1, df2);
  requireFiniteStatistics([f, p]);
  return { f, df1, df2, p };
}

export function fSurvival(f: number, d1: number, d2: number): number {
  if (f <= 0) return 1;
  const x = d2 / (d2 + d1 * f);
  return regularizedBeta(x, d2 / 2, d1 / 2);
}

export function chi1Survival(x: number): number {
  if (x <= 0) return 1;
  return erfc(Math.sqrt(x / 2));
}

function erfc(x: number): number {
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

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function nelderMead(
  fn: (x: number[]) => number,
  start: number[],
  opts?: { step?: number; maxIter?: number },
): { x: number[]; f: number } {
  const n = start.length;
  const step = opts?.step ?? 0.25;
  const maxIter = opts?.maxIter ?? 250;
  const simplex = [start.slice()];
  for (let i = 0; i < n; i++) {
    const p = start.slice();
    p[i] = start[i] + (Math.abs(start[i]) > 1e-8 ? step * Math.abs(start[i]) : step);
    simplex.push(p);
  }
  const scored = simplex.map((p) => ({ p, f: fn(p) }));
  const alpha = 1;
  const gamma = 2;
  const rho = 0.5;
  const sigma = 0.5;
  for (let iter = 0; iter < maxIter; iter++) {
    scored.sort((a, b) => a.f - b.f);
    const best = scored[0];
    const worst = scored[n];
    const second = scored[n - 1];
    const centroid = Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) centroid[j] += scored[i].p[j];
    for (let j = 0; j < n; j++) centroid[j] /= n;
    const reflect = centroid.map((c, j) => c + alpha * (c - worst.p[j]));
    const fr = fn(reflect);
    if (fr < best.f) {
      const expand = centroid.map((c, j) => c + gamma * (reflect[j] - c));
      const fe = fn(expand);
      scored[n] = fe < fr ? { p: expand, f: fe } : { p: reflect, f: fr };
    } else if (fr < second.f) {
      scored[n] = { p: reflect, f: fr };
    } else {
      const inward = fr < worst.f;
      const contract = centroid.map((c, j) => c + rho * ((inward ? reflect[j] : worst.p[j]) - c));
      const fc = fn(contract);
      if (fc < (inward ? fr : worst.f)) scored[n] = { p: contract, f: fc };
      else {
        for (let i = 1; i <= n; i++) {
          const p = best.p.map((b, j) => b + sigma * (scored[i].p[j] - b));
          scored[i] = { p, f: fn(p) };
        }
      }
    }
  }
  scored.sort((a, b) => a.f - b.f);
  return { x: scored[0].p, f: scored[0].f };
}

export function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-12) throw new Error("linear system is singular");
    if (pivot !== col) [m[pivot], m[col]] = [m[col], m[pivot]];
    const div = m[col][col];
    for (let c = col; c <= n; c++) m[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = m[r][col];
      for (let c = col; c <= n; c++) m[r][c] -= factor * m[col][c];
    }
  }
  return m.map((row) => row[n]);
}

/** Non-negative least squares for a small column count (active-set). */
export function nnls(a: number[][], b: number[]): number[] {
  const cols = a[0]?.length ?? 0;
  const rows = a.length;
  if (!cols || !rows) return [];
  const active = a[0].map(() => true);
  let x = Array(cols).fill(0);
  for (let round = 0; round < cols + 1; round++) {
    const idx = active.map((on, i) => (on ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) break;
    const sub = a.map((row) => idx.map((j) => row[j]));
    const gram = idx.map((_, i) => idx.map((_, j) => {
      let s = 0;
      for (let r = 0; r < rows; r++) s += sub[r][i] * sub[r][j];
      return s + (i === j ? 1e-8 : 0);
    }));
    const rhs = idx.map((_, i) => {
      let s = 0;
      for (let r = 0; r < rows; r++) s += sub[r][i] * b[r];
      return s;
    });
    let solved: number[];
    try {
      solved = solveLinear(gram, rhs);
    } catch {
      break;
    }
    x = Array(cols).fill(0);
    let neg = false;
    idx.forEach((j, i) => {
      if (solved[i] < -1e-8) neg = true;
      x[j] = Math.max(0, solved[i]);
      if (solved[i] < -1e-8) active[j] = false;
    });
    if (!neg) break;
  }
  return x;
}
