import { createA1Proposal } from "@/lib/agent/runtime/a1-proposal";
/**
 * 文献复现流：上传的 PDF → 方法学/数据源抽取 → 映射到平台流程 → 确认门控的复现计划。
 *
 * 对标结论（见测试报告）：
 * - BioMNI 的 literature 工具只做检索与 URL 版 PDF 抽取，没有「上传文献→复现」流；
 * - BioMaster 的做法是 pdftotext 抽文本后把论文转成可执行 BioSkill（/bioskills/ingest）；
 * - 原版 BioGenius（vendor）用 PyPDFLoader + Chroma 做 RAG。
 *
 * 本实现走智生云算自己的路线：服务端抽文本（src/lib/literature/pdf.ts）+
 * 确定性信号抽取（DOI/GSE/软件/方法学段落）+ 可选 LLM 结构化步骤 +
 * createDraftPlan 确认门控。复现计划把论文溯源（DOI、PDF sha256、GSE 编号、
 * 步骤）写进 params，与 tfeb-hcc-reproduction 的 PROVENANCE 口径一致。
 * 未确认不扣积分；任何失败都降级为一句可读的话，不打断回合。
 */

import { readFile } from "fs/promises";
import { join, resolve, sep } from "path";
import { generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { defaultPlanSteps, getPipeline } from "@/lib/pipelines/catalog";
import { attachPlanRun } from "@/lib/hpc/jobs";
import { extractPdfText } from "@/lib/literature/pdf";

/** 复现前的文本抽取上限：方法学结构化需要比聊天预览更多的上下文。 */
export const REPRODUCE_MAX_CHARS = 120_000;

export type PaperSignals = {
  title: string;
  doiList: string[];
  geoAccessions: string[];
  sraAccessions: string[];
  software: string[];
  methodsText: string;
};

export type PaperPipelineMatch = {
  pipelineId: string;
  rationale: string;
};

export type PaperReproductionDraft = {
  planId: string;
  pipelineId: string;
  pipelineName: string;
  steps: string[];
  signals: PaperSignals;
  /** LLM 结构化出的步骤（无 key 或失败时为空，用确定性步骤兜底）。 */
  llmSteps: boolean;
  summary: string;
};

const DOI_RE = /\b10\.\d{4,9}\/[^\s"'<>），。；、]+/g;
const GSE_RE = /\bGSE\d{3,8}\b/g;
const SRP_RE = /\b(?:SRP|PRJNA|ERP)\d{3,8}\b/g;

/** 常见生信软件关键词（复现时决定走哪条流程的关键证据）。 */
const SOFTWARE_KEYWORDS: Array<[string, RegExp]> = [
  ["Seurat", /\bSeurat\b/i],
  ["Scanpy", /\bScanpy\b/i],
  ["DESeq2", /\bDESeq2\b/i],
  ["edgeR", /\bedgeR\b/i],
  ["limma", /\blimma\b/i],
  ["MACS2", /\bMACS2?\b/i],
  ["Bowtie2", /\bBowtie2?\b/i],
  ["BWA", /\bBWA\b/i],
  ["STAR", /\bSTAR\b(?![a-z])/],
  ["HISAT2", /\bHISAT2?\b/i],
  ["Cell Ranger", /\bCell\s*Ranger\b/i],
  ["Harmony", /\bHarmony\b/i],
  ["scVI", /\bscVI\b/i],
  ["Monocle", /\bMonocle\b/i],
  ["scVelo", /\bscVelo\b/i],
  ["CellChat", /\bCellChat\b/i],
  ["InferCNV", /\bInferCNV\b/i],
  ["GATK", /\bGATK\b/i],
  ["samtools", /\bsamtools\b/i],
  ["FastQC", /\bFastQC\b/i],
  ["MultiQC", /\bMultiQC\b/i],
  ["HOMER", /\bHOMER\b/i],
  ["bedtools", /\bbedtools\b/i],
  ["deepTools", /\bdeepTools\b/i],
  ["squidpy", /\bsquidpy\b/i],
  ["SeuratDisk", /\bSeuratDisk\b/i],
  ["cNMF", /\bcNMF\b/i],
  ["Palantir", /\bPalantir\b/i],
  ["FeaturePlot", /\bFeaturePlot\b/i],
];

function uniqueSorted(matches: string[]) {
  return [...new Set(matches.map((m) => m.replace(/[.,;:)\]】]+$/, "")))];
}

