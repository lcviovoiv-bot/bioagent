import { refuseBlockedMethod } from "@/lib/pipelines/real/methods";
import { headerIndex, parseTable, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner } from "@/lib/pipelines/real/types";

const CNV_BLOCKED: Record<string, string> = {
  ascat: "ASCAT 未安装，本步骤不估计纯度或倍性。",
  absolute: "ABSOLUTE 未安装。",
  facets: "FACETS 未安装。",
  purecn: "PureCN 未安装。",
  gistic: "GISTIC 未安装。",
  nmf: "NMF 不在本步骤。",
};

const ENHANCER_BLOCKED: Record<string, string> = {
  abc: "ABC / Activity-by-Contact 未安装。",
  "activity-by-contact": "ABC / Activity-by-Contact 未安装。",
  cicero: "Cicero 未安装。",
};

const WINDOW_BP = 100_000;

type Interval = { chrom: string; start: number; end: number; name: string };

function chromOk(cell: string): boolean {
  return /^(?:chr)?(?:\d+|X|Y|M|MT)(?:[_.].*)?$/i.test(cell) || cell.toUpperCase().startsWith("NC_");
}

function parseBed(text: string): Interval[] {
  const intervals: Interval[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("track") || trimmed.startsWith("browser")) continue;
    const parts = trimmed.includes("\t") ? trimmed.split("\t") : trimmed.split(/\s+/);
    if (!chromOk(parts[0] || "")) continue;
    const start = Number(parts[1]);
    const end = Number(parts[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    const name = parts[3] && parts[3] !== "." ? parts[3] : `${parts[0]}:${start}-${end}`;
    intervals.push({ chrom: parts[0], start: Math.trunc(start), end: Math.trunc(end), name });
  }
  return intervals;
}

function gap(a: Interval, b: Interval): number | null {
  if (a.chrom !== b.chrom) return null;
  if (a.end < b.start) return b.start - a.end;
  if (b.end < a.start) return a.start - b.end;
  return 0;
}

export const cancerCnvRunner: RealRunner = {
  pipelineId: "cancer-cnv-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "汇总已有 segment 表里的 |log2|≥0.3 区间" }],
  demoFiles: [{ src: "data/demo/skus/cancer-cnv-v1/segments.tsv", dest: "segments.tsv" }],
  async run(ctx) {
    refuseBlockedMethod(ctx.params, CNV_BLOCKED, new Set(["", "segments", "log2"]));
    const file = requireInput(
      ctx.inputs,
      ["segments.tsv", "cnv.tsv", "seg.tsv"],
      "肿瘤 CNV 需要已分段的 segments.tsv（chrom、start、end、log2）。本步骤不跑 ASCAT，也不做 NMF。",
    );
    const table = parseTable(file.text);
    const chromI = headerIndex(table.header, ["chrom", "chr"]);
    const startI = headerIndex(table.header, ["start"]);
    const endI = headerIndex(table.header, ["end"]);
    const logI = headerIndex(table.header, ["log2", "log2ratio", "seg.mean"]);
    const sampleI = headerIndex(table.header, ["sample", "id"]);
    if (chromI < 0 || startI < 0 || endI < 0 || logI < 0) {
      throw new RunnerUserError("segments.tsv 需要 chrom、start、end、log2 列。");
    }
    const rows = table.rows
      .map((row) => {
        const start = Number(row[startI]);
        const end = Number(row[endI]);
        const log2 = Number(row[logI]);
        if (!chromOk(row[chromI] || "") || !Number.isFinite(start) || !Number.isFinite(end) || end < start || !Number.isFinite(log2)) {
          return null;
        }
        const klass = Math.abs(log2) >= 0.3 ? "focal" : "neutral";
        return [row[sampleI] || "sample", row[chromI], Math.trunc(start), Math.trunc(end), end - start, log2.toFixed(4), klass];
      })
      .filter((row): row is (string | number)[] => row !== null);
    if (!rows.length) throw new RunnerUserError("没有解析到 segment。本步骤不从 BAM 或 SNP 重新分段。");
    const focal = rows.filter((row) => row[6] === "focal");
    ctx.log(`[cancer-cnv] segments=${rows.length} focal=${focal.length}`);
    return {
      logs: [],
      summary: `${rows.length} 个 segment 里 ${focal.length} 个 |log2|≥0.3。`,
      method: "读取调用好的 segment 表，按 |log2|≥0.3 标记 focal。不做纯度、倍性或 NMF。",
      limitations: "请求 ASCAT、ABSOLUTE、FACETS、PureCN、GISTIC 或 NMF 时作业失败。不会从测序读段推断拷贝数。",
      outputs: [
        {
          id: "cnv.segments",
          filename: "segments_class.tsv",
          kind: "table",
          contents: tsv(["sample", "chrom", "start", "end", "length", "log2", "class"], rows),
        },
        {
          id: "cnv.focal",
          filename: "focal.tsv",
          kind: "table",
          contents: tsv(["sample", "chrom", "start", "end", "length", "log2", "class"], focal),
        },
      ],
    };
  },
};

export const enhancerGeneRunner: RealRunner = {
  pipelineId: "enhancer-gene-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "同染色体 100 kb 内的增强子-基因距离" }],
  demoFiles: [
    { src: "data/demo/skus/enhancer-gene-v1/enhancers.bed", dest: "enhancers.bed" },
    { src: "data/demo/skus/enhancer-gene-v1/genes.tsv", dest: "genes.tsv" },
  ],
  async run(ctx) {
    refuseBlockedMethod(ctx.params, ENHANCER_BLOCKED, new Set(["", "proximity", "distance"]));
    const enhFile = requireInput(
      ctx.inputs,
      ["enhancers.bed", "enhancers.narrowPeak", "enhancer.bed"],
      "增强子-基因连接需要 enhancers.bed 和 genes.tsv。本步骤不是 ABC。",
    );
    const geneFile = requireInput(ctx.inputs, ["genes.tsv", "gene_bodies.tsv"], "需要 genes.tsv（gene、chrom、start、end）。");
    const enhancers = parseBed(enhFile.text);
    if (!enhancers.length) throw new RunnerUserError("没有解析到增强子区间。需要至少 3 列 BED。");
    const genesTable = parseTable(geneFile.text);
    const geneI = headerIndex(genesTable.header, ["gene", "symbol", "name"]);
    const chromI = headerIndex(genesTable.header, ["chrom", "chr"]);
    const startI = headerIndex(genesTable.header, ["start", "txstart"]);
    const endI = headerIndex(genesTable.header, ["end", "txend"]);
    if (geneI < 0 || chromI < 0 || startI < 0 || endI < 0) {
      throw new RunnerUserError("genes.tsv 需要 gene、chrom、start、end 列。");
    }
    const genes: Interval[] = [];
    for (const row of genesTable.rows) {
      const start = Number(row[startI]);
      const end = Number(row[endI]);
      if (!row[geneI] || !chromOk(row[chromI] || "") || !Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
      genes.push({ chrom: row[chromI], start: Math.trunc(start), end: Math.trunc(end), name: row[geneI] });
    }
    if (!genes.length) throw new RunnerUserError("genes.tsv 里没有可解析的基因区间。");
    const links: (string | number)[][] = [];
    for (const enhancer of enhancers) {
      for (const gene of genes) {
        const distance = gap(enhancer, gene);
        if (distance === null || distance > WINDOW_BP) continue;
        links.push([enhancer.name, enhancer.chrom, enhancer.start, enhancer.end, gene.name, distance, (1 / (1 + distance / 1000)).toFixed(4)]);
      }
    }
    links.sort((a, b) => Number(a[5]) - Number(b[5]) || String(a[0]).localeCompare(String(b[0])));
    if (!links.length) throw new RunnerUserError(`在 ${WINDOW_BP} bp 内没有同染色体的增强子-基因对。本步骤不是 ABC。`);
    ctx.log(`[enhancer-gene] enhancers=${enhancers.length} genes=${genes.length} links=${links.length}`);
    return {
      logs: [],
      summary: `${enhancers.length} 个增强子、${genes.length} 个基因，${links.length} 对落在 ${WINDOW_BP} bp 内。`,
      method: `同染色体区间间隙 ≤ ${WINDOW_BP} bp 记为连接。proximity = 1 / (1 + distance/1000)，只表示远近。`,
      limitations: "不是 ABC、Activity-by-Contact 或 Cicero。请求这些方法时作业失败。不使用表观活性或接触频率。",
      outputs: [
        {
          id: "enhancer.links",
          filename: "links.tsv",
          kind: "table",
          contents: tsv(["enhancer", "chrom", "start", "end", "gene", "distance_bp", "proximity"], links),
        },
      ],
    };
  },
};
