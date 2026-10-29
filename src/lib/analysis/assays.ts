import { bhAdjust, chi1Survival, mean, nelderMead, oneWayAnova, StatisticalInputError, welchP } from "@/lib/analysis/stats";

export type DegLike = { id: string; baseMean: number; log2Fc: number; pvalue: number; padj: number };

/** Welch + BH on a log-scale matrix (genes × samples) with a group label per sample. */
export function differentialTable(
  ids: string[],
  values: number[][],
  groups: string[],
  treat: string,
  ctrl: string,
): DegLike[] {
  const treatIdx = groups.map((g, i) => (g === treat ? i : -1)).filter((i) => i >= 0);
  const ctrlIdx = groups.map((g, i) => (g === ctrl ? i : -1)).filter((i) => i >= 0);
  if (treatIdx.length < 2 || ctrlIdx.length < 2) throw new Error(`分组 ${treat} 与 ${ctrl} 都至少需要 2 个样本。`);
  const rows = ids.map((id, i) => {
    const treatVals = treatIdx.map((j) => values[i][j]);
    const ctrlVals = ctrlIdx.map((j) => values[i][j]);
    const test = welchP(treatVals, ctrlVals);
    return {
      id,
      baseMean: (mean(treatVals) + mean(ctrlVals)) / 2,
      log2Fc: Math.log2((mean(treatVals) + 0.1) / (mean(ctrlVals) + 0.1)),
      pvalue: test.p,
      padj: test.p,
    };
  });
  const padj = bhAdjust(rows.map((row) => row.pvalue));
  return rows.map((row, i) => ({ ...row, padj: padj[i] })).sort((a, b) => a.padj - b.padj);
}

export type KmPoint = { time: number; survival: number; atRisk: number; events: number };

export function kaplanMeier(time: number[], event: number[]): KmPoint[] {
  const order = time.map((t, i) => ({ t, e: event[i] })).sort((a, b) => a.t - b.t);
  const points: KmPoint[] = [{ time: 0, survival: 1, atRisk: order.length, events: 0 }];
  let surv = 1;
  let i = 0;
  while (i < order.length) {
    const t = order[i].t;
    let deaths = 0;
    let j = i;
    while (j < order.length && order[j].t === t) {
      if (order[j].e) deaths++;
      j++;
    }
    const atRisk = order.length - i;
    if (deaths > 0 && atRisk > 0) surv *= 1 - deaths / atRisk;
    points.push({ time: t, survival: surv, atRisk, events: deaths });
    i = j;
  }
  return points;
}

export function logRank(time: number[], event: number[], group: string[]): { chi2: number; p: number; groups: string[] } {
  const groups = [...new Set(group)];
  if (groups.length !== 2) throw new Error("log-rank 目前比较两个分组。");
  const times = [...new Set(time.filter((_, i) => event[i] === 1))].sort((a, b) => a - b);
  let o = 0;
  let e = 0;
  let v = 0;
  const g0 = groups[0];
  for (const t of times) {
    let n = 0;
    let n1 = 0;
    let d = 0;
    let d1 = 0;
    for (let i = 0; i < time.length; i++) {
      if (time[i] < t) continue;
      n++;
      if (group[i] === g0) n1++;
      if (time[i] === t && event[i] === 1) {
        d++;
        if (group[i] === g0) d1++;
      }
    }
    if (n <= 1 || d === 0) continue;
    const expected = (n1 * d) / n;
    o += d1;
    e += expected;
    v += (n1 * (n - n1) * d * (n - d)) / (n * n * (n - 1));
  }
  const chi2 = v > 0 ? (o - e) ** 2 / v : 0;
  return { chi2, p: chi1Survival(chi2), groups };
}

export function fitMichaelisMenten(substrate: number[], velocity: number[]): { vmax: number; km: number; r2: number } {
  if (substrate.length < 6) throw new Error("米氏拟合至少需要 6 个底物浓度点（含重复）。");
  const vmax0 = Math.max(...velocity);
  const half = vmax0 / 2;
  let km0 = substrate[0];
  let best = Infinity;
  for (let i = 0; i < substrate.length; i++) {
    const gap = Math.abs(velocity[i] - half);
    if (gap < best) {
      best = gap;
      km0 = Math.max(substrate[i], 1e-6);
    }
  }
  const fit = nelderMead(
    (x) => {
      const vmax = Math.exp(x[0]);
      const km = Math.exp(x[1]);
      let sse = 0;
      for (let i = 0; i < substrate.length; i++) {
        const pred = (vmax * substrate[i]) / (km + substrate[i]);
        sse += (pred - velocity[i]) ** 2;
      }
      return sse;
    },
    [Math.log(Math.max(vmax0, 1e-6)), Math.log(km0)],
    { maxIter: 300 },
  );
  const vmax = Math.exp(fit.x[0]);
  const km = Math.exp(fit.x[1]);
  const yMean = mean(velocity);
  const sst = velocity.reduce((s, v) => s + (v - yMean) ** 2, 0) || 1;
  return { vmax, km, r2: 1 - fit.f / sst };
}