/** 确定性抽取：标题（第一行文本）、DOI、GSE/SRA、软件、方法学段落。 */
export function extractPaperSignals(text: string): PaperSignals {
  const flat = text.replace(/\r/g, "");
  const firstLines = flat
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 12);
  // 论文标题：最长的前几行里挑一个像标题的（不少于 15 字符且不是 doi/期刊行）。
  const title =
    firstLines.find((l) => l.length >= 15 && !/^(doi|http|article|research|open)/i.test(l) && !DOI_RE.test(l)) ??
    firstLines[0] ??
    "";
  DOI_RE.lastIndex = 0;

  const doiList = uniqueSorted(flat.match(DOI_RE) || []);
  const geoAccessions = uniqueSorted(flat.match(GSE_RE) || []);
  const sraAccessions = uniqueSorted(flat.match(SRP_RE) || []);
  const software = SOFTWARE_KEYWORDS.filter(([, re]) => re.test(flat)).map(([name]) => name);

  // PDF text extraction often inserts a line break in a heading or keeps the
  // next section on the same visual line. Find the heading first, then bound
  // the body by the next recognizable section without requiring newlines.
  const methodsHeading =
    /(?:\d+\.?\s*|【)?\s*(materials\s+and\s+methods|methods|方法|材料与方法)(?=\s|$)/i.exec(flat);
  let methodsText = "";
  if (methodsHeading) {
    const body = flat.slice(methodsHeading.index + methodsHeading[0].length);
    const end = body.search(
      /\b(?:results|acknowledg(?:e?ments?)?|references|author\s+contributions|data\s+availability|supplementary)\b|致谢|参考文献/i,
    );
    methodsText = body
      .slice(0, end >= 0 ? end : 20_000)
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 8000);
  }

  return { title: title.slice(0, 200), doiList, geoAccessions, sraAccessions, software, methodsText };
}

/**
 * 映射到平台流程。规则诚实：证据优先（软件关键词 + 数据类型），
 * 没有把握时落到 biogenius-v1（多智能体网关可起草自定义分步计划，
 * 是复现的通用兜底），绝不映射到不存在的流程。
 */
export function mapPaperToPipeline(signals: PaperSignals, fullText: string): PaperPipelineMatch {
  const t = `${signals.methodsText}\n${fullText.slice(0, REPRODUCE_MAX_CHARS)}`;
  const has = (re: RegExp) => re.test(t);
  const software = new Set(signals.software.map((s) => s.toLowerCase()));

  if (has(/\bsingle[-\s]?cell|scRNA|scRNA-seq|单细胞/i) || software.has("seurat") || software.has("scanpy")) {
    return { pipelineId: "scrna-seq-v1", rationale: "论文含单细胞 RNA-Seq 分析（单细胞关键词或 Seurat/Scanpy）" };
  }
  if (has(/ChIP[-\s]?seq|MACS|cut\S*run/i) || software.has("macs2")) {
    return { pipelineId: "chipseq-v1", rationale: "论文含 ChIP-seq / CUT&RUN peak 分析" };
  }
  if (has(/ATAC[-\s]?seq/i)) return { pipelineId: "atac-bulk-v1", rationale: "论文含 ATAC-seq 可及性分析" };
  if (has(/Hi[-\s]?C|chromatin\s+conformation/i)) return { pipelineId: "hic-v1", rationale: "论文含 Hi-C / 染色质构象分析" };
  if (has(/spatial\s+transcriptom|visium|stagate|squidpy|空间转录/i) || software.has("squidpy")) {
    return { pipelineId: "spatial-tx-v1", rationale: "论文含空间转录组分析" };
  }
  if (has(/WGBS|RRBS|bisulfite|甲基化/i)) return { pipelineId: "methylation-v1", rationale: "论文含甲基化组分析" };
  if (has(/GWAS|全基因组关联/i)) return { pipelineId: "gwas-v1", rationale: "论文含 GWAS 关联分析" };
  if (has(/metagenom|宏基因组|16S/i)) return { pipelineId: "metagenome-v1", rationale: "论文含宏基因组分析" };
  if (has(/proteomics|蛋白质组/i)) return { pipelineId: "proteomics-v1", rationale: "论文含蛋白质组学分析" };
  if (
    has(/RNA[-\s]?seq|differential\s+expression|差异表达|转录组/i) ||
    software.has("deseq2") ||
    software.has("edger") ||
    software.has("limma")
  ) {
    return { pipelineId: "bulk-rnaseq-v1", rationale: "论文含 Bulk RNA-Seq 差异表达分析" };
  }
  return {
    pipelineId: "biogenius-v1",
    rationale: "未命中特定组学流程，落到多智能体分析（可按论文方法学自定义分步复现）",
  };
}

