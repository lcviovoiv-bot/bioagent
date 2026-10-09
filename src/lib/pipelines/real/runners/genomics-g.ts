import { benjaminiHochberg, welchTTest } from "@/lib/pipelines/real/stats";
import { headerIndex, parseTable, readMatrix, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerSuccess } from "@/lib/pipelines/real/types";

const REF_GROUP = /^(reference|normal|ref|对照|正常)$/i;

function fmt(value: number, digits = 4): string {
  return Number.isFinite(value) ? value.toFixed(digits) : "";
}

function refuseMethod(pipelineId: string, params: Record<string, unknown>, allowed: string[], blocked: Record<string, string>): void {
  const method = String(params.method ?? params.tool ?? "").trim().toLowerCase();
  if (!method) return;
  if (blocked[method] || !allowed.includes(method)) {
    const reason = blocked[method] || "该工具不在本分析脚本中。";
    throw new RunnerUserError(`${pipelineId} 请求了 ${method}，但工具缺失。${reason}作业失败，不返回占位结果。`);
  }
}

function assertNoRawReads(inputs: Map<string, string>, message: string): void {
  for (const name of inputs.keys()) {
    const lower = name.toLowerCase();
    if (/\.(fastq|fq)(\.gz)?$/.test(lower) || lower.includes(".fastq") || lower.includes(".fq.")) {
      throw new RunnerUserError(message);
    }
  }
}

function chromRank(chrom: string): [number, string] {
  const raw = chrom.replace(/^chr/i, "");
  if (/^\d+$/.test(raw)) return [Number(raw), ""];
  const named: Record<string, number> = { X: 1000, Y: 1001, M: 1002, MT: 1002 };
  return [named[raw.toUpperCase()] ?? 2000, raw.toUpperCase()];
}

function compareChrom(a: string, b: string): number {
  const [an, as] = chromRank(a);
  const [bn, bs] = chromRank(b);
  return an - bn || as.localeCompare(bs) || a.localeCompare(b);
}

