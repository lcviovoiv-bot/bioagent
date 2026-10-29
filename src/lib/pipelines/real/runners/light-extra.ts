import { classifyEdits, fitCosinor, groupComparison, scanMotif } from "@/lib/analysis/assays";
import { StatisticalInputError } from "@/lib/analysis/stats";
import { parseFasta } from "@/lib/analysis/table";
import { headerIndex, parseTable, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerContext, type RunnerOutput, type RunnerSuccess } from "@/lib/pipelines/real/types";

function num(value: string | undefined): number {
  if (value == null || !value.trim()) return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function compareGroups(groups: Record<string, number[]>) {
  try {
    return groupComparison(groups);
  } catch (error) {
    if (error instanceof StatisticalInputError) throw new RunnerUserError(error.message);
    throw error;
  }
}

export const physiologyRunner: RealRunner = {
  pipelineId: "physiology-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "24 h 余弦节律与分组方差分析" }],
  demoFiles: [
    { src: "data/demo/skus/physiology-v1/rhythm.tsv", dest: "rhythm.tsv" },
    { src: "data/demo/skus/physiology-v1/groups.tsv", dest: "groups.tsv" },
  ],
  async run(ctx) {
    const rhythmText = ctx.inputs.get("rhythm.tsv");
    const groupsText = ctx.inputs.get("groups.tsv");
    if (!rhythmText && !groupsText) {
      throw new RunnerUserError("生理分析需要 rhythm.tsv（hour, value）或 groups.tsv（group, value）。");
    }
    const outputs: RunnerOutput[] = [];
    const notes: string[] = [];
    if (rhythmText) {
      const table = parseTable(rhythmText);
      const hi = headerIndex(table.header, ["hour", "time"]);
      const vi = headerIndex(table.header, ["value", "signal"]);
      if (hi < 0 || vi < 0) throw new RunnerUserError("rhythm.tsv 需要 hour 与 value 列。");
      const time = table.rows.map((row) => num(row[hi]));
      const value = table.rows.map((row) => num(row[vi]));
      if (time.some((n) => !Number.isFinite(n)) || value.some((n) => !Number.isFinite(n))) {
        throw new RunnerUserError("rhythm.tsv 的 hour 与 value 必须是数字。");
      }
      const fit = fitCosinor(time, value, 24);
      notes.push(`余弦节律（周期 24）R²=${fit.r2.toFixed(3)}，振幅 ${fit.amplitude.toFixed(3)}，中值 ${fit.mesor.toFixed(3)}。`);
      outputs.push({
        id: "physiology.cosinor",
        filename: "cosinor.tsv",
        kind: "table",
        contents: tsv(
          ["mesor", "amplitude", "phase", "r2", "period"],
          [[fit.mesor.toFixed(4), fit.amplitude.toFixed(4), fit.phase.toFixed(4), fit.r2.toFixed(4), "24"]],
        ),
      });
      ctx.log(`[physiology] cosinor r2=${fit.r2.toFixed(3)} n=${time.length}`);
    }
    if (groupsText) {
      const table = parseTable(groupsText);
      const gi = headerIndex(table.header, ["group"]);
      const vi = headerIndex(table.header, ["value", "signal"]);
      if (gi < 0 || vi < 0) throw new RunnerUserError("groups.tsv 需要 group 与 value 列。");
      const groups: Record<string, number[]> = Object.create(null);
      for (const [index, row] of table.rows.entries()) {
        const group = row[gi].trim();
        const value = num(row[vi]);
        if (!group || !Number.isFinite(value)) {
          throw new RunnerUserError(`groups.tsv 第 ${index + 2} 行需要非空 group 与有效数值 value；缺失观测不会被当作 0 或静默删除。`);
        }
        (groups[group] ??= []).push(value);
      }
      const cmp = compareGroups(groups);
      notes.push(`单因素方差分析 F=${cmp.anova.f.toFixed(2)}，p=${cmp.anova.p.toExponential(2)}。`);
      outputs.push({
        id: "physiology.anova",
        filename: "anova.tsv",
        kind: "table",
        contents: tsv(
          ["a", "b", "diff", "p", "padj"],
          cmp.pairs.map((pair) => [pair.a, pair.b, pair.diff.toFixed(4), pair.p.toExponential(3), pair.padj.toExponential(3)]),
        ),
      });
      ctx.log(`[physiology] groups=${Object.keys(groups).join("/")} anova_p=${cmp.anova.p.toExponential(2)}`);
    }
    outputs.push({
      id: "physiology.result",
      filename: "result.tsv",
      kind: "table",
      contents: tsv(["note"], notes.map((note) => [note])),
    });
    return {
      logs: [],
      summary: notes.join(" "),
      method: "节律用固定 24 h 周期的余弦回归（mesor、振幅、相位）。分组观测用单因素方差分析和 Welch 两两比较，Benjamini–Hochberg 校正。",
      limitations: "缺失或非数值观测会被拒绝，不会以 0 代替缺失；无法估计组内方差的比较也会明确拒绝。不是影像分割、血流动力学仿真或连续生理信号滤波。时间点超过上限会被拒绝，不会在生产机上扩成大矩阵。",
      outputs,
    };
  },
};

export const motifRunner: RealRunner = {
  pipelineId: "tf-motif-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "短序列上的 IUPAC motif 扫描" }],
  demoFiles: [
    { src: "data/demo/skus/tf-motif-v1/sequences.fasta", dest: "sequences.fasta" },
    { src: "data/demo/skus/tf-motif-v1/motifs.tsv", dest: "motifs.tsv" },
  ],
  async run(ctx) {
    const fasta = ctx.inputs.get("sequences.fasta") || ctx.inputs.get("sequences.fa");
    const motifs = ctx.inputs.get("motifs.tsv");
    if (!fasta || !motifs) throw new RunnerUserError("motif 扫描需要 sequences.fasta 和 motifs.tsv（name, iupac）。");
    const records = parseFasta(fasta);
    const total = records.reduce((sum, rec) => sum + rec.seq.length, 0);
    if (records.length > 500 || total > 200_000) {
      throw new RunnerUserError(
        `序列合计 ${total} bp、${records.length} 条，超过进程内上限（500 条或 200000 bp）。这不是全基因组 HOMER。`,
      );
    }
    const table = parseTable(motifs);
    const ni = headerIndex(table.header, ["name", "motif", "id"]);
    const mi = headerIndex(table.header, ["iupac", "pattern", "motif"]);
    if (ni < 0 || mi < 0) throw new RunnerUserError("motifs.tsv 需要 name 与 iupac 列。");
    if (table.rows.length > 32) throw new RunnerUserError("motif 超过 32 个。进程内只扫描短名单。");
    const hits: string[][] = [];
    for (const row of table.rows) {
      const pattern = row[mi] || "";
      if (pattern.length > 40) throw new RunnerUserError(`motif ${row[ni]} 长 ${pattern.length} bp，上限 40。`);
      for (const hit of scanMotif(records, pattern)) {
        hits.push([row[ni], hit.id, String(hit.pos), hit.strand, hit.match]);
      }
    }
    ctx.log(`[motif] sequences=${records.length} bp=${total} motifs=${table.rows.length} hits=${hits.length}`);
    return {
      logs: [],
      summary: `扫描 ${records.length} 条序列、${table.rows.length} 个 IUPAC motif，命中 ${hits.length} 处。`,
      method: "按 IUPAC 简并码在正链和反向互补链上做精确匹配。不是 PWM 打分，也不是 HOMER 全基因组富集。",
      limitations: "序列总长、条数和 motif 数都有硬上限。超过上限会直接拒绝，不会在 1.9 GB 生产机上扫基因组。",
      outputs: [
        {
          id: "motif.hits",
          filename: "hits.tsv",
          kind: "table",
          contents: tsv(["motif", "sequence", "pos", "strand", "match"], hits),
        },
      ],
    };
  },
};

export async function runCrisprEditAnalysis(ctx: RunnerContext): Promise<RunnerSuccess> {
    const refText = ctx.inputs.get("reference.fasta") || ctx.inputs.get("reference.fa");
    const clonesText = ctx.inputs.get("clones.tsv");
    if (!refText || !clonesText) throw new RunnerUserError("CRISPR 编辑分析需要 reference.fasta 和 clones.tsv（id, sequence）。");
    const ref = parseFasta(refText)[0];
    if (!ref) throw new RunnerUserError("reference.fasta 里没有序列。");
    if (ref.seq.length > 500) {
      throw new RunnerUserError(
        `参考序列 ${ref.seq.length} bp，超过进程内上限 500 bp。编辑距离的内存随长度平方增长，长扩增子不能在生产机上算。`,
      );
    }
    const table = parseTable(clonesText);
    const ii = headerIndex(table.header, ["id", "clone", "name"]);
    const si = headerIndex(table.header, ["sequence", "seq", "read"]);
    if (ii < 0 || si < 0) throw new RunnerUserError("clones.tsv 需要 id 与 sequence 列。");
    if (table.rows.length > 64) {
      throw new RunnerUserError(`克隆 ${table.rows.length} 条，进程内上限 64。`);
    }
    const clones = table.rows.map((row) => ({ id: row[ii], seq: row[si] || "" }));
    for (const clone of clones) {
      const length = clone.seq.replace(/[^ACGT]/gi, "").length;
      if (length > 500) {
        throw new RunnerUserError(`克隆 ${clone.id} 长 ${length} bp，超过 500 bp 上限。`);
      }
    }
    const calls = classifyEdits(ref.seq, clones);
    const counts = { unedited: 0, substitution: 0, indel: 0 };
    for (const call of calls) counts[call.kind] += 1;
    ctx.log(`[crispr] ref=${ref.seq.length} clones=${calls.length} unedited=${counts.unedited} indel=${counts.indel}`);
    return {
      logs: [],
      summary: `参考 ${ref.seq.length} bp，克隆 ${calls.length} 条：未编辑 ${counts.unedited}，替换 ${counts.substitution}，indel ${counts.indel}。`,
      method: "对每条克隆序列做编辑距离。长度相同且距离大于 0 记为替换，长度不同记为 indel。",
      limitations: "只接受不超过 500 bp 的参考和克隆，最多 64 条。不是全基因组脱靶，也不是 CRISPResso 的等位基因定量。",
      outputs: [
        {
          id: "crispr.edits",
          filename: "edits.tsv",
          kind: "table",
          contents: tsv(
            ["id", "kind", "distance"],
            calls.map((call) => [call.id, call.kind, String(call.distance)]),
          ),
        },
      ],
    };
}

export const crisprEditRunner: RealRunner = {
  pipelineId: "crispr-edit-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "短扩增子克隆的编辑距离分类" }],
  demoFiles: [
    { src: "data/demo/skus/crispr-edit-v1/reference.fasta", dest: "reference.fasta" },
    { src: "data/demo/skus/crispr-edit-v1/clones.tsv", dest: "clones.tsv" },
  ],
  run: runCrisprEditAnalysis,
};
