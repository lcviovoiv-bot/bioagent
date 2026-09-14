/** Lightweight DESeq2-style size-factor + log2FC for demo count matrices. */

export type CountTable = {
  genes: string[];
  samples: string[];
  matrix: number[][];
};

export type SampleMeta = { sample: string; group: string };

export type DegRow = {
  gene: string;
  baseMean: number;
  log2FC: number;
  pvalue: number;
  padj: number;
};

export function parseTsv(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split(/\t|,/));
}

export function parseCounts(text: string): CountTable {
  const rows = parseTsv(text);
  const header = rows[0];
  if (!header || header.length < 3) throw new Error("counts 至少需要 gene + 2 个样本列");
  const samples = header.slice(1);
  const genes: string[] = [];
  const matrix: number[][] = [];
  for (const row of rows.slice(1)) {
    if (row.length < header.length) continue;
    genes.push(row[0]);
    matrix.push(row.slice(1, header.length).map((x) => Math.max(0, Number(x) || 0)));
  }
  return { genes, samples, matrix };
}

export function parseMeta(text: string): SampleMeta[] {
  const rows = parseTsv(text);
  const header = rows[0].map((h) => h.toLowerCase());
  const si = header.findIndex((h) => h === "sample" || h === "id");
  const gi = header.findIndex((h) => h === "group" || h === "condition");
  if (si < 0 || gi < 0) throw new Error("metadata 需要 sample,group 两列");
  return rows.slice(1).map((r) => ({ sample: r[si], group: r[gi] }));
}

function mean(xs: number[]) {
  return xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
}

function variance(xs: number[]) {
  const m = mean(xs);
  return xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1);
}

function tPvalue(a: number[], b: number[]) {
  const n1 = a.length;
  const n2 = b.length;
  const m1 = mean(a);
  const m2 = mean(b);
  const v1 = variance(a);
  const v2 = variance(b);
  const se = Math.sqrt(v1 / n1 + v2 / n2) || 1e-9;
  const t = Math.abs(m1 - m2) / se;
  const p = erfc(t / Math.SQRT2);
  return Math.min(1, Math.max(1e-12, p));
}

function erfc(x: number) {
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
                t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? ans : 2 - ans;
}

function bh(p: number[]) {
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

export function runDeseqLike(counts: CountTable, meta: SampleMeta[], treatGroup: string, ctrlGroup: string): DegRow[] {
  const groupOf = new Map(meta.map((m) => [m.sample, m.group]));
  const treatIdx = counts.samples.map((s, i) => (groupOf.get(s) === treatGroup ? i : -1)).filter((i) => i >= 0);
  const ctrlIdx = counts.samples.map((s, i) => (groupOf.get(s) === ctrlGroup ? i : -1)).filter((i) => i >= 0);
  if (treatIdx.length < 2 || ctrlIdx.length < 2) throw new Error("每个分组至少 2 个样本");

  const geo: number[] = counts.samples.map((_, j) => {
    const logs = counts.matrix.map((row) => Math.log(row[j] + 1));
    return Math.exp(mean(logs));
  });
  const ref = Math.exp(mean(geo.map((g) => Math.log(g + 1e-9))));
  const size = geo.map((g) => g / ref);

  const rows: DegRow[] = counts.genes.map((gene, i) => {
    const norm = counts.matrix[i].map((v, j) => v / size[j]);
    const treat = treatIdx.map((j) => norm[j]);
    const ctrl = ctrlIdx.map((j) => norm[j]);
    const mt = mean(treat);
    const mc = mean(ctrl);
    const log2FC = Math.log2((mt + 0.1) / (mc + 0.1));
    const pvalue = tPvalue(treat, ctrl);
    return { gene, baseMean: (mt + mc) / 2, log2FC, pvalue, padj: pvalue };
  });
  const padj = bh(rows.map((r) => r.pvalue));
  return rows.map((r, i) => ({ ...r, padj: padj[i] })).sort((a, b) => a.padj - b.padj);
}

export function formatDegTsv(rows: DegRow[]): string {
  const head = "gene\tbaseMean\tlog2FC\tpvalue\tpadj";
  const body = rows
    .map((r) => [r.gene, r.baseMean.toFixed(3), r.log2FC.toFixed(4), r.pvalue.toExponential(3), r.padj.toExponential(3)].join("\t"))
    .join("\n");
  return `${head}\n${body}\n`;
}