function overlapBp(a: { chrom: string; start: number; end: number }, b: { chrom: string; start: number; end: number }): number {
  if (a.chrom !== b.chrom) return 0;
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

export const infercnvRunner: RealRunner = {
  pipelineId: "infercnv-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "表达矩阵沿基因座的滑动平均，不是 inferCNV" }],
  demoFiles: [
    { src: "data/demo/skus/infercnv-v1/counts.tsv", dest: "counts.tsv" },
    { src: "data/demo/skus/infercnv-v1/locus.tsv", dest: "locus.tsv" },
    { src: "data/demo/skus/infercnv-v1/metadata.tsv", dest: "metadata.tsv" },
  ],
  async run(ctx): Promise<RunnerSuccess> {
    refuseMethod(
      "infercnv-v1",
      ctx.params,
      ["", "smooth", "cnv-smooth"],
      {
        infercnv: "inferCNV 是 R 包，本脚本不调用 R。",
        infercnvpy: "infercnvpy 未安装。",
        r: "本脚本不调用 R。",
        hmm: "不跑 inferCNV 的 HMM。",
      },
    );
    const counts = requireInput(
      ctx.inputs,
      ["counts.tsv", "expression.tsv", "matrix.tsv"],
      "CNV 平滑需要基因×细胞表达矩阵和基因座表（gene, chrom, start）。本步骤不是 inferCNV，也不调用 R。",
    );
    const locusFile = requireInput(
      ctx.inputs,
      ["locus.tsv", "gene_loci.tsv", "loci.tsv"],
      "需要基因座表 locus.tsv（gene, chrom, start）。没有基因座不会沿染色体平滑，也不会调用 inferCNV。",
    );
    const matrix = readMatrix(counts.text);
    const locus = parseTable(locusFile.text);
    const geneI = headerIndex(locus.header, ["gene", "symbol"]);
    const chromI = headerIndex(locus.header, ["chrom", "chr"]);
    const startI = headerIndex(locus.header, ["start", "pos"]);
    const endI = headerIndex(locus.header, ["end"]);
    if (geneI < 0 || chromI < 0 || startI < 0) {
      throw new RunnerUserError("基因座表需要 gene、chrom、start 列。");
    }
    const at = new Map<string, { chrom: string; start: number; end: number }>();
    for (const row of locus.rows) {
      const gene = row[geneI];
      const start = Number(row[startI]);
      const end = endI >= 0 && row[endI] ? Number(row[endI]) : start + 1;
      if (!gene || !row[chromI] || !Number.isFinite(start) || !Number.isFinite(end)) continue;
      at.set(gene, { chrom: row[chromI], start, end });
    }
    const genes = matrix.rowIds
      .map((gene, row) => ({ gene, row, loc: at.get(gene) }))
      .filter((item): item is { gene: string; row: number; loc: { chrom: string; start: number; end: number } } => Boolean(item.loc))
      .sort((a, b) => compareChrom(a.loc.chrom, b.loc.chrom) || a.loc.start - b.loc.start || a.gene.localeCompare(b.gene));
    if (genes.length < 3) throw new RunnerUserError("能对上基因座的基因少于 3 个，无法沿染色体平滑。");
    const reference = new Set<number>();
    const meta = [...ctx.inputs.entries()].find(([name]) => ["metadata.tsv", "meta.tsv"].includes(name.toLowerCase()));
    if (meta) {
      const table = parseTable(meta[1]);
      const idI = headerIndex(table.header, ["cell", "sample", "barcode"]);
      const groupI = headerIndex(table.header, ["group", "condition", "reference"]);
      if (idI >= 0 && groupI >= 0) {
        const groupOf = new Map(table.rows.map((row) => [row[idI], row[groupI]]));
        matrix.colIds.forEach((cell, index) => {
          if (REF_GROUP.test(groupOf.get(cell) || "")) reference.add(index);
        });
      }
    }
    const baselineOf = (row: number) => {
      const values = matrix.colIds.map((_, col) => Math.log1p(matrix.values[row][col]));
      const base = reference.size ? [...reference].map((col) => values[col]) : values;
      return { values, baseline: base.reduce((sum, value) => sum + value, 0) / base.length };
    };
    const centered = genes.map((gene) => {
      const { values, baseline } = baselineOf(gene.row);
      return { ...gene, signal: values.map((value) => value - baseline) };
    });
    const smoothed = centered.map((gene, index) => {
      const same = centered
        .map((other, j) => ({ other, j }))
        .filter((item) => item.other.loc.chrom === gene.loc.chrom);
      const atIndex = same.findIndex((item) => item.j === index);
      const window = same.slice(Math.max(0, atIndex - 1), atIndex + 2);
      const signal = matrix.colIds.map((_, col) => {
        const nums = window.map((item) => item.other.signal[col]);
        return nums.reduce((sum, value) => sum + value, 0) / nums.length;
      });
      return { ...gene, signal };
    });
    const means = matrix.colIds.map((_, col) => smoothed.reduce((sum, gene) => sum + gene.signal[col], 0) / smoothed.length);
    const cloneOf = (value: number) => (value > 0.25 ? "gain" : value < -0.25 ? "loss" : "neutral");
    const gain = means.filter((value) => cloneOf(value) === "gain").length;
    ctx.log(`[infercnv] genes=${smoothed.length} cells=${matrix.colIds.length} reference=${reference.size} gain=${gain}`);
    return {
      logs: [],
      summary: `沿染色体平滑 ${smoothed.length} 个基因、${matrix.colIds.length} 个细胞。参照细胞 ${reference.size} 个，均值超过 0.25 的细胞 ${gain} 个，记为 gain。`,
      method: "log1p 后减去参照细胞均值（没有参照组则减去全部细胞均值），再在同一条染色体上做半径为 1 个基因的滑动平均。细胞克隆只按平滑后均值的符号分成 gain、loss、neutral。",
      limitations: "不是 inferCNV，也不是 infercnvpy。请求 inferCNV、HMM 或 R 时作业失败。没有六状态 HMM，也没有随机抽样。基因必须带染色体坐标。",
      outputs: [
        {
          id: "infercnv.smooth",
          filename: "cnv_smooth.tsv",
          kind: "table",
          contents: tsv(
            ["gene", "chrom", "start", "end", ...matrix.colIds],
            smoothed.map((gene) => [gene.gene, gene.loc.chrom, gene.loc.start, gene.loc.end, ...gene.signal.map((value) => fmt(value))]),
          ),
        },
        {
          id: "infercnv.clones",
          filename: "clones.tsv",
          kind: "table",
          contents: tsv(
            ["cell", "clone", "mean_cnv"],
            matrix.colIds.map((cell, col) => [cell, cloneOf(means[col]), fmt(means[col])]),
          ),
        },
      ],
    };
  },
};

function isLongContact(header: string[]): boolean {
  return headerIndex(header, ["chrom", "chr"]) >= 0 && headerIndex(header, ["chrom2", "chr2"]) >= 0;
}

export const hicRunner: RealRunner = {
  pipelineId: "hic-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "已导出接触表和 TAD 表的汇总，不比对 FASTQ" }],
  demoFiles: [
    { src: "data/demo/skus/hic-v1/contacts.tsv", dest: "contacts.tsv" },
    { src: "data/demo/skus/hic-v1/metadata.tsv", dest: "metadata.tsv" },
    { src: "data/demo/skus/hic-v1/tads.tsv", dest: "tads.tsv" },
  ],
  async run(ctx): Promise<RunnerSuccess> {
    refuseMethod(
      "hic-v1",
      ctx.params,
      ["", "summary", "diff"],
      {
        fastq: "不接收原始 FASTQ。",
        juicer: "Juicer 未安装，本步骤不从 FASTQ 建矩阵。",
        hicpro: "HiC-Pro 未安装。",
        "hic-pro": "HiC-Pro 未安装。",
        distiller: "distiller 未安装。",
      },
    );
    assertNoRawReads(ctx.inputs, "Hi-C 拒绝原始 FASTQ。请上传已导出的接触表或 TAD 表，不跑 Juicer / HiC-Pro。");
    const contact = [...ctx.inputs.entries()].find(([name]) => ["contacts.tsv", "contact_matrix.tsv", "hic_matrix.tsv"].includes(name.toLowerCase()));
    const tadFile = [...ctx.inputs.entries()].find(([name]) => ["tads.tsv", "tad.tsv", "tad_calls.tsv"].includes(name.toLowerCase()));
    if (!contact && !tadFile) {
      throw new RunnerUserError("Hi-C 需要已导出的 contacts.tsv 或 tads.tsv。不比对 FASTQ，也不跑 Juicer。");
    }
    const outputs: RunnerSuccess["outputs"] = [];
    const notes: string[] = [];
    if (contact) {
      const table = parseTable(contact[1]);
      if (isLongContact(table.header)) {
        const chromI = headerIndex(table.header, ["chrom", "chr"]);
        const chrom2I = headerIndex(table.header, ["chrom2", "chr2"]);
        const countI = headerIndex(table.header, ["count", "score", "balanced"]);
        const sampleI = headerIndex(table.header, ["sample"]);
        const bySample = new Map<string, { n: number; total: number; cis: number }>();
        for (const row of table.rows) {
          const sample = sampleI >= 0 ? row[sampleI] : "all";
          const count = countI >= 0 ? Number(row[countI]) : 1;
          if (!Number.isFinite(count)) continue;
          const bin = bySample.get(sample) || { n: 0, total: 0, cis: 0 };
          bin.n += 1;
          bin.total += count;
          if (row[chromI] && row[chromI] === row[chrom2I]) bin.cis += count;
          bySample.set(sample, bin);
        }
        if (!bySample.size) throw new RunnerUserError("接触长表里没有可读的 count。");
        outputs.push({
          id: "hic.summary",
          filename: "contact_summary.tsv",
          kind: "table",
          contents: tsv(
            ["sample", "n_contacts", "total", "cis_fraction"],
            [...bySample.entries()].map(([sample, bin]) => [sample, bin.n, fmt(bin.total, 0), bin.total ? (bin.cis / bin.total).toFixed(4) : "0.0000"]),
          ),
        });
        notes.push(`接触长表 ${table.rows.length} 行，${bySample.size} 个样本。`);
      } else {
        const matrix = readMatrix(contact[1]);
        outputs.push({
          id: "hic.summary",
          filename: "contact_summary.tsv",
          kind: "table",
          contents: tsv(
            ["sample", "n_bins", "total"],
            matrix.colIds.map((sample, col) => {
              const values = matrix.values.map((row) => row[col]).filter((value) => Number.isFinite(value));
              return [sample, values.length, fmt(values.reduce((sum, value) => sum + value, 0), 0)];
            }),
          ),
        });
        const meta = [...ctx.inputs.entries()].find(([name]) => ["metadata.tsv", "meta.tsv"].includes(name.toLowerCase()));
        if (meta) {
          const groups = parseTable(meta[1]);
          const sampleI = headerIndex(groups.header, ["sample", "id"]);
          const groupI = headerIndex(groups.header, ["group", "condition"]);
          if (sampleI < 0 || groupI < 0) throw new RunnerUserError("metadata 需要 sample 与 group 列。");
          const groupOf = new Map(groups.rows.map((row) => [row[sampleI], row[groupI]]));
          const byGroup = new Map<string, number[]>();
          matrix.colIds.forEach((sample, index) => {
            const group = groupOf.get(sample);
            if (!group) return;
            byGroup.set(group, [...(byGroup.get(group) || []), index]);
          });
          const present = [...byGroup.entries()].filter(([, indexes]) => indexes.length >= 2);
          if (present.length < 2) throw new RunnerUserError("接触矩阵分组后每组至少需要 2 个样本。");
          const [a, ai] = present[0];
          const [b, bi] = present[1];
          const body = matrix.rowIds.map((id, row) => {
            const va = ai.map((j) => matrix.values[row][j]).filter((value) => Number.isFinite(value));
            const vb = bi.map((j) => matrix.values[row][j]).filter((value) => Number.isFinite(value));
            if (va.length < 2 || vb.length < 2) return null;
            const test = welchTTest(va, vb);
            const meanA = va.reduce((sum, value) => sum + value, 0) / va.length;
            const meanB = vb.reduce((sum, value) => sum + value, 0) / vb.length;
            return { id, meanA, meanB, statistic: test.t, p: test.p };
          }).filter((row): row is { id: string; meanA: number; meanB: number; statistic: number; p: number } => row !== null);
          if (!body.length) throw new RunnerUserError("没有可比较的接触 bin。");
          const padj = benjaminiHochberg(body.map((row) => row.p));
          outputs.push({
            id: "hic.diff",
            filename: "contact_diff.tsv",
            kind: "table",
            contents: tsv(
              ["bin", a, b, "statistic", "pvalue", "padj"],
              body.map((row, index) => [row.id, fmt(row.meanA), fmt(row.meanB), fmt(row.statistic), row.p.toExponential(3), padj[index].toExponential(3)]),
            ),
          });
          notes.push(`${b} 相对 ${a}，比较了 ${body.length} 个 bin。`);
        } else {
          notes.push(`接触矩阵 ${matrix.rowIds.length} 个 bin、${matrix.colIds.length} 个样本。未提供分组，因此没有差异表。`);
        }
      }
    }
    if (tadFile) {
      const table = parseTable(tadFile[1]);
      const chromI = headerIndex(table.header, ["chrom", "chr"]);
      const startI = headerIndex(table.header, ["start"]);
      const endI = headerIndex(table.header, ["end"]);
      const sampleI = headerIndex(table.header, ["sample"]);
      if (chromI < 0 || startI < 0 || endI < 0) throw new RunnerUserError("TAD 表需要 chrom、start、end。");
      const bySample = new Map<string, { chrom: string; start: number; end: number }[]>();
      for (const row of table.rows) {
        const start = Number(row[startI]);
        const end = Number(row[endI]);
        if (!row[chromI] || !Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
        const sample = sampleI >= 0 && row[sampleI] ? row[sampleI] : "all";
        bySample.set(sample, [...(bySample.get(sample) || []), { chrom: row[chromI], start, end }]);
      }
      if (!bySample.size) throw new RunnerUserError("TAD 表里没有可读区间。");
      outputs.push({
        id: "hic.tads",
        filename: "tad_summary.tsv",
        kind: "table",
        contents: tsv(
          ["sample", "n_tads", "median_bp"],
          [...bySample.entries()].map(([sample, tads]) => {
            const lengths = tads.map((tad) => tad.end - tad.start).sort((a, b) => a - b);
            return [sample, tads.length, lengths[Math.floor(lengths.length / 2)] ?? 0];
          }),
        ),
      });
      const samples = [...bySample.keys()];
      if (samples.length >= 2) {
        const rows: (string | number)[][] = [];
        for (let i = 0; i < samples.length; i++) {
          for (let j = i + 1; j < samples.length; j++) {
            const a = bySample.get(samples[i]) || [];
            const b = bySample.get(samples[j]) || [];
            let overlap = 0;
            for (const left of a) for (const right of b) overlap += overlapBp(left, right);
            const lenA = a.reduce((sum, tad) => sum + tad.end - tad.start, 0);
            const lenB = b.reduce((sum, tad) => sum + tad.end - tad.start, 0);
            const union = lenA + lenB - overlap;
            rows.push([samples[i], samples[j], overlap, union > 0 ? (overlap / union).toFixed(4) : "0.0000"]);
          }
        }
        outputs.push({
          id: "hic.tad_overlap",
          filename: "tad_overlap.tsv",
          kind: "table",
          contents: tsv(["sample_a", "sample_b", "overlap_bp", "jaccard"], rows),
        });
      }
      notes.push(`TAD ${[...bySample.values()].reduce((sum, tads) => sum + tads.length, 0)} 个区间。`);
    }
    ctx.log(`[hic] ${notes.join(" ")}`);
    return {
      logs: [],
      summary: notes.join(""),
      method: "接触矩阵按样本求总和；有两组且每组至少两个样本时，对每个 bin 做 Welch t 检验和 BH 校正。TAD 表汇总条数和中位长度，并计算样本间区间重叠。",
      limitations: "不比对 FASTQ，不跑 Juicer、HiC-Pro 或 distiller。上传原始测序文件时作业失败。接触表和 TAD 必须已经由上游导出。",
      outputs,
    };
  },
};

export const scatacRunner: RealRunner = {
  pipelineId: "scatac-multiome-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "已汇总 peak×细胞表的开放度统计" }],
  demoFiles: [{ src: "data/demo/skus/scatac-multiome-v1/accessibility.tsv", dest: "accessibility.tsv" }],
  async run(ctx): Promise<RunnerSuccess> {
    refuseMethod(
      "scatac-multiome-v1",
      ctx.params,
      ["", "table", "counts"],
      {
        cellranger: "Cell Ranger ARC 是 x86，天河不跑。",
        "cellranger-arc": "Cell Ranger ARC 是 x86，天河不跑。",
        arc: "Cell Ranger ARC 未安装。",
        macs2: "不在单细胞峰上调用 MACS2。",
        signac: "Signac 需要 R，本脚本不调用 R。",
        fragments: "不解析 fragments 文件。",
      },
    );
    assertNoRawReads(ctx.inputs, "scATAC 拒绝 FASTQ。请上传已汇总的 peak×细胞计数，不跑 Cell Ranger ARC。");
    for (const name of ctx.inputs.keys()) {
      if (name.toLowerCase().includes("fragment")) {
        throw new RunnerUserError("scATAC 不解析 fragments，也不跑 Cell Ranger ARC。请上传已汇总的 peak×细胞计数。");
      }
    }
    const counts = requireInput(
      ctx.inputs,
      ["accessibility.tsv", "peak_matrix.tsv", "counts.tsv"],
      "scATAC 需要已汇总的 peak×细胞计数。不解析 fragments，也不跑 Cell Ranger ARC 或 MACS2。",
    );
    const matrix = readMatrix(counts.text);
    const peaks = matrix.rowIds.map((peak, row) => {
      const values = matrix.values[row];
      const open = values.filter((value) => value > 0).length;
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      return [peak, open, fmt(mean)];
    });
    const cells = matrix.colIds.map((cell, col) => {
      const values = matrix.values.map((row) => row[col]);
      const open = values.filter((value) => value > 0).length;
      const total = values.reduce((sum, value) => sum + value, 0);
      return [cell, open, fmt(total, 0)];
    });
    ctx.log(`[scatac] peaks=${matrix.rowIds.length} cells=${matrix.colIds.length}`);
    return {
      logs: [],
      summary: `汇总 ${matrix.rowIds.length} 个已定量 peak、${matrix.colIds.length} 个细胞。开放定义为计数大于 0。`,
      method: "对已汇总的 peak×细胞表计算每个 peak 的开放细胞数和平均计数，以及每个细胞的开放 peak 数和总计数。",
      limitations: "不跑 Cell Ranger ARC、MACS2 或 Signac，也不解析 fragments / FASTQ。请求这些工具时作业失败。这不是基因活性或 peak-to-gene 连接。",
      outputs: [
        {
          id: "scatac.peaks",
          filename: "peak_summary.tsv",
          kind: "table",
          contents: tsv(["peak", "cells_open", "mean"], peaks),
        },
        {
          id: "scatac.cells",
          filename: "cell_summary.tsv",
          kind: "table",
          contents: tsv(["cell", "peaks_open", "total"], cells),
        },
      ],
    };
  },
};
