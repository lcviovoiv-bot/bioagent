import { readFile } from "fs/promises";
import { inflateRawSync } from "zlib";
import { join } from "path";
import { RunnerUserError, type RealRunner, type RunnerContext } from "@/lib/pipelines/real/types";
import { parseTable, tsv } from "@/lib/pipelines/real/tables";
import {
  bacterialTransformationProtocol,
  goldenGateAssemblyProtocol,
  oligoAnnealingProtocol,
  type Protocol,
} from "@/lib/pipelines/real/protocol-templates";

const PROTOCOL_INDEX = "data/protocols/index.tsv";
const CHI2_MEDIAN = 0.45493642311957266;
const GWAS_P = 5e-8;
const ASSEMBLY_READ = /\.(fastq|fq|fasta|fa|fna)(\.gz)?$/i;
const GENOTYPE_FILE = /\.(vcf(\.gz)?|bed|bim|fam|bgen)$/i;

function methodOf(params: Record<string, unknown>): string {
  return String(params.method ?? params.tool ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function refuseMethod(
  pipeline: string,
  params: Record<string, unknown>,
  allowed: Set<string>,
  blocked: Record<string, string>,
) {
  const method = methodOf(params);
  if (!method) return;
  if (blocked[method] || !allowed.has(method)) {
    const reason = blocked[method] || "该工具不在分析脚本中。";
    throw new RunnerUserError(`${pipeline} 请求了 ${method}，但工具缺失。${reason}作业失败，不返回占位结果。`);
  }
}

function exactCol(header: string[], names: string[]): number {
  const folded = header.map((cell) => cell.trim().toLowerCase().replace(/[\s_-]+/g, ""));
  for (const name of names) {
    const key = name.toLowerCase().replace(/[\s_-]+/g, "");
    const index = folded.indexOf(key);
    if (index >= 0) return index;
  }
  return -1;
}

function finite(value: string): number | null {
  if (!value || value === "." || value.toLowerCase() === "na") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function median(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Acklam's inverse normal, lower tail. Used when a summary table has p but not beta/se. */
function invNorm(p: number): number {
  if (!(p > 0 && p < 1)) return Number.NaN;
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1,
    2.506628277459239,
  ];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968,
    2.938163982698783,
  ];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  const tail = (q: number) => {
    const num = ((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5];
    const den = (((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1;
    return num / den;
  };
  if (p < plow) return tail(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - plow) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5;
  const r = q * q;
  const num = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q;
  const den = ((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1;
  return num / den;
}

function chi2FromP(p: number): number {
  const z = invNorm(1 - p / 2);
  return z * z;
}

function twoSidedP(z: number): number {
  const ax = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * ax);
  const tau =
    t *
    Math.exp(
      -ax * ax -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return Math.min(1, Math.max(0, ax >= 0 ? tau : 2 - tau));
}

function namedText(inputs: Map<string, string>, names: string[]): { name: string; text: string } | null {
  const entries = [...inputs.entries()];
  for (const wanted of names) {
    const hit = entries.find(([name]) => name.toLowerCase() === wanted.toLowerCase());
    if (hit) return { name: hit[0], text: hit[1] };
  }
  return null;
}

function namesEnding(inputs: Map<string, string>, suffixes: string[]): string[] {
  return [...inputs.keys()].filter((name) => suffixes.some((suffix) => name.toLowerCase().endsWith(suffix))).sort();
}

const LONGREAD_BLOCKED: Record<string, string> = {
  flye: "Flye 未接通。",
  canu: "Canu 未接通。",
  hifiasm: "hifiasm 未接通。",
  raven: "Raven 未接通。",
  wtdbg2: "wtdbg2 未接通。",
  shasta: "Shasta 未接通。",
  nextdenovo: "NextDenovo 未接通。",
  assembly: "de novo 组装未接通。",
  denovo: "de novo 组装未接通。",
  "de-novo": "de novo 组装未接通。",
  sniffles: "Sniffles 未接通。这里只汇总已有 SV 表，不从 BAM 呼叫结构变异。",
  cutesv: "cuteSV 未接通。",
  svim: "SVIM 未接通。",
  pbsv: "pbsv 未接通。",
  nanovar: "NanoVar 未接通。",
};

type AlignmentRow = { query: string; qlen: string; mapq: string; mapped: string; target: string; identity: string };

function summarizePaf(text: string): AlignmentRow[] {
  const rows: AlignmentRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const cells = line.split("\t");
    if (cells.length < 12) continue;
    if (/^(qname|query)$/i.test(cells[0])) continue;
    const qlen = finite(cells[1]);
    const target = cells[5] || "*";
    const nmatch = finite(cells[9]);
    const alen = finite(cells[10]);
    const mapq = finite(cells[11]);
    if (qlen === null || mapq === null) continue;
    const mapped = target !== "*" && alen !== null && alen > 0;
    const identity = mapped && nmatch !== null && alen > 0 ? (nmatch / alen).toFixed(4) : "";
    rows.push({
      query: cells[0],
      qlen: String(qlen),
      mapq: String(mapq),
      mapped: mapped ? "1" : "0",
      target: mapped ? target : "*",
      identity,
    });
    if (rows.length > 2_000_000) throw new RunnerUserError("PAF 超过 2000000 行。请拆开后再提交。");
  }
  if (!rows.length) throw new RunnerUserError("PAF 里没有 12 列的比对行。");
  return rows;
}

function readBgzf(raw: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let offset = 0;
  while (offset < raw.length) {
    if (raw.length - offset < 18) break;
    if (raw[offset] !== 0x1f || raw[offset + 1] !== 0x8b || raw[offset + 2] !== 8) {
      throw new RunnerUserError("BAM 不是 BGZF。不调用 samtools，也不做组装。");
    }
    if (raw[offset + 3] !== 4) throw new RunnerUserError("BAM 不是标准 BGZF。不调用 samtools。");
    const xlen = raw.readUInt16LE(offset + 10);
    let bsize: number | null = null;
    let extra = offset + 12;
    const extraEnd = extra + xlen;
    if (extraEnd > raw.length) throw new RunnerUserError("BAM 头不完整。");
    while (extra + 4 <= extraEnd) {
      const si1 = raw[extra];
      const si2 = raw[extra + 1];
      const slen = raw.readUInt16LE(extra + 2);
      if (si1 === 0x42 && si2 === 0x43 && slen === 2) bsize = raw.readUInt16LE(extra + 4);
      extra += 4 + slen;
    }
    if (bsize === null) throw new RunnerUserError("BAM 缺少 BGZF 的 BC 字段。不调用 samtools。");
    const blockLen = bsize + 1;
    const headerLen = 12 + xlen;
    const cdataLen = blockLen - headerLen - 8;
    if (cdataLen < 0 || offset + blockLen > raw.length) throw new RunnerUserError("BAM 块被截断。");
    chunks.push(inflateRawSync(raw.subarray(offset + headerLen, offset + headerLen + cdataLen)));
    offset += blockLen;
  }
  return Buffer.concat(chunks);
}

function summarizeBam(raw: Buffer): AlignmentRow[] {
  const payload = readBgzf(raw);
  if (payload.length < 8 || payload.subarray(0, 4).toString("ascii") !== "BAM\x01") {
    throw new RunnerUserError("解压后不是 BAM。不调用 samtools。");
  }
  const textLen = payload.readInt32LE(4);
  let pos = 8 + textLen;
  if (pos + 4 > payload.length) throw new RunnerUserError("BAM 头不完整。");
  const nRef = payload.readInt32LE(pos);
  pos += 4;
  const refs: string[] = [];
  for (let i = 0; i < nRef; i++) {
    if (pos + 4 > payload.length) throw new RunnerUserError("BAM 参考序列被截断。");
    const nameLen = payload.readInt32LE(pos);
    pos += 4;
    const name = payload.subarray(pos, pos + Math.max(0, nameLen)).toString("ascii").split("\0")[0];
    pos += nameLen + 4;
    refs.push(name);
  }
  const rows: AlignmentRow[] = [];
  while (pos + 4 <= payload.length) {
    const block = payload.readInt32LE(pos);
    pos += 4;
    if (block <= 0 || pos + block > payload.length) throw new RunnerUserError("BAM 记录不完整。");
    const rec = payload.subarray(pos, pos + block);
    pos += block;
    if (rec.length < 32) throw new RunnerUserError("BAM 记录短于固定字段。");
    const refId = rec.readInt32LE(0);
    const binMqNl = rec.readUInt32LE(8);
    const flagNc = rec.readUInt32LE(12);
    const lSeq = rec.readInt32LE(16);
    const mapq = (binMqNl >> 8) & 0xff;
    const lName = binMqNl & 0xff;
    const flag = flagNc >> 16;
    const qname = rec.subarray(32, 32 + lName).toString("ascii").split("\0")[0];
    const mapped = (flag & 0x4) === 0 && refId >= 0;
    const target = mapped && refId < refs.length ? refs[refId] : "*";
    rows.push({ query: qname, qlen: String(lSeq), mapq: String(mapq), mapped: mapped ? "1" : "0", target, identity: "" });
    if (rows.length > 2_000_000) throw new RunnerUserError("BAM 记录超过 2000000。请拆开后再提交。");
  }
  if (!rows.length) throw new RunnerUserError("BAM 里没有比对记录。");
  return rows;
}

function alignmentOutputs(source: string, rows: AlignmentRow[]) {
  const mapped = rows.filter((row) => row.mapped === "1");
  const identities = mapped.map((row) => row.identity).filter((value) => value !== "").map(Number).filter((value) => Number.isFinite(value));
  const mapqs = rows.map((row) => Number(row.mapq));
  const detail = rows.slice(0, 20_000).map((row) => [source, row.query, row.qlen, row.mapq, row.mapped, row.target, row.identity]);
  const totals = [[
    String(rows.length),
    String(mapped.length),
    mean(mapqs).toFixed(4),
    identities.length ? mean(identities).toFixed(4) : "NA",
  ]];
  return { detail, totals, mapped: mapped.length };
}

function summarizeSv(text: string): string[][] {
  const table = parseTable(text);
  const typeI = exactCol(table.header, ["svtype", "type", "svclass"]);
  const sizeI = exactCol(table.header, ["size", "svlen", "length"]);
  const startI = exactCol(table.header, ["start", "pos"]);
  const endI = exactCol(table.header, ["end", "stop"]);
  if (typeI < 0) throw new RunnerUserError("结构变异表需要 svtype 列。不会从 BAM 呼叫 SV。");
  const sizes = new Map<string, number[]>();
  for (const row of table.rows) {
    const type = row[typeI];
    if (!type) continue;
    let size = sizeI >= 0 ? finite(row[sizeI]) : null;
    if (size === null && startI >= 0 && endI >= 0) {
      const start = finite(row[startI]);
      const end = finite(row[endI]);
      if (start !== null && end !== null) size = Math.abs(end - start);
    }
    if (size === null) continue;
    sizes.set(type, [...(sizes.get(type) || []), Math.abs(size)]);
  }
  if (!sizes.size) throw new RunnerUserError("结构变异表没有可用的类型和长度。");
  return [...sizes.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([type, values]) => [type, String(values.length), median(values).toFixed(1)]);
}

export const longreadRunner: RealRunner = {
  pipelineId: "longread-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "汇总已有 BAM、PAF 或 SV 表；正式数据走天河" }],
  demoFiles: [{ src: "data/demo/skus/longread-v1/alignments.paf", dest: "alignments.paf" }],
  async run(ctx) {
    refuseMethod("longread-v1", ctx.params, new Set(["summary", "paf", "bam", "sv"]), LONGREAD_BLOCKED);
    for (const name of ctx.inputs.keys()) {
      if (ASSEMBLY_READ.test(name) || /fastq/i.test(name)) {
        throw new RunnerUserError("长读长这里只汇总已有的 BAM、PAF 或结构变异表。FASTQ/FASTA 的 de novo 组装（Flye、Canu、hifiasm）未接通。");
      }
    }
    const paf = namedText(ctx.inputs, ["alignments.paf", "reads.paf", "map.paf", "align.paf"]);
    const pafFallback = paf ?? namesEnding(ctx.inputs, [".paf"]).map((name) => ({ name, text: ctx.inputs.get(name) || "" }))[0];
    const sv = namedText(ctx.inputs, ["sv.tsv", "svs.tsv", "structural_variants.tsv"]);
    const bamName = namesEnding(ctx.inputs, [".bam"])[0];
    if (!pafFallback && !sv && !bamName) {
      throw new RunnerUserError("需要 PAF、BAM 或结构变异表。不会做 de novo 组装。");
    }
    const outputs = [];
    const notes: string[] = [];
    if (pafFallback && bamName) {
      throw new RunnerUserError("请只提交一种比对（PAF 或 BAM）。不会把两者合成组装。");
    }
    if (pafFallback || bamName) {
      const source = pafFallback ? "paf" : "bam";
      const rows = pafFallback
        ? summarizePaf(pafFallback.text)
        : summarizeBam(await readFile(join(ctx.workDir, "in", bamName ?? "")));
      if (!rows.length) throw new RunnerUserError("比对文件里没有记录。");
      const summary = alignmentOutputs(source, rows);
      outputs.push({
        id: "longread.alignments",
        filename: "alignment_summary.tsv",
        kind: "table" as const,
        contents: tsv(["source", "query", "qlen", "mapq", "mapped", "target", "identity"], summary.detail),
      });
      outputs.push({
        id: "longread.totals",
        filename: "alignment_totals.tsv",
        kind: "table" as const,
        contents: tsv(["n_records", "n_mapped", "mean_mapq", "mean_identity"], summary.totals),
      });
      notes.push(`${source} 记录 ${rows.length}，比对上 ${summary.mapped}`);
    }
    if (sv) {
      const body = summarizeSv(sv.text);
      outputs.push({
        id: "longread.sv",
        filename: "sv_summary.tsv",
        kind: "table" as const,
        contents: tsv(["svtype", "n", "median_size"], body),
      });
      notes.push(`SV 类型 ${body.map((row) => `${row[0]}=${row[1]}`).join("、")}`);
    }
    ctx.log(`[longread] ${notes.join("；")}`);
    return {
      logs: [],
      summary: notes.join("。") + "。",
      method: "PAF 按 12 列统计 query 长度、比对长度和 mapq。BAM 只解 BGZF 并数 FLAG，不算 CIGAR 一致性。SV 表按类型取长度中位数。",
      limitations: "不是 Flye、Canu、hifiasm 或 NextDenovo。不从 BAM 呼叫 Sniffles/cuteSV。FASTQ 与 FASTA 会失败。生产机只复算小文件，正式数据走天河 yhbatch（scratch 为第 7 个参数，队列 ft_test）。",
      outputs,
    };
  },
};

type SnpRow = { snp: string; chr: string; pos: string; beta: number | null; se: number | null; p: number | null; n: number | null; z: number | null };

function readSumstats(text: string, label: string): SnpRow[] {
  const table = parseTable(text);
  const snpI = exactCol(table.header, ["snp", "rsid", "rs", "variant", "marker", "id"]);
  const pI = exactCol(table.header, ["p", "pvalue", "pval"]);
  const betaI = exactCol(table.header, ["beta", "b", "effect"]);
  const seI = exactCol(table.header, ["se", "stderr"]);
  const zI = exactCol(table.header, ["z", "zscore"]);
  const chrI = exactCol(table.header, ["chr", "chrom", "chromosome"]);
  const posI = exactCol(table.header, ["pos", "bp", "position"]);
  const nI = exactCol(table.header, ["n", "neff", "nsamples"]);
  if (snpI < 0) throw new RunnerUserError(`${label}需要 snp 列。`);
  if (pI < 0 && zI < 0 && !(betaI >= 0 && seI >= 0)) {
    throw new RunnerUserError(`${label}需要 p，或 beta 与 se。这不是基因型矩阵。`);
  }
  const rows: SnpRow[] = [];
  for (const row of table.rows) {
    if (!row[snpI]) continue;
    rows.push({
      snp: row[snpI],
      chr: chrI >= 0 ? row[chrI] : "",
      pos: posI >= 0 ? row[posI] : "",
      beta: betaI >= 0 ? finite(row[betaI]) : null,
      se: seI >= 0 ? finite(row[seI]) : null,
      p: pI >= 0 ? finite(row[pI]) : null,
      n: nI >= 0 ? finite(row[nI]) : null,
      z: zI >= 0 ? finite(row[zI]) : null,
    });
    if (rows.length > 2_000_000) throw new RunnerUserError("summary statistics 超过 2000000 行。请拆开后再提交。");
  }
  if (rows.length < 3) throw new RunnerUserError(`${label}至少需要 3 个 SNP。`);
  return rows;
}

function chi2Of(row: SnpRow): number | null {
  if (row.beta !== null && row.se !== null && row.se > 0) return (row.beta / row.se) ** 2;
  if (row.z !== null) return row.z ** 2;
  if (row.p !== null && row.p > 0 && row.p < 1) return chi2FromP(row.p);
  return null;
}

function pOf(row: SnpRow, chi2: number | null): number | null {
  if (row.p !== null && row.p >= 0 && row.p <= 1) return row.p;
  if (chi2 === null) return null;
  return twoSidedP(Math.sqrt(chi2));
}

const GWAS_BLOCKED: Record<string, string> = {
  plink: "PLINK 未接通。",
  plink2: "PLINK 2 未接通。",
  regenie: "REGENIE 未接通。",
  saige: "SAIGE 未接通。",
  bolt: "BOLT-LMM 未接通。",
  "bolt-lmm": "BOLT-LMM 未接通。",
  gcta: "GCTA 未接通。",
  fastgwa: "fastGWA 未接通。",
  gemma: "GEMMA 未接通。",
};

function gwasTables(rows: SnpRow[]) {
  const scored = rows.map((row) => ({ row, chi2: chi2Of(row) })).filter((item) => item.chi2 !== null && item.chi2 >= 0);
  if (scored.length < 3) throw new RunnerUserError("能算出卡方的 SNP 少于 3 个。");
  const lambda = median(scored.map((item) => item.chi2 as number)) / CHI2_MEDIAN;
  const hits = scored
    .map((item) => ({ ...item, p: pOf(item.row, item.chi2) }))
    .filter((item) => item.p !== null && item.p < GWAS_P)
    .sort((a, b) => (a.p as number) - (b.p as number));
  const ps = scored.map((item) => pOf(item.row, item.chi2)).filter((value): value is number => value !== null);
  return { lambda, hits, n: scored.length, minP: ps.length ? Math.min(...ps) : 1 };
}

export const gwasRunner: RealRunner = {
  pipelineId: "gwas-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "summary statistics 的 lambda GC 与 5e-8 位点；正式大表走天河" }],
  demoFiles: [{ src: "data/demo/skus/gwas-v1/sumstats.tsv", dest: "sumstats.tsv" }],
  async run(ctx) {
    refuseMethod("gwas-v1", ctx.params, new Set(["sumstats", "summary", "table"]), GWAS_BLOCKED);
    for (const name of ctx.inputs.keys()) {
      if (GENOTYPE_FILE.test(name) || ASSEMBLY_READ.test(name)) {
        throw new RunnerUserError("GWAS 只接受 summary statistics 表。VCF、PLINK bed/bim/fam 和 BGEN 不会在这里做关联调用。");
      }
    }
    const src = namedText(ctx.inputs, ["sumstats.tsv", "summary_stats.tsv", "gwas.tsv", "assoc.tsv"]);
    if (!src) throw new RunnerUserError("需要 summary statistics（snp 与 p，或 beta 与 se）。不是 PLINK / REGENIE / SAIGE。");
    const scored = gwasTables(readSumstats(src.text, "summary statistics "));
    const hitRows = scored.hits.map((item) => [
      item.row.snp,
      item.row.chr,
      item.row.pos,
      item.row.beta === null ? "" : item.row.beta.toFixed(4),
      item.row.se === null ? "" : item.row.se.toFixed(4),
      (item.p as number).toExponential(3),
      (item.chi2 as number).toFixed(4),
    ]);
    ctx.log(`[gwas] snps=${scored.n} hits=${scored.hits.length} lambda=${scored.lambda.toFixed(4)}`);
    return {
      logs: [],
      summary: `${scored.n} 个 SNP，p<5e-8 的位点 ${scored.hits.length} 个，lambda GC=${scored.lambda.toFixed(4)}。`,
      method: "用 beta/se（否则 z，否则 p 的逆正态）得到 1 个自由度卡方，lambda GC 是卡方中位数除以 0.4549。位点表只保留 p<5e-8。",
      limitations: "不是 PLINK、REGENIE、SAIGE、BOLT-LMM 或 GCTA。不读基因型，不做精细定位，不估计遗传度。已呼叫 VCF 请提交 wgs-v1 或 wes-v1。生产机只复算小表。",
      outputs: [
        { id: "gwas.hits", filename: "hits.tsv", kind: "table", contents: tsv(["snp", "chr", "pos", "beta", "se", "p", "chi2"], hitRows) },
        {
          id: "gwas.qc",
          filename: "gwas_qc.tsv",
          kind: "table",
          contents: tsv(["n_snps", "n_hits", "lambda_gc", "min_p"], [[String(scored.n), String(scored.hits.length), scored.lambda.toFixed(4), scored.minP.toExponential(3)]]),
        },
      ],
    };
  },
};

const H2_BLOCKED: Record<string, string> = {
  ldsc: "不是 ldsc 软件，也不会下载参考 LD。",
  gcta: "GCTA 未接通。",
  bolt: "BOLT-REML 未接通。",
  "bolt-reml": "BOLT-REML 未接通。",
  download: "不会下载 1000 Genomes LD。",
  "ld-score-download": "不会下载参考 LD。",
};

export const heritabilityRunner: RealRunner = {
  pipelineId: "heritability-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "有离线 LD score 时的表级最小二乘；缺表即失败" }],
  demoFiles: [
    { src: "data/demo/skus/heritability-v1/sumstats.tsv", dest: "sumstats.tsv" },
    { src: "data/demo/skus/heritability-v1/ldscores.tsv", dest: "ldscores.tsv" },
  ],
  async run(ctx) {
    refuseMethod("heritability-v1", ctx.params, new Set(["ols", "table"]), H2_BLOCKED);
    for (const name of ctx.inputs.keys()) {
      if (GENOTYPE_FILE.test(name)) throw new RunnerUserError("遗传度这里不读 VCF 或 PLINK 基因型，也不会现场算 LD。");
    }
    const stats = namedText(ctx.inputs, ["sumstats.tsv", "summary_stats.tsv", "gwas.tsv"]);
    const scores = namedText(ctx.inputs, ["ldscores.tsv", "ld_scores.tsv", "ldscore.tsv"]);
    if (!stats) throw new RunnerUserError("需要 summary statistics。缺表时不会用 p 值编造遗传度。");
    if (!scores) throw new RunnerUserError("缺少离线 LD score 表（ldscores.tsv）。不会下载 1000 Genomes LD，也不是 ldsc。");
    const sumstats = readSumstats(stats.text, "summary statistics ");
    const ldTable = parseTable(scores.text);
    const snpI = exactCol(ldTable.header, ["snp", "rsid", "rs", "variant", "id"]);
    const l2I = exactCol(ldTable.header, ["ldscore", "lds", "l2", "ld"]);
    if (snpI < 0 || l2I < 0) throw new RunnerUserError("LD score 表需要 snp 与 ldscore 列。");
    const l2Of = new Map<string, number>();
    for (const row of ldTable.rows) {
      const value = finite(row[l2I]);
      if (row[snpI] && value !== null && value >= 0) l2Of.set(row[snpI], value);
    }
    if (!l2Of.size) throw new RunnerUserError("离线 LD score 表是空的。不会下载参考面板。");
    const points: { x: number; y: number; n: number }[] = [];
    for (const row of sumstats) {
      const l2 = l2Of.get(row.snp);
      const chi2 = chi2Of(row);
      const n = row.n;
      if (l2 === undefined || chi2 === null || n === null || n <= 0) continue;
      points.push({ x: l2, y: chi2, n });
    }
    if (points.length < 4) {
      throw new RunnerUserError("同时有 LD score、卡方和样本量的 SNP 少于 4 个。不会用缺失的参考 LD 补齐。");
    }
    const mx = mean(points.map((point) => point.x));
    const my = mean(points.map((point) => point.y));
    let sxx = 0;
    let sxy = 0;
    for (const point of points) {
      sxx += (point.x - mx) ** 2;
      sxy += (point.x - mx) * (point.y - my);
    }
    if (sxx === 0) throw new RunnerUserError("LD score 没有变异，无法估计斜率。");
    const slope = sxy / sxx;
    const intercept = my - slope * mx;
    const n = median(points.map((point) => point.n));
    const m = points.length;
    const h2 = (slope * m) / n;
    ctx.log(`[heritability] snps=${m} h2=${h2.toFixed(4)} intercept=${intercept.toFixed(4)}`);
    return {
      logs: [],
      summary: `对上 ${m} 个 SNP。表级 h2=${h2.toFixed(4)}，截距=${intercept.toFixed(4)}，样本量中位数=${n.toFixed(0)}。`,
      method: "把卡方对用户给出的 LD score 做普通最小二乘。h2 = 斜率 × M / N，M 是对上的 SNP 数，N 是这些 SNP 的样本量中位数。",
      limitations: "不是 ldsc、GCTA 或 BOLT-REML。不下载 1000 Genomes，不用基因型估计 LD。M 不是参考面板的 SNP 总数。没有离线 LD score 表时作业失败。超过 20000 行会拒绝。",
      outputs: [{
        id: "heritability.h2",
        filename: "h2.tsv",
        kind: "table",
        contents: tsv(
          ["h2", "intercept", "slope", "n_snps", "n", "m"],
          [[h2.toFixed(4), intercept.toFixed(4), slope.toFixed(4), String(m), n.toFixed(0), String(m)]],
        ),
      }],
    };
  },
};

function crawlRequested(ctx: RunnerContext, query: string): boolean {
  const blob = `${query}\n${methodOf(ctx.params)}\n${String(ctx.params.url ?? "")}`;
  return /crawl|scrape|wget|curl|protocols\.io|https?:\/\//i.test(blob);
}

function planNumber(plan: Record<string, unknown>, key: string): number | undefined {
  const raw = plan[key];
  if (raw === undefined || raw === null) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new RunnerUserError(`plan.json 的 ${key} 必须是数字。`);
  return value;
}

function planEnzyme(value: unknown): "BsaI" | "BsmBI" | "BbsI" | undefined {
  if (value === undefined || value === null) return undefined;
  const enzyme = String(value).trim();
  if (enzyme === "BsaI" || enzyme === "BsmBI" || enzyme === "BbsI") return enzyme;
  throw new RunnerUserError("plan.json 的 enzyme 必须是 BsaI、BsmBI 或 BbsI。");
}

function planMethod(value: unknown): "heat-shock" | "electroporation" | undefined {
  if (value === undefined || value === null) return undefined;
  const method = String(value).trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (method === "heat-shock") return "heat-shock";
  if (method === "electroporation" || method === "electro") return "electroporation";
  throw new RunnerUserError("plan.json 的 method 必须是 heat-shock 或 electroporation。");
}

/** Optional `plan.json` -> one of the three deterministic wet-lab templates. */
function plannedProtocol(plan: Record<string, unknown>): Protocol {
  const kind = String(plan.kind ?? "").trim().toLowerCase();
  if (kind === "anneal" || kind === "annealing") {
    return oligoAnnealingProtocol({
      primer1: String(plan.primer1 ?? ""),
      primer2: String(plan.primer2 ?? ""),
      concentrationUm: planNumber(plan, "concentrationUm"),
    });
  }
  if (kind === "golden-gate" || kind === "goldengate") {
    const raw = plan.insertLengths;
    const insertLengths = Array.isArray(raw) ? raw.map((value) => Number(value)) : [];
    if (insertLengths.some((value) => !Number.isFinite(value))) {
      throw new RunnerUserError("plan.json 的 insertLengths 必须是数字数组。");
    }
    return goldenGateAssemblyProtocol({
      insertLengths,
      vectorLength: planNumber(plan, "vectorLength") ?? 0,
      enzyme: planEnzyme(plan.enzyme),
      vectorMassNg: planNumber(plan, "vectorMassNg"),
      cycles: planNumber(plan, "cycles"),
    });
  }
  if (kind === "transform" || kind === "transformation") {
    return bacterialTransformationProtocol({
      antibiotic: String(plan.antibiotic ?? ""),
      method: planMethod(plan.method),
      plasmidLengthBp: planNumber(plan, "plasmidLengthBp"),
      hasRepeats: plan.hasRepeats === true || String(plan.hasRepeats).toLowerCase() === "true",
    });
  }
  throw new RunnerUserError("plan.json 的 kind 必须是 anneal、golden-gate 或 transform。");
}

export const protocolsRunner: RealRunner = {
  pipelineId: "protocols-lookup-v1",
  deps: [
    { id: "node", kind: "node", required: true, purpose: "检索仓库内离线方案索引" },
    { id: "protocols-index", kind: "data", required: true, path: PROTOCOL_INDEX, purpose: "离线方案卡片，不抓取网站" },
  ],
  demoFiles: [{ src: "data/demo/skus/protocols-lookup-v1/query.txt", dest: "query.txt" }],
  async run(ctx) {
    refuseMethod("protocols-lookup-v1", ctx.params, new Set(["index", "offline"]), {
      crawl: "不会抓取网页。",
      scrape: "不会抓取网页。",
      "protocols-io": "protocols.io 未接通。",
      wget: "不会发网络请求。",
      curl: "不会发网络请求。",
    });
    const fromParam = String(ctx.params.query ?? ctx.params.q ?? "").trim();
    const file = namedText(ctx.inputs, ["query.txt", "protocol_query.txt"]);
    const query = fromParam || file?.text.trim() || "";
    const planFile = namedText(ctx.inputs, ["plan.json", "protocol_plan.json"]);
    if (query) {
      if (crawlRequested(ctx, query)) throw new RunnerUserError("实验方案检索只查仓库内离线索引。抓取网页未接通，作业失败，不返回占位方案。");
    } else if (!planFile) {
      throw new RunnerUserError("需要查询词（query.txt 或参数 query），或提供 plan.json 生成新方案。");
    }
    if (planFile) {
      let plan: Record<string, unknown>;
      try {
        const parsed = JSON.parse(planFile.text) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not_object");
        plan = parsed as Record<string, unknown>;
      } catch {
        throw new RunnerUserError("plan.json 必须是合法的 JSON 对象。");
      }
      let protocol: Protocol;
      try {
        protocol = plannedProtocol(plan);
      } catch (error) {
        if (error instanceof RunnerUserError) throw error;
        throw new RunnerUserError(`方案生成失败：${(error as Error).message}`);
      }
      const lines = [`# ${protocol.title}`, "", protocol.summary, "", "## 步骤"];
      protocol.steps.forEach((step, index) => lines.push(`${index + 1}. **${step.title}**：${step.detail}`));
      if (protocol.warnings.length) {
        lines.push("", "## 注意");
        protocol.warnings.forEach((warning) => lines.push(`- ${warning}`));
      }
      const markdown = lines.join("\n");
      ctx.log(`[protocols] generated=${protocol.id} steps=${protocol.steps.length} warnings=${protocol.warnings.length}`);
      return {
        logs: [],
        summary: `已生成方案「${protocol.title}」：${protocol.steps.length} 步${protocol.warnings.length ? `，${protocol.warnings.length} 条注意事项` : ""}。`,
        method: "按 plan.json 的参数调用仓库内模板生成确定性步骤；不抓取 protocols.io 或厂商网站。",
        limitations: "模板是规则化文本，不含实际酶活、缓冲液优化或温度梯度验证。",
        outputs: [{ id: "protocols.plan", filename: "protocol_plan.md", kind: "text", contents: markdown }],
      };
    }

    let indexText: string;
    try {
      indexText = await readFile(join(process.cwd(), PROTOCOL_INDEX), "utf8");
    } catch {
      throw new RunnerUserError("离线方案索引不在仓库里。不会改去抓取网站。");
    }
    const index = parseTable(indexText);
    const idI = exactCol(index.header, ["id"]);
    const titleI = exactCol(index.header, ["title"]);
    const sourceI = exactCol(index.header, ["source"]);
    const keyI = exactCol(index.header, ["keywords"]);
    const summaryI = exactCol(index.header, ["summary"]);
    if (idI < 0 || titleI < 0) throw new RunnerUserError("离线方案索引缺少 id 或 title。");
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = index.rows.filter((row) => {
      const haystack = [row[idI], titleI >= 0 ? row[titleI] : "", keyI >= 0 ? row[keyI] : "", summaryI >= 0 ? row[summaryI] : ""]
        .join(" ")
        .toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    });
    if (!hits.length) {
      throw new RunnerUserError("离线索引没有命中。不会抓取 protocols.io 或厂商网站，也不返回占位方案。");
    }
    const body = hits
      .sort((a, b) => a[idI].localeCompare(b[idI]))
      .map((row) => [row[idI], titleI >= 0 ? row[titleI] : "", sourceI >= 0 ? row[sourceI] : "", summaryI >= 0 ? row[summaryI] : ""]);
    ctx.log(`[protocols] query=${JSON.stringify(query)} hits=${body.length}`);
    return {
      logs: [],
      summary: `离线索引命中 ${body.length} 条：${body.map((row) => row[0]).join("、")}。`,
      method: "在仓库内的 data/protocols/index.tsv 上做大小写不敏感的全词包含。每个空格分开的词都要出现。",
      limitations: "不是 protocols.io、Thermo Fisher 或 Addgene 的在线检索。未命中、空查询和要求抓取网页时作业失败，不返回编造的步骤。",
      outputs: [{ id: "protocols.hits", filename: "protocols.tsv", kind: "table", contents: tsv(["id", "title", "source", "summary"], body) }],
    };
  },
};
