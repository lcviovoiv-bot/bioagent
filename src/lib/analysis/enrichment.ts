import type { GeneSet } from "@/lib/analysis/gene-sets";
import { bhAdjust, hypergeometricSf, mulberry32 } from "@/lib/analysis/stats";

export type OraRow = {
  id: string;
  description: string;
  overlap: number;
  setSize: number;
  querySize: number;
  universe: number;
  pvalue: number;
  padj: number;
  genes: string[];
};

export function overRepresentation(queryGenes: string[], universeGenes: string[], sets: GeneSet[]): OraRow[] {
  const universe = [...new Set(universeGenes.map((g) => g.toUpperCase()))];
  const universeSet = new Set(universe);
  const query = [...new Set(queryGenes.map((g) => g.toUpperCase()))].filter((g) => universeSet.has(g));
  const querySet = new Set(query);
  const N = universe.length;
  const n = query.length;
  if (N < 10) throw new Error("富集背景基因不足 10 个。请提供完整差异表，或使用包含背景基因的列表。");
  if (n < 5) throw new Error(`显著基因只有 ${n} 个，至少需要 5 个才能做超几何富集。`);
  const rows: OraRow[] = [];
  for (const set of sets) {
    const members = set.genes.map((g) => g.toUpperCase()).filter((g) => universeSet.has(g));
    const K = new Set(members).size;
    if (K < 5) continue;
    const hit = members.filter((g) => querySet.has(g));
    const k = new Set(hit).size;
    if (k < 1) continue;
    const pvalue = hypergeometricSf(k, N, K, n);
    rows.push({
      id: set.id,
      description: set.description,
      overlap: k,
      setSize: K,
      querySize: n,
      universe: N,
      pvalue,
      padj: pvalue,
      genes: [...new Set(hit)],
    });
  }
  if (!rows.length) {
    throw new Error("查询基因与离线基因集没有重叠。请使用人类 Gene Symbol，或通过 BIOGENIUS_GENE_SET_GMT 替换基因集。");
  }
  const padj = bhAdjust(rows.map((r) => r.pvalue));
  return rows
    .map((row, i) => ({ ...row, padj: padj[i] }))
    .sort((a, b) => a.padj - b.padj || b.overlap - a.overlap);
}

export type GseaRow = {
  id: string;
  description: string;
  es: number;
  nes: number;
  pvalue: number;
  padj: number;
  size: number;
  leadingEdge: string[];
};

function enrichmentScore(order: string[], membership: Set<string>, weights: number[]): { es: number; leading: string[] } {
  const hits = order.reduce((n, gene) => n + (membership.has(gene) ? 1 : 0), 0);
  if (hits === 0 || hits === order.length) return { es: 0, leading: [] };
  let sumHit = 0;
  for (let i = 0; i < order.length; i++) if (membership.has(order[i])) sumHit += weights[i];
  if (sumHit <= 0) return { es: 0, leading: [] };
  const missPenalty = 1 / (order.length - hits);
  let run = 0;
  let max = 0;
  let min = 0;
  let maxAt = 0;
  for (let i = 0; i < order.length; i++) {
    if (membership.has(order[i])) run += weights[i] / sumHit;
    else run -= missPenalty;
    if (run > max) {
      max = run;
      maxAt = i;
    }
    if (run < min) min = run;
  }
  const es = Math.abs(max) >= Math.abs(min) ? max : min;
  const leading = es >= 0 ? order.slice(0, maxAt + 1).filter((g) => membership.has(g)) : [];
  return { es, leading };
}

export function prerankedGsea(
  ranked: { gene: string; score: number }[],
  sets: GeneSet[],
  opts?: { permutations?: number; seed?: number },
): GseaRow[] {
  const permutations = opts?.permutations ?? 200;
  const clean = ranked
    .map((row) => ({ gene: row.gene.toUpperCase(), score: row.score }))
    .filter((row) => row.gene && Number.isFinite(row.score))
    .sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const unique = clean.filter((row) => (seen.has(row.gene) ? false : (seen.add(row.gene), true)));
  if (unique.length < 20) throw new Error("预排序 GSEA 至少需要 20 个基因。");
  const order = unique.map((row) => row.gene);
  const weights = unique.map((row) => Math.abs(row.score));
  const universe = new Set(order);
  const prepared = sets
    .map((set) => ({
      set,
      members: new Set(set.genes.map((g) => g.toUpperCase()).filter((g) => universe.has(g))),
    }))
    .filter((row) => row.members.size >= 5 && row.members.size <= order.length * 0.8);
  const observed = prepared.map((row) => enrichmentScore(order, row.members, weights));
  const rng = mulberry32(opts?.seed ?? 17);
  const nullAbs: number[][] = prepared.map(() => []);
  for (let p = 0; p < permutations; p++) {
    const shuffled = order.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    for (let s = 0; s < prepared.length; s++) {
      nullAbs[s].push(Math.abs(enrichmentScore(shuffled, prepared[s].members, weights).es));
    }
  }
  const rows: GseaRow[] = prepared.map((row, i) => {
    const es = observed[i].es;
    const nulls = nullAbs[i];
    const meanNull = nulls.reduce((a, b) => a + b, 0) / Math.max(1, nulls.length) || 1e-9;
    const nes = es / meanNull;
    const pvalue = (1 + nulls.filter((v) => v >= Math.abs(es)).length) / (nulls.length + 1);
    return {
      id: row.set.id,
      description: row.set.description,
      es,
      nes,
      pvalue,
      padj: pvalue,
      size: row.members.size,
      leadingEdge: observed[i].leading.slice(0, 12),
    };
  });
  const padj = bhAdjust(rows.map((row) => row.pvalue));
  return rows.map((row, i) => ({ ...row, padj: padj[i] })).sort((a, b) => a.padj - b.padj || Math.abs(b.nes) - Math.abs(a.nes));
}
