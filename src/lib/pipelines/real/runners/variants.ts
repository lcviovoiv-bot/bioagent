import { requestedMethod } from "@/lib/pipelines/real/methods";
import { tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerContext } from "@/lib/pipelines/real/types";

const MAX_RECORDS = 20_000;
const BASE = /^[ACGTN]+$/;
const READ_OR_ALIGN = /\.(fastq|fq|bam|cram|sam|ubam)(\.gz)?$/i;

const ALLOWED = new Set(["", "vcf", "summary", "qc"]);

/** Callers that are not wired. Naming one fails the job; it does not emit sites. */
export const VARIANT_CALLER_BLOCKED: Record<string, string> = {
  bwa: "BWA 未接入。",
  "bwa-mem": "BWA-MEM 未接入。",
  bwamem: "BWA-MEM 未接入。",
  gatk: "GATK 未接入。",
  haplotypecaller: "HaplotypeCaller 未接入。",
  mutect: "Mutect2 未接入。",
  mutect2: "Mutect2 未接入。",
  bcftools: "bcftools 未接入。",
  samtools: "samtools 未接入本步骤。",
  deepvariant: "DeepVariant 未接入。",
  strelka: "Strelka 未接入。",
  freebayes: "FreeBayes 未接入。",
  sentieon: "Sentieon 未接入。",
  dragen: "DRAGEN 未接入。",
  clair3: "Clair3 未接入。",
  "gatk-haplotypecaller": "HaplotypeCaller 未接入。",
};

export type VariantQc = {
  nRecords: number;
  nSnv: number;
  nIndel: number;
  nSymbolic: number;
  nPass: number;
  nTs: number;
  nTv: number;
  titv: string;
  nOnTarget: string;
  onTargetFraction: string;
};

type Interval = { chrom: string; start: number; end: number };

export function refuseVariantCaller(pipelineId: string, params: Record<string, unknown>): void {
  const method = requestedMethod(params).replace(/[\s_]+/g, "-");
  if (!method) return;
  if (VARIANT_CALLER_BLOCKED[method] || !ALLOWED.has(method)) {
    const reason = VARIANT_CALLER_BLOCKED[method] || "该工具不在本步骤中。";
    throw new RunnerUserError(`${pipelineId} 请求了 ${method}，但工具缺失。${reason}作业失败，不返回占位结果。`);
  }
}

export function refuseAlignmentInputs(pipelineId: string, names: Iterable<string>): void {
  for (const name of names) {
    if (READ_OR_ALIGN.test(name) || /fastq/i.test(name)) {
      throw new RunnerUserError(
        `${pipelineId} 只汇总已呼叫的 VCF。目录里有 ${name}。本进程不跑 BWA、GATK、bcftools；那些步骤在天河 run_task.sh，这里不返回占位位点。`,
      );
    }
  }
}

function colIndex(header: string[], names: string[]): number {
  const folded = header.map((cell) => cell.trim().toLowerCase());
  for (const name of names) {
    const index = folded.indexOf(name);
    if (index >= 0) return index;
  }
  return -1;
}

function parseBed(text: string): Interval[] {
  const intervals: Interval[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("track") || trimmed.startsWith("browser")) continue;
    const parts = trimmed.split(/\t/);
    const start = Number(parts[1]);
    const end = Number(parts[2]);
    if (!parts[0] || !Number.isInteger(start) || !Number.isInteger(end) || end <= start) continue;
    intervals.push({ chrom: parts[0], start, end });
  }
  return intervals;
}

function onTarget(chrom: string, pos: number, intervals: Interval[]): boolean {
  return intervals.some((interval) => interval.chrom === chrom && interval.start < pos && pos <= interval.end);
}

function isTransition(ref: string, alt: string): boolean {
  const pair = `${ref}${alt}`.toUpperCase();
  return pair === "AG" || pair === "GA" || pair === "CT" || pair === "TC";
}

type RecordKind = "snv" | "indel" | "symbolic";

