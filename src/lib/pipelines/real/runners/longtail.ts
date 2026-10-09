import { benjaminiHochberg, mean, welchTTest } from "@/lib/pipelines/real/stats";
import { headerIndex, parseTable, readMatrix, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerContext } from "@/lib/pipelines/real/types";

const READ_NAME = /\.(fastq|fq|bam|cram|sam|fasta|fa|fna|vcf)(\.gz)?$/i;

function refuseSequencing(ctx: RunnerContext, message: string) {
  for (const name of ctx.inputs.keys()) {
    if (READ_NAME.test(name) || /fastq/i.test(name)) throw new RunnerUserError(message);
  }
}

function shannon(counts: number[]): number {
  const total = counts.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return 0;
  let entropy = 0;
  for (const count of counts) {
    if (count <= 0) continue;
    const p = count / total;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function simpson(counts: number[]): number {
  const total = counts.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return 0;
  const sumSq = counts.reduce((sum, count) => sum + (count / total) ** 2, 0);
  return 1 - sumSq;
}

function twoGroups(matrix: { colIds: string[] }, metaText: string, groupAliases: string[]) {
  const meta = parseTable(metaText);
  const si = headerIndex(meta.header, ["sample", "id"]);
  const gi = headerIndex(meta.header, groupAliases);
  if (si < 0 || gi < 0) throw new RunnerUserError("metadata 需要 sample 与 group（或 guide）列。");
  const groupOf = new Map(meta.rows.map((row) => [row[si], row[gi]]));
  const idx = matrix.colIds.map((id, i) => ({ id, i, g: groupOf.get(id) || "" })).filter((item) => item.g);
  const order: string[] = [];
  for (const item of idx) if (!order.includes(item.g)) order.push(item.g);
  const usable = order.filter((group) => idx.filter((item) => item.g === group).length >= 2);
  if (usable.length < 2) throw new RunnerUserError("至少需要两个分组，且每组至少 2 个样本。");
  return { idx, groups: usable };
}

function log2p1(values: number[]): number[] {
  return values.map((value) => Math.log2(value + 1));
}

export const repertoireRunner: RealRunner = {
  pipelineId: "tcr-bcr-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "克隆型频率、Shannon 与 Simpson" }],
  demoFiles: [{ src: "data/demo/skus/tcr-bcr-v1/clones.tsv", dest: "clones.tsv" }],
  async run(ctx) {
    refuseSequencing(ctx, "TCR/BCR 只接受已导出的克隆型表。FASTQ / BAM / 组装不在本 SKU，MiXCR 未接通。");
    const src = requireInput(ctx.inputs, ["clones.tsv", "clonotypes.tsv", "repertoire.tsv"], "需要克隆型表（sample, clone, count）。");
    const table = parseTable(src.text);
    if (table.rows.length > 20_000) throw new RunnerUserError(`克隆型 ${table.rows.length} 行，进程内上限 20000。`);
    const si = headerIndex(table.header, ["sample", "id"]);
    const ci = headerIndex(table.header, ["clone", "cdr3", "clonotype"]);
    const ni = headerIndex(table.header, ["count", "reads", "frequency", "n"]);
    if (si < 0 || ci < 0 || ni < 0) throw new RunnerUserError("克隆型表需要 sample、clone、count 列。");
    const bySample = new Map<string, Map<string, number>>();
    for (const row of table.rows) {
      const count = Number(row[ni]);
      if (!row[si] || !row[ci] || !Number.isFinite(count) || count < 0) continue;
      const clones = bySample.get(row[si]) ?? new Map<string, number>();
      clones.set(row[ci], (clones.get(row[ci]) || 0) + count);
      bySample.set(row[si], clones);
    }
    if (bySample.size < 1) throw new RunnerUserError("没有可用的克隆型计数。");
    const rows = [...bySample.entries()].map(([sample, clones]) => {
      const counts = [...clones.values()];
      const total = counts.reduce((sum, value) => sum + value, 0);
      const top = [...clones.entries()].sort((a, b) => b[1] - a[1])[0];
      return [sample, String(clones.size), String(total), top[0], (top[1] / total).toFixed(4), shannon(counts).toFixed(4), simpson(counts).toFixed(4)];
    });
    ctx.log(`[tcr] samples=${rows.length} clones=${table.rows.length}`);
    return {
      logs: [],
      summary: `${rows.length} 个样本的克隆型频率已汇总。优势克隆包括 ${rows.map((row) => `${row[0]}:${row[3]}`).join("、")}。`,
      method: "按样本把克隆计数加总，计算占比、Shannon（log2）和 Simpson。",
      limitations: "不是 MiXCR、TRUST4 或 V(D)J 组装。不翻译 CDR3，不接受 FASTQ。超过 20000 行会拒绝。",
      outputs: [{ id: "tcr.diversity", filename: "diversity.tsv", kind: "table", contents: tsv(["sample", "n_clones", "total", "top_clone", "top_fraction", "shannon", "simpson"], rows) }],
    };
  },
};

export const metagenomeRunner: RealRunner = {
  pipelineId: "metagenome-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "丰度表的相对丰度与 Shannon" }],
  demoFiles: [{ src: "data/demo/skus/metagenome-v1/abundance.tsv", dest: "abundance.tsv" }],
  async run(ctx) {
    refuseSequencing(ctx, "宏基因组这里只接受物种丰度表。FASTQ 组装、Kraken 和 HUMAnN 未接通。");
    const src = requireInput(ctx.inputs, ["abundance.tsv", "taxa.tsv", "otu.tsv"], "需要物种丰度表（taxon × 样本）。");
    const matrix = readMatrix(src.text);
    if (matrix.rowIds.length > 20_000 || matrix.colIds.length > 200) {
      throw new RunnerUserError(`丰度表 ${matrix.rowIds.length} × ${matrix.colIds.length}，进程内上限 20000 个分类单元 × 200 个样本。`);
    }
    const totals = matrix.colIds.map((_, j) => matrix.values.reduce((sum, row) => sum + Math.max(0, row[j]), 0) || 1);
    const relative = matrix.rowIds.flatMap((taxon, i) =>
      matrix.colIds.map((sample, j) => [taxon, sample, (Math.max(0, matrix.values[i][j]) / totals[j]).toFixed(6)]),
    );
    const diversity = matrix.colIds.map((sample, j) => {
      const counts = matrix.values.map((row) => Math.max(0, row[j]));
      let topI = 0;
      for (let i = 1; i < counts.length; i++) if (counts[i] > counts[topI]) topI = i;
      return [sample, shannon(counts).toFixed(4), matrix.rowIds[topI], (counts[topI] / totals[j]).toFixed(4)];
    });
    ctx.log(`[metagenome] taxa=${matrix.rowIds.length} samples=${matrix.colIds.length}`);
    return {
      logs: [],
      summary: `${matrix.colIds.length} 个样本、${matrix.rowIds.length} 个分类单元。优势类群：${diversity.map((row) => `${row[0]}=${row[2]}`).join("、")}。`,
      method: "把每个样本的非负丰度归一成相对丰度，再计算 Shannon（log2）和最高占比类群。",
      limitations: "不是 Kraken、MetaPhlAn、HUMAnN 或组装。功能注释和 FASTQ 都会被拒绝。",
      outputs: [
        { id: "metagenome.relative", filename: "relative.tsv", kind: "table", contents: tsv(["taxon", "sample", "relative"], relative) },
        { id: "metagenome.diversity", filename: "diversity.tsv", kind: "table", contents: tsv(["sample", "shannon", "top_taxon", "top_fraction"], diversity) },
      ],
    };
  },
};

export const tumorMutRunner: RealRunner = {
  pipelineId: "tumor-mut-pack-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "已给出突变表的类型、基因和样本计数" }],
  demoFiles: [{ src: "data/demo/skus/tumor-mut-pack-v1/mutations.tsv", dest: "mutations.tsv" }],
  async run(ctx) {
    refuseSequencing(ctx, "肿瘤突变套餐只汇总已经给出的突变表。不从 FASTQ/BAM 呼叫变异，也不做用药注释。已呼叫 VCF 请提交 wgs-v1 或 wes-v1。");
    const src = requireInput(ctx.inputs, ["mutations.tsv", "maf.tsv", "variants.tsv"], "需要突变表（sample, gene, class）。");
    const table = parseTable(src.text);
    if (table.rows.length > 20_000) throw new RunnerUserError(`突变 ${table.rows.length} 行，进程内上限 20000。`);
    const si = headerIndex(table.header, ["sample", "tumor", "id"]);
    const gi = headerIndex(table.header, ["gene", "hugo", "symbol"]);
    const ci = headerIndex(table.header, ["class", "variant_class", "consequence", "type"]);
    if (si < 0 || gi < 0 || ci < 0) throw new RunnerUserError("突变表需要 sample、gene、class 列。");
    const byClass = new Map<string, number>();
    const byGene = new Map<string, number>();
    const bySample = new Map<string, number>();
    let used = 0;
    for (const row of table.rows) {
      if (!row[si] || !row[gi] || !row[ci]) continue;
      used += 1;
      byClass.set(row[ci], (byClass.get(row[ci]) || 0) + 1);
      byGene.set(row[gi], (byGene.get(row[gi]) || 0) + 1);
      bySample.set(row[si], (bySample.get(row[si]) || 0) + 1);
    }
    if (used < 1) throw new RunnerUserError("突变表没有完整的 sample/gene/class 行。");
    const geneRows = [...byGene.entries()].sort((a, b) => b[1] - a[1]).map(([gene, count]) => [gene, String(count)]);
    ctx.log(`[tumor-mut] rows=${used} genes=${byGene.size}`);
    return {
      logs: [],
      summary: `汇总 ${used} 条突变、${byGene.size} 个基因、${bySample.size} 个样本。出现最多的基因是 ${geneRows[0]?.[0] || "无"}。`,
      method: "按 class、gene、sample 计数。不重新比对，不查药物知识库。",
      limitations: "不是 Mutect、VEP 或 OncoKB。不从 FASTQ/BAM 呼叫变异，不给用药建议。已呼叫 VCF 请提交 wgs-v1 或 wes-v1。超过 20000 行会拒绝。",
      outputs: [
        { id: "tumor.class", filename: "by_class.tsv", kind: "table", contents: tsv(["class", "n"], [...byClass.entries()].map(([name, count]) => [name, String(count)])) },
        { id: "tumor.gene", filename: "by_gene.tsv", kind: "table", contents: tsv(["gene", "n"], geneRows) },
        { id: "tumor.sample", filename: "by_sample.tsv", kind: "table", contents: tsv(["sample", "n"], [...bySample.entries()].map(([name, count]) => [name, String(count)])) },
      ],
    };
  },
};

export const bacterialRunner: RealRunner = {
  pipelineId: "bacterial-genome-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "生长曲线倍增时间或菌落计数比较" }],
  demoFiles: [{ src: "data/demo/skus/bacterial-genome-v1/growth.tsv", dest: "growth.tsv" }],
  async run(ctx) {
    refuseSequencing(ctx, "细菌基因组注释、组装和 FASTQ 未接通。这里只接受生长曲线或菌落计数表。");
    const growth = ctx.inputs.get("growth.tsv") || ctx.inputs.get("od.tsv");
    if (growth) {
      const table = parseTable(growth);
      if (table.rows.length > 20_000) throw new RunnerUserError(`生长曲线 ${table.rows.length} 行，上限 20000。`);
      const si = headerIndex(table.header, ["sample", "culture", "id"]);
      const ti = headerIndex(table.header, ["time_h", "time", "hour"]);
      const oi = headerIndex(table.header, ["od", "od600", "value"]);
      if (si < 0 || ti < 0 || oi < 0) throw new RunnerUserError("growth.tsv 需要 sample、time_h、od 列。");
      const series = new Map<string, { t: number; od: number }[]>();
      for (const row of table.rows) {
        const t = Number(row[ti]);
        const od = Number(row[oi]);
        if (!row[si] || !Number.isFinite(t) || !Number.isFinite(od) || od <= 0) continue;
        const points = series.get(row[si]) ?? [];
        points.push({ t, od });
        series.set(row[si], points);
      }
      const rows: string[][] = [];
      for (const [sample, points] of series) {
        if (points.length < 3) continue;
        points.sort((a, b) => a.t - b.t);
        const xs = points.map((point) => point.t);
        const ys = points.map((point) => Math.log2(point.od));
        const mx = mean(xs);
        const my = mean(ys);
        let num = 0;
        let den = 0;
        for (let i = 0; i < xs.length; i++) {
          num += (xs[i] - mx) * (ys[i] - my);
          den += (xs[i] - mx) ** 2;
        }
        const slope = den > 0 ? num / den : 0;
        const doubling = slope > 0 ? (1 / slope).toFixed(4) : "";
        rows.push([sample, doubling, String(points.length)]);
      }
      if (!rows.length) throw new RunnerUserError("每个培养至少需要 3 个 OD>0 的时间点。");
      ctx.log(`[bacterial] cultures=${rows.length}`);
      return {
        logs: [],
        summary: `${rows.length} 条生长曲线已拟合倍增时间（小时）。`,
        method: "对 log2(OD) 对时间做线性回归。倍增时间是斜率的倒数。",
        limitations: "不是基因组注释、Prokka 或组装。FASTA / FASTQ 会被拒绝。不估计生物膜或菌落形态。",
        outputs: [{ id: "bacterial.growth", filename: "growth_fit.tsv", kind: "table", contents: tsv(["sample", "doubling_h", "n"], rows) }],
      };
    }
    const colonies = requireInput(ctx.inputs, ["colonies.tsv", "counts.tsv"], "需要 growth.tsv（sample, time_h, od）或 colonies.tsv（group, count）。");
    const table = parseTable(colonies.text);
    const gi = headerIndex(table.header, ["group", "condition", "sample"]);
    const ci = headerIndex(table.header, ["count", "cfu", "value"]);
    if (gi < 0 || ci < 0) throw new RunnerUserError("colonies.tsv 需要 group 与 count 列。");
    const groups: Record<string, number[]> = {};
    for (const row of table.rows) {
      const value = Number(row[ci]);
      if (!row[gi] || !Number.isFinite(value)) continue;
      (groups[row[gi]] ??= []).push(value);
    }
    const names = Object.keys(groups).filter((name) => groups[name].length >= 2);
    if (names.length < 2) throw new RunnerUserError("菌落计数至少需要两组、每组 2 个数值。");
    const test = welchTTest(groups[names[1]], groups[names[0]]);
    ctx.log(`[bacterial] colonies ${names[0]} vs ${names[1]}`);
    return {
      logs: [],
      summary: `菌落计数 ${names[1]} 相对 ${names[0]}，差值 ${test.diff.toFixed(3)}，p=${test.p.toExponential(2)}。`,
      method: "两组菌落计数做 Welch t 检验。",
      limitations: "不是基因组注释或组装。FASTQ 会被拒绝。",
      outputs: [{ id: "bacterial.colonies", filename: "colonies.tsv", kind: "table", contents: tsv(["group_a", "group_b", "diff", "pvalue"], [[names[0], names[1], test.diff.toFixed(4), test.p.toExponential(3)]]) }],
    };
  },
};

export const cellFreeRunner: RealRunner = {
  pipelineId: "cell-free-tx-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "无细胞表达产量的分组比较" }],
  demoFiles: [{ src: "data/demo/skus/cell-free-tx-v1/yields.tsv", dest: "yields.tsv" }],
  async run(ctx) {
    refuseSequencing(ctx, "无细胞表达只比较产量表。不做序列设计、密码子优化或反应仿真。");
    const src = requireInput(ctx.inputs, ["yields.tsv", "expression.tsv", "table.tsv"], "需要产量表（condition, yield）。");
    const table = parseTable(src.text);
    if (table.rows.length > 20_000) throw new RunnerUserError(`产量表 ${table.rows.length} 行，上限 20000。`);
    const ci = headerIndex(table.header, ["condition", "group", "sample"]);
    const yi = headerIndex(table.header, ["yield", "value", "ug", "rlu"]);
    if (ci < 0 || yi < 0) throw new RunnerUserError("产量表需要 condition 与 yield 列。");
    const groups: Record<string, number[]> = {};
    for (const row of table.rows) {
      const value = Number(row[yi]);
      if (!row[ci] || !Number.isFinite(value)) continue;
      (groups[row[ci]] ??= []).push(value);
    }
    const names = Object.keys(groups).filter((name) => groups[name].length >= 2);
    if (names.length < 2) throw new RunnerUserError("至少两个条件，每个条件至少 2 个产量。");
    const test = welchTTest(groups[names[1]], groups[names[0]]);
    ctx.log(`[cell-free] ${names[0]} vs ${names[1]} p=${test.p.toExponential(2)}`);
    return {
      logs: [],
      summary: `${names[1]} 相对 ${names[0]} 的产量差 ${test.diff.toFixed(3)}，p=${test.p.toExponential(2)}。`,
      method: "两个条件的产量做 Welch t 检验。先出现的条件作为对照。",
      limitations: "不是序列设计、SBOL 或 ODE。FASTA / FASTQ 会被拒绝。只有前两个重复数够的条件参加比较。",
      outputs: [{ id: "cellfree.welch", filename: "yields.tsv", kind: "table", contents: tsv(["condition_a", "condition_b", "diff", "pvalue"], [[names[0], names[1], test.diff.toFixed(4), test.p.toExponential(3)]]) }],
    };
  },
};

function matrixDeg(
  matrix: { rowIds: string[]; values: number[][] },
  idx: { i: number; g: string }[],
  control: string,
  treat: string,
  transform: "log2p1" | "identity",
) {
  const ai = idx.filter((item) => item.g === control).map((item) => item.i);
  const bi = idx.filter((item) => item.g === treat).map((item) => item.i);
  const rows = matrix.rowIds.map((id, r) => {
    const rawA = ai.map((j) => matrix.values[r][j]);
    const rawB = bi.map((j) => matrix.values[r][j]);
    const a = transform === "log2p1" ? log2p1(rawA) : rawA;
    const b = transform === "log2p1" ? log2p1(rawB) : rawB;
    const test = welchTTest(b, a);
    return { id, effect: test.diff, p: test.p };
  });
  const padj = benjaminiHochberg(rows.map((row) => row.p));
  return rows.map((row, i) => ({ ...row, padj: padj[i] })).sort((a, b) => a.padj - b.padj);
}

const CONTROL_GUIDES = new Set(["non-targeting", "nontargeting", "non_targeting", "control", "nt", "ctrl"]);

export const perturbRunner: RealRunner = {
  pipelineId: "perturb-seq-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "guide 相对 non-targeting 的表达差异；正式数据走天河" }],
  demoFiles: [
    { src: "data/demo/skus/perturb-seq-v1/counts.tsv", dest: "counts.tsv" },
    { src: "data/demo/skus/perturb-seq-v1/metadata.tsv", dest: "metadata.tsv" },
  ],
  async run(ctx) {
    refuseSequencing(ctx, "Perturb-seq 只接受带 guide 标签的表达矩阵。FASTQ / BAM 和 Cell Ranger 未接通。");
    const counts = requireInput(ctx.inputs, ["counts.tsv", "expression.tsv"], "需要基因 × 样本表达矩阵和 metadata。");
    const meta = requireInput(ctx.inputs, ["metadata.tsv", "meta.tsv"], "请同时上传 metadata.tsv（sample, guide）。");
    const matrix = readMatrix(counts.text);
    const { idx, groups } = twoGroups(matrix, meta.text, ["guide", "perturbation", "group", "condition"]);
    const control = groups.find((group) => CONTROL_GUIDES.has(group.toLowerCase())) || groups[0];
    const guides = groups.filter((group) => group !== control);
    if (guides.length > 64) throw new RunnerUserError(`guide ${guides.length} 个，上限 64。请拆开再提交。`);
    const body: string[][] = [];
    for (const guide of guides) {
      const ranked = matrixDeg(matrix, idx, control, guide, "log2p1");
      for (const row of ranked) body.push([row.id, guide, row.effect.toFixed(4), row.p.toExponential(3), row.padj.toExponential(3)]);
    }
    ctx.log(`[perturb] genes=${matrix.rowIds.length} guides=${guides.length} control=${control}`);
    return {
      logs: [],
      summary: `对照 ${control}，比较 ${guides.length} 个 guide，基因 ${matrix.rowIds.length} 个。`,
      method: "每个 guide 对对照做 log2(x+1) 后的 Welch t 检验，并在该 guide 内做 Benjamini–Hochberg。",
      limitations: "不是 Cell Ranger、guide 捕获或全基因组脱靶。FASTQ 会被拒绝。对照名优先识别 non-targeting / control / nt。生产机只复算小矩阵。",
      outputs: [{ id: "perturb.deg", filename: "perturb_deg.tsv", kind: "table", contents: tsv(["gene", "guide", "log2FC", "pvalue", "padj"], body) }],
    };
  },
};