export type FourPl = { a: number; b: number; c: number; d: number; r2: number };

export function fitFourPl(concentration: number[], response: number[]): FourPl {
  if (concentration.length < 6) throw new Error("四参数标准曲线至少需要 6 个标准点。");
  const a0 = Math.min(...response);
  const d0 = Math.max(...response);
  const c0 = Math.max(1e-6, concentration[Math.floor(concentration.length / 2)]);
  const fit = nelderMead(
    (x) => {
      const a = x[0];
      const b = Math.exp(x[1]);
      const c = Math.exp(x[2]);
      const d = x[3];
      let sse = 0;
      for (let i = 0; i < concentration.length; i++) {
        const pred = fourPl(concentration[i], a, b, c, d);
        sse += (pred - response[i]) ** 2;
      }
      return sse;
    },
    [a0, Math.log(1), Math.log(c0), d0],
    { maxIter: 400, step: 0.15 },
  );
  const a = fit.x[0];
  const b = Math.exp(fit.x[1]);
  const c = Math.exp(fit.x[2]);
  const d = fit.x[3];
  const yMean = mean(response);
  const sst = response.reduce((s, v) => s + (v - yMean) ** 2, 0) || 1;
  return { a, b, c, d, r2: 1 - fit.f / sst };
}

export function fourPl(x: number, a: number, b: number, c: number, d: number): number {
  return d + (a - d) / (1 + (x / c) ** b);
}

export function invertFourPl(y: number, fit: FourPl): number | null {
  const { a, b, c, d } = fit;
  const span = a - d;
  const denom = y - d;
  if (span === 0 || denom === 0 || b === 0) return null;
  const ratio = span / denom - 1;
  if (ratio <= 0) return null;
  return c * ratio ** (1 / b);
}

export function fitCosinor(time: number[], value: number[], period = 24): {
  mesor: number;
  amplitude: number;
  phase: number;
  r2: number;
} {
  if (time.length < 8) throw new Error("余弦节律拟合至少需要 8 个时间点。");
  const omega = (2 * Math.PI) / period;
  const cos = time.map((t) => Math.cos(omega * t));
  const sin = time.map((t) => Math.sin(omega * t));
  const n = time.length;
  const xtx = [
    [n, sum(cos), sum(sin)],
    [sum(cos), dot(cos, cos), dot(cos, sin)],
    [sum(sin), dot(sin, cos), dot(sin, sin)],
  ];
  const xty = [sum(value), dot(cos, value), dot(sin, value)];
  const beta = solve3(xtx, xty);
  const mesor = beta[0];
  const amplitude = Math.sqrt(beta[1] ** 2 + beta[2] ** 2);
  const phase = Math.atan2(-beta[2], beta[1]);
  const pred = time.map((t) => mesor + beta[1] * Math.cos(omega * t) + beta[2] * Math.sin(omega * t));
  const yMean = mean(value);
  const sst = value.reduce((s, v) => s + (v - yMean) ** 2, 0) || 1;
  const sse = value.reduce((s, v, i) => s + (v - pred[i]) ** 2, 0);
  return { mesor, amplitude, phase, r2: 1 - sse / sst };
}

function sum(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0);
}
function dot(a: number[], b: number[]): number {
  return a.reduce((s, v, i) => s + v * b[i], 0);
}
function solve3(a: number[][], b: number[]): number[] {
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 3; col++) {
    const div = m[col][col] || 1e-12;
    for (let c = col; c <= 3; c++) m[col][c] /= div;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = m[r][col];
      for (let c = col; c <= 3; c++) m[r][c] -= f * m[col][c];
    }
  }
  return [m[0][3], m[1][3], m[2][3]];
}

export function groupComparison(groups: Record<string, number[]>): {
  anova: { f: number; df1: number; df2: number; p: number };
  pairs: { a: string; b: string; diff: number; p: number; padj: number }[];
} {
  const names = Object.keys(groups);
  if (names.length < 2) throw new StatisticalInputError("分组比较至少需要 2 组。");
  for (const name of names) if (groups[name].length < 2) throw new StatisticalInputError(`分组 ${name} 至少需要 2 个观测。`);
  const anova = oneWayAnova(names.map((name) => groups[name]));
  const raw: { a: string; b: string; diff: number; p: number }[] = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const test = comparePair(groups, names[i], names[j]);
      raw.push({ a: names[i], b: names[j], diff: test.diff, p: test.p });
    }
  }
  const padj = bhAdjust(raw.map((row) => row.p));
  return { anova, pairs: raw.map((row, i) => ({ ...row, padj: padj[i] })) };
}

