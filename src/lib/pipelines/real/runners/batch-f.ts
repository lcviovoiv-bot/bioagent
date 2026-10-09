import {
  externalDbsEnabled,
  pubmedFetch,
  pubmedSearch,
  type DbResult,
  type PubmedArticle,
  type PubmedSearchResult,
} from "@/lib/bio-databases";
import { headerIndex, parseTable, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerContext, type RunnerOutput } from "@/lib/pipelines/real/types";

const READS = /\.(fastq|fq|bam|cram|sam)(\.gz)?$/i;

function refuseReads(ctx: RunnerContext, message: string) {
  for (const name of ctx.inputs.keys()) {
    if (READS.test(name) || /fastq/i.test(name)) throw new RunnerUserError(message);
  }
}

function fmt(value: number): string {
  return Number.isFinite(value) ? value.toFixed(4) : "";
}

function requested(params: Record<string, unknown>): string {
  return `${params.method ?? ""} ${params.tool ?? ""} ${params.mode ?? ""}`.toLowerCase();
}

const MARK_STATE: Record<string, string> = {
  h3k4me3: "Promoter",
  h3k4me2: "Promoter",
  h3k4me1: "Enhancer",
  h3k27ac: "Active",
  h3k27me3: "Repressed",
  h3k36me3: "Transcribed",
  h3k9me3: "Heterochromatin",
};