function kindOf(ref: string, alt: string): RecordKind {
  const primary = alt.split(",")[0] ?? "";
  if (!ref || !primary || primary === "." || primary === "*" || primary.startsWith("<") || ref.startsWith("<")) return "symbolic";
  const r = ref.toUpperCase();
  const a = primary.toUpperCase();
  if (!BASE.test(r) || !BASE.test(a)) return "symbolic";
  if (r.length === 1 && a.length === 1) return "snv";
  return "indel";
}

function parseVcf(text: string, bed: Interval[]): VariantQc {
  const lines = text.split(/\r?\n/);
  const headerLine = lines.find((line) => line.startsWith("#CHROM"));
  if (!headerLine) throw new RunnerUserError("VCF 缺少 #CHROM 表头。不会用 BWA/GATK/bcftools 补呼叫。");
  const header = headerLine.replace(/^#/, "").split("\t");
  const chromI = colIndex(header, ["chrom"]);
  const posI = colIndex(header, ["pos"]);
  const refI = colIndex(header, ["ref"]);
  const altI = colIndex(header, ["alt"]);
  const filterI = colIndex(header, ["filter"]);
  if (chromI < 0 || posI < 0 || refI < 0 || altI < 0) {
    throw new RunnerUserError("VCF 需要 CHROM、POS、REF、ALT。这不是变异呼叫。");
  }
  let nRecords = 0;
  let nSnv = 0;
  let nIndel = 0;
  let nSymbolic = 0;
  let nPass = 0;
  let nTs = 0;
  let nTv = 0;
  let nOn = 0;
  for (const line of lines) {
    if (!line.trim() || line.startsWith("#")) continue;
    const cells = line.split("\t");
    const chrom = cells[chromI] ?? "";
    const pos = Number(cells[posI]);
    const ref = cells[refI] ?? "";
    const alt = cells[altI] ?? "";
    if (!chrom || !Number.isInteger(pos) || pos < 1 || !ref || !alt) continue;
    nRecords += 1;
    if (nRecords > MAX_RECORDS) {
      throw new RunnerUserError(`VCF 超过 ${MAX_RECORDS} 条。请拆开后再提交。本步骤不呼叫变异。`);
    }
    const filter = filterI >= 0 ? cells[filterI] || "." : ".";
    if (filter === "PASS" || filter === ".") nPass += 1;
    const kind = kindOf(ref, alt);
    if (kind === "snv") {
      nSnv += 1;
      const primary = (alt.split(",")[0] ?? "").toUpperCase();
      if (isTransition(ref, primary)) nTs += 1;
      else nTv += 1;
    } else if (kind === "indel") nIndel += 1;
    else nSymbolic += 1;
    if (bed.length && onTarget(chrom, pos, bed)) nOn += 1;
  }
  if (!nRecords) throw new RunnerUserError("VCF 里没有可用的变异记录。不会用 BWA/GATK/bcftools 补呼叫。");
  const titv = nTv === 0 ? "NA" : (nTs / nTv).toFixed(4);
  const nOnTarget = bed.length ? String(nOn) : "NA";
  const onTargetFraction = bed.length ? (nOn / nRecords).toFixed(4) : "NA";
  return { nRecords, nSnv, nIndel, nSymbolic, nPass, nTs, nTv, titv, nOnTarget, onTargetFraction };
}

function namedText(inputs: Map<string, string>, names: string[]): { name: string; text: string } | undefined {
  for (const name of names) {
    const text = inputs.get(name);
    if (text) return { name, text };
  }
  return undefined;
}

function firstSuffix(inputs: Map<string, string>, suffix: string): { name: string; text: string } | undefined {
  const hits = [...inputs.keys()].filter((name) => name.toLowerCase().endsWith(suffix)).sort();
  if (!hits.length) return undefined;
  const name = hits[0];
  return { name, text: inputs.get(name) || "" };
}

export function summarizeCalledVcf(pipelineId: "wgs-v1" | "wes-v1", ctx: RunnerContext): VariantQc {
  refuseVariantCaller(pipelineId, ctx.params);
  refuseAlignmentInputs(pipelineId, ctx.inputs.keys());
  const vcfHits = [...ctx.inputs.keys()].filter((name) => name.toLowerCase().endsWith(".vcf"));
  if (vcfHits.length > 1) throw new RunnerUserError(`${pipelineId} 请只提交一个 VCF。不会把多份 VCF 合成呼叫结果。`);
  const vcf = namedText(ctx.inputs, ["variants.vcf", "calls.vcf"]) ?? firstSuffix(ctx.inputs, ".vcf");
  if (!vcf?.text) {
    throw new RunnerUserError(
      `${pipelineId} 需要已呼叫的 VCF。本进程不跑 BWA、GATK、bcftools，不会从 FASTQ 或 BAM 生成占位变异。`,
    );
  }
  const bed = namedText(ctx.inputs, ["targets.bed", "intervals.bed", "capture.bed"]) ?? firstSuffix(ctx.inputs, ".bed");
  const intervals = bed ? parseBed(bed.text) : [];
  if (bed && !intervals.length) throw new RunnerUserError("靶区 BED 没有可用区间。WES 的 on-target 需要 chrom、start、end。");
  return parseVcf(vcf.text, intervals);
}

function variantRunner(pipelineId: "wgs-v1" | "wes-v1", assay: "wgs" | "wes"): RealRunner {
  return {
    pipelineId,
    deps: [{ id: "node", kind: "node", required: true, purpose: "汇总已呼叫 VCF；比对和变异呼叫未接入" }],
    demoFiles:
      assay === "wes"
        ? [
            { src: "data/demo/skus/wes-v1/variants.vcf", dest: "variants.vcf" },
            { src: "data/demo/skus/wes-v1/targets.bed", dest: "targets.bed" },
          ]
        : [{ src: "data/demo/skus/wgs-v1/variants.vcf", dest: "variants.vcf" }],
    async run(ctx) {
      const qc = summarizeCalledVcf(pipelineId, ctx);
      const captured = qc.nOnTarget === "NA" ? "没有靶区 BED，不算 on-target" : `靶区内 ${qc.nOnTarget} 条（${qc.onTargetFraction}）`;
      ctx.log(`[${assay}] records=${qc.nRecords} snv=${qc.nSnv} indel=${qc.nIndel} titv=${qc.titv} on_target=${qc.nOnTarget}`);
      return {
        logs: [],
        summary: `${assay.toUpperCase()} VCF 共 ${qc.nRecords} 条：SNV ${qc.nSnv}、indel ${qc.nIndel}、符号等位基因 ${qc.nSymbolic}，PASS/. ${qc.nPass}，Ti/Tv ${qc.titv}。${captured}。`,
        method:
          "读取已有 VCF 的 CHROM/POS/REF/ALT/FILTER。单位点 REF/ALT 计为 SNV，长度不同且为碱基的计为 indel，其余计为符号等位基因。A↔G 与 C↔T 为转换。BED 为 0 起始半开区间，VCF 位点为 1 起始。多等位基因只取第一个 ALT。",
        limitations:
          "生产机只复算已呼叫的小 VCF。FASTQ/BAM 的 BWA-MEM、samtools 与 GATK（未点名且缺失时胚系才回退 bcftools）在天河 run_task.sh；本进程不呼叫。CRAM 会失败。不做法医鉴定，不判断人类遗传资源是否已完成申报，不给临床解读。gzip VCF 不在这里解压。正式数据走天河 yhbatch（scratch 为第 7 个参数，队列 ft_test）。",
        outputs: [
          {
            id: `${assay}.qc`,
            filename: "variant_qc.tsv",
            kind: "table",
            contents: tsv(
              ["assay", "n_records", "n_snv", "n_indel", "n_symbolic", "n_pass", "n_ts", "n_tv", "titv", "n_on_target", "on_target_fraction"],
              [[
                assay,
                qc.nRecords,
                qc.nSnv,
                qc.nIndel,
                qc.nSymbolic,
                qc.nPass,
                qc.nTs,
                qc.nTv,
                qc.titv,
                qc.nOnTarget,
                qc.onTargetFraction,
              ]],
            ),
          },
        ],
      };
    },
  };
}

export const wgsRunner = variantRunner("wgs-v1", "wgs");
export const wesRunner = variantRunner("wes-v1", "wes");