function comparePair(groups: Record<string, number[]>, a: string, b: string) {
  try {
    return welchP(groups[a], groups[b]);
  } catch (error) {
    if (error instanceof StatisticalInputError) {
      throw new StatisticalInputError(`分组 ${a} 与 ${b}：${error.message}`);
    }
    throw error;
  }
}

export type GlycoSite = { protein: string; position: number; motif: string };

export function findNGlycosylation(records: { id: string; seq: string }[]): GlycoSite[] {
  const sites: GlycoSite[] = [];
  for (const rec of records) {
    const seq = rec.seq.toUpperCase().replace(/[^A-Z]/g, "");
    if (seq.length < 20) throw new Error(`蛋白 ${rec.id} 短于 20 aa，不像一条可用于糖基化扫描的序列。`);
    for (let i = 0; i < seq.length - 2; i++) {
      if (seq[i] !== "N") continue;
      if (seq[i + 1] === "P") continue;
      if (seq[i + 2] === "S" || seq[i + 2] === "T") {
        sites.push({ protein: rec.id, position: i + 1, motif: seq.slice(i, i + 3) });
      }
    }
  }
  return sites;
}

const IUPAC: Record<string, string> = {
  A: "A",
  C: "C",
  G: "G",
  T: "T",
  U: "T",
  R: "AG",
  Y: "CT",
  S: "GC",
  W: "AT",
  K: "GT",
  M: "AC",
  B: "CGT",
  D: "AGT",
  H: "ACT",
  V: "ACG",
  N: "ACGT",
};

export function scanMotif(sequences: { id: string; seq: string }[], motif: string): { id: string; pos: number; strand: string; match: string }[] {
  const pattern = motif.toUpperCase().replace(/U/g, "T");
  if (pattern.length < 4) throw new Error("motif 至少 4 bp。");
  const hits: { id: string; pos: number; strand: string; match: string }[] = [];
  for (const rec of sequences) {
    const seq = rec.seq.toUpperCase().replace(/U/g, "T").replace(/[^ACGT]/g, "");
    hits.push(...scanOne(rec.id, seq, pattern, "+"));
    hits.push(...scanOne(rec.id, revcomp(seq), pattern, "-").map((hit) => ({ ...hit, pos: seq.length - hit.pos - pattern.length + 2 })));
  }
  return hits;
}

function scanOne(id: string, seq: string, motif: string, strand: string) {
  const hits: { id: string; pos: number; strand: string; match: string }[] = [];
  for (let i = 0; i <= seq.length - motif.length; i++) {
    let ok = true;
    for (let k = 0; k < motif.length; k++) {
      const allowed = IUPAC[motif[k]] ?? "";
      if (!allowed.includes(seq[i + k])) {
        ok = false;
        break;
      }
    }
    if (ok) hits.push({ id, pos: i + 1, strand, match: seq.slice(i, i + motif.length) });
  }
  return hits;
}

function revcomp(seq: string): string {
  const map: Record<string, string> = { A: "T", T: "A", G: "C", C: "G" };
  return seq.split("").reverse().map((b) => map[b] ?? "N").join("");
}

const ENZYMES: { name: string; site: string }[] = [
  { name: "EcoRI", site: "GAATTC" },
  { name: "BamHI", site: "GGATCC" },
  { name: "HindIII", site: "AAGCTT" },
  { name: "XhoI", site: "CTCGAG" },
  { name: "NotI", site: "GCGGCCGC" },
  { name: "NcoI", site: "CCATGG" },
  { name: "BglII", site: "AGATCT" },
  { name: "SalI", site: "GTCGAC" },
  { name: "XbaI", site: "TCTAGA" },
  { name: "PstI", site: "CTGCAG" },
];

export function primerTm(seq: string): number {
  const s = seq.toUpperCase().replace(/[^ACGT]/g, "");
  if (s.length < 10) throw new Error("引物短于 10 nt。");
  const gc = (s.match(/[GC]/g) ?? []).length / s.length;
  if (s.length < 14) {
    return 4 * (s.match(/[GC]/g) ?? []).length + 2 * (s.match(/[AT]/g) ?? []).length;
  }
  return 81.5 + 16.6 * Math.log10(0.05) + 41 * gc - 675 / s.length;
}