function llmApiKey() {
  return process.env.LLM_API_KEY || process.env.DEEPSEEK_API_KEY || "";
}

function deepseekBaseUrl() {
  const raw = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  return raw.endsWith("/v1") ? raw : `${raw}/v1`;
}

const STRUCTURE_PROMPT = `你是智生云算的文献方法学抽取器。给定一篇论文的文本（可能被截断），
抽取可复现的分析步骤。只输出一个 JSON 对象，不要输出任何其他文字或代码块标记：
{"steps":[{"title":"步骤名（中文，含关键参数）","tools":["用到的软件/数据库"],"dataSources":["用到的数据集编号（如 GSE 编号）"]}],
"methodsSummary":"方法学一段话摘要（中文，200 字内）","caveats":["复现风险/文中未写清的参数（中文）"]}
要求：
- 步骤按论文顺序，只列计算分析步骤（不含湿实验），最多 10 步；
- 只写论文里真实出现的内容，不要编造参数；找不到方法学就输出空 steps 并在 caveats 说明。`;

export type StructuredPaper = {
  steps: { title: string; tools: string[]; dataSources: string[] }[];
  methodsSummary: string;
  caveats: string[];
};

/** LLM 结构化方法学步骤；无 key、失败或输出不合法时返回 null（调用方走确定性兜底）。 */
export async function structurePaperWithLlm(text: string): Promise<StructuredPaper | null> {
  const key = llmApiKey();
  if (!key) return null;
  try {
    const provider = createOpenAI({ apiKey: key, baseURL: deepseekBaseUrl(), name: "deepseek" });
    const model = provider.chat(process.env.DEEPSEEK_MODEL || "deepseek-chat");
    const result = await generateText({
      model,
      system: STRUCTURE_PROMPT,
      messages: [{ role: "user", content: text.slice(0, REPRODUCE_MAX_CHARS) }],
    });
    const raw = result.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    const parsed = JSON.parse(raw.slice(start, end + 1)) as Partial<StructuredPaper>;
    if (!parsed || !Array.isArray(parsed.steps)) return null;
    const steps = parsed.steps
      .filter((s) => s && typeof s.title === "string" && s.title.trim())
      .slice(0, 10)
      .map((s) => ({
        title: s.title.slice(0, 120),
        tools: Array.isArray(s.tools) ? s.tools.map(String).slice(0, 6) : [],
        dataSources: Array.isArray(s.dataSources) ? s.dataSources.map(String).slice(0, 6) : [],
      }));
    return {
      steps,
      methodsSummary: typeof parsed.methodsSummary === "string" ? parsed.methodsSummary.slice(0, 400) : "",
      caveats: Array.isArray(parsed.caveats) ? parsed.caveats.map(String).slice(0, 8) : [],
    };
  } catch {
    return null;
  }
}

/** 确定性兜底步骤（无 LLM 时）：按信号组装一条诚实的复现步骤骨架。 */
export function fallbackSteps(signals: PaperSignals, match: PaperPipelineMatch): string[] {
  const pipe = getPipeline(match.pipelineId);
  const base = defaultPlanSteps(pipe);
  const dataLine = signals.geoAccessions.length
    ? `获取数据（${signals.geoAccessions.slice(0, 4).join("、")}，来自论文公开数据源）`
    : "获取论文所用数据（论文未给出编号，需向用户确认来源）";
  const softwareLine = signals.software.length
    ? `按论文方法学执行分析（论文使用：${signals.software.slice(0, 6).join("、")}）`
    : "按论文方法学执行分析";
  return [dataLine, ...base.slice(0, 4), softwareLine, "对照论文图表核对结果并出具复现报告"];
}

export type ReproductionDraftInput = {
  userId: string;
  projectId: string;
  conversationId?: string;
  /** ProjectFile 行（含 relPath/name/sha256）。 */
  pdf: { name: string; relPath: string; sha256?: string; size?: bigint | number };
  query: string;
};

export type ReproductionDraftResult =
  | { ok: true; draft: PaperReproductionDraft }
  | { ok: false; error: string };

