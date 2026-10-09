import { benjaminiHochberg, welchTTest } from "@/lib/pipelines/real/stats";
import { headerIndex, parseTable, readMatrix, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerSuccess } from "@/lib/pipelines/real/types";

type Peak = {
  chrom: string;
  start: number;
  end: number;
  name: string;
  score: number;
  signal: number;
  pvalue: string;
  qvalue: string;
  summit: number;
};

type ContrastRow = {
  id: string;
  meanA: number;
  meanB: number;
  delta: number;
  statistic: number;
  p: number;
  padj: number;
};

const CHROM = /^(?:chr)?(?:\d+|X|Y|M|MT)(?:[_.].*)?$/i;

function numOr(value: string | undefined, fallback: number): number {
  if (!value || value === ".") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function fmt(value: number): string {
  return Number.isFinite(value) ? value.toFixed(4) : "";
}

function looksLikeChrom(cell: string): boolean {
  return CHROM.test(cell) || cell.toUpperCase().startsWith("NC_");
}

function parsePeaks(text: string): Peak[] {
  const peaks: Peak[] = [];
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#") && !line.startsWith("track") && !line.startsWith("browser"));
  for (const line of lines) {
    const parts = line.includes("\t") ? line.split("\t") : line.split(/\s+/);
    if (!looksLikeChrom(parts[0] || "")) continue;
    const start = Number(parts[1]);
    const end = Number(parts[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    const name = parts[3] && parts[3] !== "." ? parts[3] : `${parts[0]}:${start}-${end}`;
    const score = numOr(parts[4], 0);
    const signal = numOr(parts[6], score);
    const pvalue = parts[7] && parts[7] !== "." ? parts[7] : "";
    const qvalue = parts[8] && parts[8] !== "." ? parts[8] : "";
    const summitRaw = numOr(parts[9], Math.round((end - start) / 2));
    peaks.push({
      chrom: parts[0],
      start: Math.trunc(start),
      end: Math.trunc(end),
      name,
      score,
      signal,
      pvalue,
      qvalue,
      summit: Math.trunc(summitRaw),
    });
  }
  return peaks;
}

function overlapBp(a: Peak, b: Peak): number {
  if (a.chrom !== b.chrom) return 0;
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

function contrastMatrix(tableText: string, metaText: string, label: string): { a: string; b: string; rows: ContrastRow[] } {
  const matrix = readMatrix(tableText);
  const meta = parseTable(metaText);
  const si = headerIndex(meta.header, ["sample", "id"]);
  const gi = headerIndex(meta.header, ["group", "condition"]);
  if (si < 0 || gi < 0) throw new RunnerUserError(`${label} 的 metadata 需要 sample 与 group 列。`);
  const groupOf = new Map(meta.rows.map((row) => [row[si], row[gi]]));
  const byGroup = new Map<string, number[]>();
  matrix.colIds.forEach((sample, index) => {
    const group = groupOf.get(sample);
    if (!group) return;
    const list = byGroup.get(group) || [];
    list.push(index);
    byGroup.set(group, list);
  });
  const present = [...byGroup.entries()].filter(([, indexes]) => indexes.length >= 2);
  if (present.length < 2) throw new RunnerUserError(`${label} 分组后每组至少需要 2 个样本。`);
  const [a, ai] = present[0];
  const [b, bi] = present[1];
  const body = matrix.rowIds.map((id, row) => {
    const va = ai.map((j) => matrix.values[row][j]).filter((v) => Number.isFinite(v));
    const vb = bi.map((j) => matrix.values[row][j]).filter((v) => Number.isFinite(v));
    if (va.length < 2 || vb.length < 2) return null;
    const test = welchTTest(va, vb);
    const meanA = va.reduce((sum, v) => sum + v, 0) / va.length;
    const meanB = vb.reduce((sum, v) => sum + v, 0) / vb.length;
    return { id, meanA, meanB, delta: meanB - meanA, statistic: test.t, p: test.p };
  }).filter((row): row is Omit<ContrastRow, "padj"> => row !== null);
  if (!body.length) throw new RunnerUserError(`${label} 没有可比较的行。`);
  const padj = benjaminiHochberg(body.map((row) => row.p));
  return { a, b, rows: body.map((row, i) => ({ ...row, padj: padj[i] })) };
}

function contrastTable(rows: ContrastRow[], a: string, b: string, delta: boolean): string {
  const header = delta ? ["id", a, b, "delta", "statistic", "pvalue", "padj"] : ["id", a, b, "statistic", "pvalue", "padj"];
  return tsv(
    header,
    rows.map((row) =>
      delta
        ? [row.id, fmt(row.meanA), fmt(row.meanB), fmt(row.delta), fmt(row.statistic), row.p.toExponential(3), row.padj.toExponential(3)]
        : [row.id, fmt(row.meanA), fmt(row.meanB), fmt(row.statistic), row.p.toExponential(3), row.padj.toExponential(3)],
    ),
  );
}

const LOCUS = /^(chr[\w.]+):(\d+)(?:-(\d+))?$/i;

function locusOf(id: string): { chrom: string; start: number; end: number } | null {
  const match = LOCUS.exec(id);
  if (!match) return null;
  const start = Number(match[2]);
  const end = match[3] ? Number(match[3]) : start + 1;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return { chrom: match[1], start, end };
}

function mergeDmrs(rows: ContrastRow[]): string[][] {
  const hits = rows
    .filter((row) => row.padj < 0.05 && Math.abs(row.delta) >= 0.2)
    .map((row) => ({ row, loc: locusOf(row.id) }))
    .filter((item): item is { row: ContrastRow; loc: { chrom: string; start: number; end: number } } => item.loc !== null)
    .sort((a, b) => a.loc.chrom.localeCompare(b.loc.chrom) || a.loc.start - b.loc.start);
  const regions: { chrom: string; start: number; end: number; deltas: number[]; ids: string[] }[] = [];
  for (const hit of hits) {
    const last = regions[regions.length - 1];
    if (last && last.chrom === hit.loc.chrom && hit.loc.start - last.end <= 500) {
      last.end = Math.max(last.end, hit.loc.end);
      last.deltas.push(hit.row.delta);
      last.ids.push(hit.row.id);
    } else {
      regions.push({ chrom: hit.loc.chrom, start: hit.loc.start, end: hit.loc.end, deltas: [hit.row.delta], ids: [hit.row.id] });
    }
  }
  return regions.map((region) => [
    region.chrom,
    String(region.start),
    String(region.end),
    String(region.ids.length),
    fmt(region.deltas.reduce((sum, v) => sum + v, 0) / region.deltas.length),
    region.ids.join(","),
  ]);
}

export const chipseqRunner: RealRunner = {
  pipelineId: "chipseq-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "汇总已调用 narrowPeak/BED，可选对照区间重叠" }],
  demoFiles: [
    { src: "data/demo/skus/chipseq-v1/peaks.narrowPeak", dest: "peaks.narrowPeak" },
    { src: "data/demo/skus/chipseq-v1/control.narrowPeak", dest: "control.narrowPeak" },
  ],
  async run(ctx): Promise<RunnerSuccess> {
    const peaksFile = requireInput(
      ctx.inputs,
      ["peaks.narrowPeak", "peaks.bed", "chip.narrowPeak", "peaks.broadPeak"],
      "ChIP/CUT&Tag 需要已调用的 narrowPeak 或 BED（chrom start end）。本步骤不比对 FASTQ，也不调用 MACS2。",
    );
    const peaks = parsePeaks(peaksFile.text);
    if (!peaks.length) {
      throw new RunnerUserError("没有解析到 peak 区间。需要 narrowPeak 或至少 3 列 BED。本步骤不调用 MACS2。");
    }
    const widths = peaks.map((peak) => peak.end - peak.start).sort((a, b) => a - b);
    const median = widths[Math.floor(widths.length / 2)] ?? 0;
    const outputs: RunnerSuccess["outputs"] = [
      {
        id: "chipseq.peaks",
        filename: "peaks_summary.tsv",
        kind: "table",
        contents: tsv(
          ["chrom", "start", "end", "name", "width", "score", "signal", "pvalue", "qvalue", "summit"],
          peaks.map((peak) => [peak.chrom, peak.start, peak.end, peak.name, peak.end - peak.start, fmt(peak.score), fmt(peak.signal), peak.pvalue, peak.qvalue, peak.summit]),
        ),
      },
    ];
    const controlFile = [...ctx.inputs.entries()].find(([name]) => ["control.narrowpeak", "input.narrowpeak", "control.bed"].includes(name.toLowerCase()));
    let overlapNote = "未提供对照峰集，因此没有重叠表。";
    if (controlFile) {
      const control = parsePeaks(controlFile[1]);
      if (!control.length) throw new RunnerUserError("对照峰集里没有可解析的区间。");
      const rows = peaks.map((peak) => {
        let hitBp = 0;
        let hits = 0;
        let best = 0;
        for (const other of control) {
          const bp = overlapBp(peak, other);
          if (bp <= 0) continue;
          hits += 1;
          hitBp += bp;
          const union = peak.end - peak.start + (other.end - other.start) - bp;
          best = Math.max(best, union > 0 ? bp / union : 0);
        }
        return [peak.name, peak.chrom, peak.start, peak.end, hitBp, best.toFixed(4), hits];
      });
      outputs.push({
        id: "chipseq.overlap",
        filename: "overlap.tsv",
        kind: "table",
        contents: tsv(["name", "chrom", "start", "end", "overlap_bp", "best_jaccard", "control_hits"], rows),
      });
      overlapNote = `对照 ${control.length} 个区间，有重叠的 query peak ${rows.filter((row) => Number(row[6]) > 0).length} 个。`;
    }
    ctx.log(`[chipseq] peaks=${peaks.length} median_width=${median}`);
    return {
      logs: [],
      summary: `汇总 ${peaks.length} 个已调用峰，中位宽度 ${median} bp。${overlapNote}`,
      method: "读取 narrowPeak（BED6+4）或至少三列的 BED，统计宽度、score、signalValue 与 -log10(q)。若另有 control.narrowPeak，按染色体做区间重叠和 Jaccard。",
      limitations: "不执行 MACS2 callpeak，不把 FASTQ 比对到参考基因组，也不做峰注释到基因。峰必须由上游调用后上传。",
      outputs,
    };
  },
};

export const atacRunner: RealRunner = {
  pipelineId: "atac-bulk-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "peak × 样本计数的差异可及性（Welch + BH）" }],
  demoFiles: [
    { src: "data/demo/skus/atac-bulk-v1/accessibility.tsv", dest: "accessibility.tsv" },
    { src: "data/demo/skus/atac-bulk-v1/metadata.tsv", dest: "metadata.tsv" },
  ],
  async run(ctx): Promise<RunnerSuccess> {
    const counts = requireInput(
      ctx.inputs,
      ["accessibility.tsv", "atac_counts.tsv", "counts.tsv"],
      "ATAC 差异可及性需要 peak × 样本计数矩阵和 metadata.tsv。本步骤不调用 MACS2。",
    );
    const meta = requireInput(ctx.inputs, ["metadata.tsv", "meta.tsv"], "请同时上传 metadata.tsv（sample, group）。");
    const { a, b, rows } = contrastMatrix(counts.text, meta.text, "ATAC");
    const sig = rows.filter((row) => row.padj < 0.05);
    ctx.log(`[atac] peaks=${rows.length} sig=${sig.length} ${b} vs ${a}`);
    return {
      logs: [],
      summary: `${b} 相对 ${a}，peak ${rows.length} 个，padj<0.05 的 ${sig.length} 个。`,
      method: "对已定量的 peak 计数做两组 Welch t 检验，Benjamini–Hochberg 校正。",
      limitations: "不执行 MACS2 callpeak 或 bdgdiff，不比对 BAM/FASTQ，也没有 DESeq2 的离散度收缩。",
      outputs: [{ id: "atac.accessibility", filename: "accessibility_deg.tsv", kind: "table", contents: contrastTable(rows, a, b, false) }],
    };
  },
};

export const mirnaRunner: RealRunner = {
  pipelineId: "mirna-seq-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "miRNA 计数矩阵的差异分析（Welch + BH）" }],
  demoFiles: [
    { src: "data/demo/skus/mirna-seq-v1/mirna.tsv", dest: "mirna.tsv" },
    { src: "data/demo/skus/mirna-seq-v1/metadata.tsv", dest: "metadata.tsv" },
  ],
  async run(ctx): Promise<RunnerSuccess> {
    const counts = requireInput(
      ctx.inputs,
      ["mirna.tsv", "mirna_counts.tsv", "counts.tsv"],
      "miRNA 差异分析需要 miRNA × 样本计数矩阵和 metadata.tsv。本步骤不做短读比对。",
    );
    const meta = requireInput(ctx.inputs, ["metadata.tsv", "meta.tsv"], "请同时上传 metadata.tsv（sample, group）。");
    const { a, b, rows } = contrastMatrix(counts.text, meta.text, "miRNA");
    const sig = rows.filter((row) => row.padj < 0.05);
    ctx.log(`[mirna] features=${rows.length} sig=${sig.length} ${b} vs ${a}`);
    return {
      logs: [],
      summary: `${b} 相对 ${a}，miRNA ${rows.length} 个，padj<0.05 的 ${sig.length} 个。`,
      method: "对已定量的 miRNA 计数做两组 Welch t 检验，Benjamini–Hochberg 校正。",
      limitations: "不把 FASTQ 比对到 miRBase，不做接头切除，也没有 DESeq2 离散度收缩。",
      outputs: [{ id: "mirna.deg", filename: "mirna_deg.tsv", kind: "table", contents: contrastTable(rows, a, b, false) }],
    };
  },
};

export const methylationRunner: RealRunner = {
  pipelineId: "methylation-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "beta 矩阵的差异甲基化，并合并邻近显著 CpG" }],
  demoFiles: [
    { src: "data/demo/skus/methylation-v1/beta.tsv", dest: "beta.tsv" },
    { src: "data/demo/skus/methylation-v1/metadata.tsv", dest: "metadata.tsv" },
  ],
  async run(ctx): Promise<RunnerSuccess> {
    const beta = requireInput(
      ctx.inputs,
      ["beta.tsv", "methylation.tsv", "cpg_beta.tsv"],
      "甲基化分析需要 CpG × 样本的 beta 矩阵（0–1）和 metadata.tsv。本步骤不跑 Bismark。",
    );
    const meta = requireInput(ctx.inputs, ["metadata.tsv", "meta.tsv"], "请同时上传 metadata.tsv（sample, group）。");
    const matrix = readMatrix(beta.text);
    if (matrix.values.some((row) => row.some((value) => value < 0 || value > 1))) {
      throw new RunnerUserError("甲基化输入需要 0–1 的 beta 值。本步骤不跑 Bismark，也不接受 counts。");
    }
    const { a, b, rows } = contrastMatrix(beta.text, meta.text, "甲基化");
    const regions = mergeDmrs(rows);
    const sig = rows.filter((row) => row.padj < 0.05 && Math.abs(row.delta) >= 0.2);
    ctx.log(`[methylation] cpg=${rows.length} sig=${sig.length} dmr=${regions.length} ${b} vs ${a}`);
    return {
      logs: [],
      summary: `${b} 相对 ${a}，CpG ${rows.length} 个，|Δbeta|≥0.2 且 padj<0.05 的 ${sig.length} 个，合并为 ${regions.length} 个区域。`,
      method: "对 beta 值做两组 Welch t 检验和 BH 校正。坐标写成 chr:pos 的显著位点，若间距不超过 500 bp 则并成一个区域。",
      limitations: "不是 Bismark/bwa-meth 比对，不是 methylKit 或 BSmooth。没有 M-value 转换，也没有覆盖度过滤。",
      outputs: [
        { id: "methylation.cpg", filename: "cpg_diff.tsv", kind: "table", contents: contrastTable(rows, a, b, true) },
        {
          id: "methylation.dmr",
          filename: "dmr.tsv",
          kind: "table",
          contents: tsv(["chrom", "start", "end", "n_cpg", "mean_delta", "ids"], regions),
        },
      ],
    };
  },
};