export const chromatinStateRunner: RealRunner = {
  pipelineId: "chromatin-state-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "组蛋白信号表按列取最大的状态标签" }],
  demoFiles: [{ src: "data/demo/skus/chromatin-state-v1/signals.tsv", dest: "signals.tsv" }],
  async run(ctx) {
    refuseReads(ctx, "染色质状态不跑 ChromHMM，也不比对 BAM/FASTQ。请上传组蛋白信号表。");
    if (/chromhmm|segway|hmm/.test(requested(ctx.params))) {
      throw new RunnerUserError("ChromHMM / Segway 未安装。本步骤只对已给定的信号表做列最大值，不训练隐马尔可夫模型。");
    }
    const src = requireInput(
      ctx.inputs,
      ["signals.tsv", "histone.tsv", "marks.tsv", "chromatin.tsv"],
      "需要组蛋白信号表（chrom, start, end，以及至少一个 mark 列）。",
    );
    const table = parseTable(src.text);
    const chromI = headerIndex(table.header, ["chrom", "chr"]);
    const startI = headerIndex(table.header, ["start"]);
    const endI = headerIndex(table.header, ["end"]);
    if (chromI < 0 || startI < 0 || endI < 0) throw new RunnerUserError("信号表需要 chrom、start、end 列。");
    const markI = table.header
      .map((name, index) => ({ name, index }))
      .filter((col) => col.index !== chromI && col.index !== startI && col.index !== endI && !/^(bin|name|id|strand)$/i.test(col.name));
    if (markI.length < 2) throw new RunnerUserError("至少需要两列组蛋白信号。单列信号不能分成状态。");
    const rows: (string | number)[][] = [];
    for (const row of table.rows) {
      const start = Number(row[startI]);
      const end = Number(row[endI]);
      if (!row[chromI] || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      let best = 0;
      let bestValue = Number.NEGATIVE_INFINITY;
      markI.forEach((col, order) => {
        const value = Number(row[col.index]);
        if (!Number.isFinite(value)) return;
        if (value > bestValue) {
          bestValue = value;
          best = order;
        }
      });
      if (!Number.isFinite(bestValue)) continue;
      const mark = markI[best].name;
      const state = MARK_STATE[mark.toLowerCase()] || mark;
      rows.push([row[chromI], Math.trunc(start), Math.trunc(end), state, mark, fmt(bestValue)]);
    }
    if (!rows.length) throw new RunnerUserError("没有可标注的区间。不会返回占位染色质状态。");
    ctx.log(`[chromatin-state] bins=${rows.length} marks=${markI.length}`);
    return {
      logs: [],
      summary: `${rows.length} 个区间按 ${markI.length} 列信号的最大值标注。并列时保留表中更靠前的列。`,
      method: "每个区间在组蛋白列上取数值最大的 mark。已知列名映射为 Promoter（H3K4me3/me2）、Enhancer（H3K4me1）、Active（H3K27ac）、Repressed（H3K27me3）、Transcribed（H3K36me3）、Heterochromatin（H3K9me3）。其他列名原样作为状态。",
      limitations: "不是 ChromHMM 或 Segway，没有 Baum-Welch，也没有发射矩阵。不比对 BAM，不调用峰，也不计算共可及性。",
      outputs: [
        {
          id: "chromatin.states",
          filename: "states.tsv",
          kind: "table",
          contents: tsv(["chrom", "start", "end", "state", "mark", "signal"], rows),
        },
      ],
    };
  },
};

export type PubmedClient = {
  search(term: string, retmax: number): Promise<DbResult<PubmedSearchResult>>;
  fetchArticles(pmids: string[]): Promise<DbResult<PubmedArticle[]>>;
};

function pubmedFailure(reason: string): string {
  return `PubMed E-utilities 失败（${reason}）。不返回占位文献。`;
}

export async function collectPubmed(term: string, retmax: number, client: PubmedClient) {
  const query = term.trim();
  if (!query) throw new RunnerUserError("文献检索需要 query.txt 或查询词。没有查询时不返回示例论文。");
  if (query.length > 500) throw new RunnerUserError("查询超过 500 字。请缩短后再提交。");
  const searched = await client.search(query, retmax);
  if (!searched.ok) throw new RunnerUserError(pubmedFailure(searched.reason));
  if (!searched.data.pmids.length) throw new RunnerUserError("PubMed 没有命中。不返回占位 PMID。");
  const fetched = await client.fetchArticles(searched.data.pmids);
  if (!fetched.ok) throw new RunnerUserError(pubmedFailure(fetched.reason));
  if (!fetched.data.length) throw new RunnerUserError("esearch 有 PMID，但 efetch 没有返回文章。不补占位摘要。");
  return { count: searched.data.count, articles: fetched.data, endpoint: searched.endpoint };
}

export const literatureSearchRunner: RealRunner = {
  pipelineId: "literature-search-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "只读 PubMed esearch 与 efetch" }],
  demoFiles: [{ src: "data/demo/skus/literature-search-v1/query.txt", dest: "query.txt" }],
  async run(ctx) {
    const database = String(ctx.params.database ?? ctx.params.db ?? "pubmed").toLowerCase();
    if (database !== "pubmed") {
      throw new RunnerUserError("文献检索只读 PubMed E-utilities。不检索 Scholar、arXiv 或其他数据库，也不写入 PubMed。");
    }
    if (/post|upload|submit|write/.test(requested(ctx.params))) {
      throw new RunnerUserError("本步骤只发送 GET esearch 与 efetch，不向 PubMed 写入。");
    }
    const file = [...ctx.inputs.entries()].find(([name]) => ["query.txt", "term.txt", "pubmed.txt"].includes(name.toLowerCase()));
    const raw = file?.[1] || String(ctx.params.query ?? ctx.params.term ?? "");
    const term = (raw.split(/\r?\n/).map((line) => line.trim()).find((line) => line && !line.startsWith("#")) || "").trim();
    if (!externalDbsEnabled()) {
      throw new RunnerUserError("文献检索需要出站访问 NCBI E-utilities（BIOGENIUS_EXTERNAL_DBS=1）。网络未开启时作业失败，不返回占位文献。");
    }
    const retmax = Math.min(10, Math.max(1, Number(ctx.params.retmax ?? 5) || 5));
    const found = await collectPubmed(term, retmax, {
      search: (query, limit) => pubmedSearch(query, limit),
      fetchArticles: (pmids) => pubmedFetch(pmids),
    });
    const rows = found.articles.map((article) => [
      article.pmid,
      article.title.replace(/[\t\r\n]+/g, " "),
      (article.journal || "").replace(/[\t\r\n]+/g, " "),
      article.year || "",
      article.abstract.replace(/[\t\r\n]+/g, " ").slice(0, 500),
    ]);
    ctx.log(`[literature] pmids=${rows.length} count=${found.count}`);
    return {
      logs: [],
      summary: `PubMed 命中 ${found.count} 篇，取回 ${rows.length} 篇标题与摘要。`,
      method: "只读 NCBI E-utilities：esearch.fcgi 取 PMID，efetch.fcgi 取 XML 标题、期刊、年份和摘要。retmax 不超过 10。",
      limitations: "不是 Google Scholar、arXiv 或出版社全文。不下载 PDF，不抓补充材料，也不向 PubMed 提交记录。网络关闭、超时、HTTP 错误或零命中时作业失败。",
      outputs: [
        {
          id: "literature.papers",
          filename: "papers.tsv",
          kind: "table",
          contents: tsv(["pmid", "title", "journal", "year", "abstract"], rows),
        },
      ],
    };
  },
};

/** Live spatial table runners. Visualization and spatial-r deconvolution are not in this chain. */
export const ST_AGENT_STEP_IDS = [
  "spatial-tx-v1",
  "spatial-neighbors-v1",
  "spatial-stats-v1",
  "spatial-domains-v1",
  "spatial-comm-v1",
] as const;

export function resolveStAgentSteps(lookup: (id: string) => RealRunner | undefined): RealRunner[] {
  const missing: string[] = [];
  const steps: RealRunner[] = [];
  for (const id of ST_AGENT_STEP_IDS) {
    const runner = lookup(id);
    if (!runner) missing.push(id);
    else steps.push(runner);
  }
  if (missing.length) {
    throw new RunnerUserError(`st-agent 缺少已上线步骤：${missing.join("、")}。不会跳过，也不会改用 API 或 spatial-r。`);
  }
  return steps;
}

function assertRequestedSpatialSteps(params: Record<string, unknown>) {
  if (/rctd|spotlight|cell2location|spatial-r|deconv|spaceranger|squidpy|spagcn|commot|scanpy/.test(requested(params))) {
    throw new RunnerUserError("st-agent 不调用 spatial-r、RCTD、SPOTlight、Space Ranger、Scanpy 或 Squidpy。这些步骤缺失时作业失败。");
  }
  const chain = params.chainSteps;
  if (!Array.isArray(chain)) return;
  const live = new Set<string>(ST_AGENT_STEP_IDS);
  for (const step of chain) {
    const sku = String((step as { sku?: unknown })?.sku ?? "").trim();
    if (!sku || sku === "st-agent-v1") continue;
    if (!live.has(sku)) {
      throw new RunnerUserError(`st-agent 不能调用 ${sku}。只串联已上线的空间专家：${ST_AGENT_STEP_IDS.join("、")}。缺少的步骤不会跳过。`);
    }
  }
}

export const stAgentRunner: RealRunner = {
  pipelineId: "st-agent-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "按固定顺序调用已上线的空间表专家" }],
  demoFiles: [
    { src: "data/demo/skus/spatial-grid/counts.tsv", dest: "counts.tsv" },
    { src: "data/demo/skus/spatial-grid/coords.tsv", dest: "coords.tsv" },
    { src: "data/demo/skus/spatial-grid/metadata.tsv", dest: "metadata.tsv" },
  ],
  async run(ctx) {
    assertRequestedSpatialSteps(ctx.params);
    const { getRealRunner } = await import("@/lib/pipelines/real/registry");
    const steps = resolveStAgentSteps(getRealRunner);
    const outputs: RunnerOutput[] = [];
    const done: string[] = [];
    for (const step of steps) {
      const result = await step.run(ctx);
      done.push(step.pipelineId);
      for (const file of result.outputs) {
        outputs.push({ ...file, id: `st.${file.id}` });
      }
    }
    outputs.push({
      id: "st.workflow",
      filename: "workflow.tsv",
      kind: "table",
      contents: tsv(
        ["step", "sku", "status"],
        done.map((id, index) => [String(index + 1), id, "ok"]),
      ),
    });
    ctx.log(`[st-agent] steps=${done.join(",")}`);
    return {
      logs: [],
      summary: `已按顺序完成 ${done.length} 个已上线空间步骤：${done.join(" → ")}。`,
      method: "在同一份坐标和表达输入上依次调用 spatial-tx、neighbors、stats、domains、comm 的现有 runner。任一步抛错则整单失败，不跳过，也不改写结果。",
      limitations: "不调用 spatial-r / RCTD / SPOTlight，也不走语言模型。plot-pro 与 spatial-agent 假说层不在这条链里。输入超过空间矩阵上限时拒绝；大规模切片应分别提交天河上的空间专家。",
      outputs,
    };
  },
};