/**
 * 起草复现计划（不锁定、不冻结、不提交 —— 确认门控在任务卡上）。
 * 永不抛出：失败返回 ok=false + 可读原因。
 */
export async function draftPaperReproductionPlan(
  input: ReproductionDraftInput,
): Promise<ReproductionDraftResult> {
  try {
    const root = resolve(process.cwd(), "blobs");
    const abs = resolve(root, input.pdf.relPath);
    if (abs !== root && !abs.startsWith(root + sep)) {
      return { ok: false, error: "PDF 路径越界，已拒绝读取" };
    }
    let buf: Buffer;
    try {
      buf = await readFile(abs);
    } catch {
      return { ok: false, error: `无法读取 PDF「${input.pdf.name}」（可能未完整落盘）` };
    }

    const extracted = await extractPdfText(buf, { maxChars: REPRODUCE_MAX_CHARS, maxPages: 120 });
    if (!extracted.ok) return { ok: false, error: extracted.error || "PDF 解析失败" };
    if (!extracted.text.trim()) {
      return { ok: false, error: "PDF 没有可抽取的文本（可能是扫描图片型 PDF，需要 OCR），暂无法起草复现" };
    }

    const signals = extractPaperSignals(extracted.text);
    const match = mapPaperToPipeline(signals, extracted.text);
    const structured = await structurePaperWithLlm(extracted.text);

    const pipe = getPipeline(match.pipelineId);
    const steps = structured && structured.steps.length
      ? structured.steps.map((s) => s.title)
      : fallbackSteps(signals, match);

    const plan = await createA1Proposal({
      userId: input.userId,
      projectId: input.projectId,
      conversationId: input.conversationId,
      pipelineId: match.pipelineId,
      sampleCount: Math.max(1, signals.geoAccessions.length || 1),
      routeSource: "paper-reproduction",
      params: {
        goal: `复现文献${signals.title ? `《${signals.title}》` : "（PDF）"}：${input.query.slice(0, 200)}`,
        source: "paper-reproduction",
        paper: {
          name: input.pdf.name,
          sha256: input.pdf.sha256,
          bytes: input.pdf.size !== undefined ? Number(input.pdf.size) : buf.length,
          pages: extracted.pages,
          doi: signals.doiList,
          geoAccessions: signals.geoAccessions,
          sraAccessions: signals.sraAccessions,
          software: signals.software,
          title: signals.title,
        },
        methodsSummary: structured?.methodsSummary || signals.methodsText.slice(0, 400),
        reproductionSteps: structured?.steps || null,
        caveats: structured?.caveats || [],
        mappingRationale: match.rationale,
      },
    });
    await attachPlanRun(plan.id, steps);

    const doiLine = signals.doiList.length ? `，DOI ${signals.doiList[0]}` : "";
    const dataLine = signals.geoAccessions.length
      ? `；数据源 ${signals.geoAccessions.slice(0, 3).join("、")}`
      : "；论文未标注公开数据编号，确认时请补充数据来源";
    const summary =
      `已从《${signals.title || input.pdf.name}》${doiLine}抽取方法学与数据信号${dataLine}。` +
      `按${match.rationale}起草为「${pipe.name}」复现计划（草稿，未锁定不冻结积分）。` +
      (structured?.caveats?.length ? `复现风险：${structured.caveats.slice(0, 3).join("；")}。` : "");

    return {
      ok: true,
      draft: {
        planId: plan.id,
        pipelineId: match.pipelineId,
        pipelineName: pipe.name,
        steps,
        signals,
        llmSteps: Boolean(structured && structured.steps.length),
        summary,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 复现意图判定（engine 用；确定性，不依赖 LLM）。 */
export function isPaperReproductionIntent(query: string) {
  return /复现|重现|重复这篇|按这篇(文献|论文)|reproduc/i.test(query) && /文献|论文|paper|pdf|这篇文章|这篇/i.test(query)
    ? true
    : /复现|reproduc/i.test(query);
}

/** 「读/分析这篇文献」意图（无 LLM 时的确定性文献摘要分支用）。 */
export function isPaperReadingIntent(query: string) {
  return /文献|论文|paper|pdf|这篇文章|这篇/i.test(query) && /分析|讲了|读|总结|内容|方法|abstract|摘要|看完/i.test(query);
}

/** blobs 相对路径解析（与 data-tools 相同的包含性检查）。 */
export function resolveBlobRel(relPath: string) {
  return join(process.cwd(), "blobs", relPath);
}