export function findOrfs(seq: string): { start: number; end: number; lengthAa: number; frame: number }[] {
  const s = seq.toUpperCase().replace(/[^ACGT]/g, "");
  const orfs: { start: number; end: number; lengthAa: number; frame: number }[] = [];
  const stops = new Set(["TAA", "TAG", "TGA"]);
  for (const frame of [0, 1, 2]) {
    let start = -1;
    for (let i = frame; i + 2 < s.length; i += 3) {
      const codon = s.slice(i, i + 3);
      if (start < 0 && codon === "ATG") start = i;
      else if (start >= 0 && stops.has(codon)) {
        const nt = i + 3 - start;
        if (nt >= 90) orfs.push({ start: start + 1, end: i + 3, lengthAa: nt / 3 - 1, frame: frame + 1 });
        start = -1;
      }
    }
  }
  return orfs.sort((a, b) => b.lengthAa - a.lengthAa);
}

export function findRestrictionSites(seq: string): { enzyme: string; site: string; position: number }[] {
  const s = seq.toUpperCase().replace(/[^ACGT]/g, "");
  const hits: { enzyme: string; site: string; position: number }[] = [];
  for (const enzyme of ENZYMES) {
    let from = 0;
    while (from <= s.length - enzyme.site.length) {
      const at = s.indexOf(enzyme.site, from);
      if (at < 0) break;
      hits.push({ enzyme: enzyme.name, site: enzyme.site, position: at + 1 });
      from = at + 1;
    }
  }
  return hits;
}

export type EditCall = { id: string; kind: "unedited" | "substitution" | "indel"; distance: number };

export function classifyEdits(reference: string, clones: { id: string; seq: string }[]): EditCall[] {
  const ref = reference.toUpperCase().replace(/[^ACGT]/g, "");
  if (ref.length < 20) throw new Error("参考序列短于 20 bp。");
  return clones.map((clone) => {
    const seq = clone.seq.toUpperCase().replace(/[^ACGT]/g, "");
    if (!seq) return { id: clone.id, kind: "indel" as const, distance: ref.length };
    const dist = levenshtein(ref, seq);
    if (dist === 0) return { id: clone.id, kind: "unedited" as const, distance: 0 };
    if (seq.length === ref.length) return { id: clone.id, kind: "substitution" as const, distance: dist };
    return { id: clone.id, kind: "indel" as const, distance: dist };
  });
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

export type LrScore = { sender: string; receiver: string; ligand: string; receptor: string; score: number; pvalue: number };

export function ligandReceptorScores(
  celltypes: string[],
  genes: string[],
  expr: number[][],
  pairs: { ligand: string; receptor: string }[],
  permutations = 40,
): LrScore[] {
  const index = new Map(genes.map((g, i) => [g.toUpperCase(), i]));
  const usable = pairs.filter((p) => index.has(p.ligand.toUpperCase()) && index.has(p.receptor.toUpperCase()));
  if (usable.length < 3) throw new Error("表达矩阵与配体-受体表重叠不足 3 对。");
  const observed: LrScore[] = [];
  for (let s = 0; s < celltypes.length; s++) {
    for (let r = 0; r < celltypes.length; r++) {
      if (s === r) continue;
      for (const pair of usable) {
        const lig = expr[index.get(pair.ligand.toUpperCase())!][s];
        const rec = expr[index.get(pair.receptor.toUpperCase())!][r];
        observed.push({
          sender: celltypes[s],
          receiver: celltypes[r],
          ligand: pair.ligand,
          receptor: pair.receptor,
          score: Math.sqrt(Math.max(0, lig) * Math.max(0, rec)),
          pvalue: 1,
        });
      }
    }
  }
  const nulls = observed.map(() => [] as number[]);
  const rng = hashSeed(7);
  for (let p = 0; p < permutations; p++) {
    const shuffled = expr.map((row) => shuffle(row, rng));
    let k = 0;
    for (let s = 0; s < celltypes.length; s++) {
      for (let r = 0; r < celltypes.length; r++) {
        if (s === r) continue;
        for (const pair of usable) {
          const lig = shuffled[index.get(pair.ligand.toUpperCase())!][s];
          const rec = shuffled[index.get(pair.receptor.toUpperCase())!][r];
          nulls[k].push(Math.sqrt(Math.max(0, lig) * Math.max(0, rec)));
          k++;
        }
      }
    }
  }
  return observed
    .map((row, i) => {
      const extreme = nulls[i].filter((v) => v >= row.score).length;
      return { ...row, pvalue: (1 + extreme) / (permutations + 1) };
    })
    .sort((a, b) => b.score - a.score);
}

function hashSeed(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(row: T[], rng: () => number): T[] {
  const out = row.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
