import {
  CLARIFICATION_VERSION,
  type ClarificationAnswer,
  type ClarificationCard,
  type ClarificationOption,
  type ClarificationQuestion,
} from "@/lib/agent/clarification-contract";

/**
 * Semantic turn planning for 智生.
 *
 * The rule engine used to reach a draft through keyword hits: any utterance that
 * survived `classifyPlanUtterance` ran the whole keyword cascade, so "FDR 是什么"
 * could match /测序/ and end in a plan card, and a half-specified request was
 * silently costed with the SKU's default sample count. This module decides, per
 * turn, whether the assistant should explain, inspect, clarify or propose — and
 * when it clarifies, which gaps are genuinely missing for the *next* step.
 *
 * Decisions come from a validated model call when one is available, and from a
 * deterministic classifier otherwise. A model answer never gets to invent
 * questions: slot vocabulary is closed, and a propose is only legal with no
 * blocking gap left.
 */

export type DialogueLanguage = "zh" | "en";
export type DialogueAction = "explain" | "inspect" | "clarify" | "propose";

export const DIALOGUE_FAMILIES = [
  "knowledge",
  "wallet",
  "catalog",
  "meta",
  "unsupported",
  "counts_differential",
  "rnaseq_generic",
  "de_visualization",
  "fastq_pipeline",
  "single_cell",
  "atac",
  "public_data",
  "literature_read",
  "literature_reproduce",
  "troubleshoot",
] as const;
export type DialogueFamily = (typeof DIALOGUE_FAMILIES)[number];

export const DIALOGUE_SLOTS = [
  "data_source",
  "comparison",
  "group_column",
  "de_table",
  "de_columns",
  "fastq_input",
  "species",
  "single_cell_input",
  "atac_input",
  "accession",
  "pdf",
  "goal",
] as const;
export type DialogueSlotId = (typeof DIALOGUE_SLOTS)[number];

/** Real, owner-scoped project state. Never guessed from the transcript. */
export type ProjectFacts = {
  countsFiles: string[];
  metadataFiles: string[];
  otherTables: string[];
  deTables: string[];
  /** Header row of each inspected table, keyed by file name. */
  tableColumns: Record<string, string[]>;
  fastqSamples: number;
  pairedFastqSamples: number;
  pdfs: string[];
  documents: string[];
  metadataColumns: string[];
  metadataGroupColumn: string | null;
  metadataGroupCount: number;
  /** Latest failed job of this user, if any — a revise target, not a draft. */
  failedJobId: string | null;
  failedJobPipelineId: string | null;
};

export function emptyFacts(): ProjectFacts {
  return {
    countsFiles: [],
    metadataFiles: [],
    otherTables: [],
    deTables: [],
    tableColumns: {},
    fastqSamples: 0,
    pairedFastqSamples: 0,
    pdfs: [],
    documents: [],
    metadataColumns: [],
    metadataGroupColumn: null,
    metadataGroupCount: 0,
    failedJobId: null,
    failedJobPipelineId: null,
  };
}

export function hasAnyData(facts: ProjectFacts): boolean {
  return Boolean(
    facts.countsFiles.length ||
      facts.metadataFiles.length ||
      facts.otherTables.length ||
      facts.deTables.length ||
      facts.fastqSamples ||
      facts.pdfs.length ||
      facts.documents.length,
  );
}

type SlotOptionSpec = { id: string; labelZh: string; labelEn: string };

export type SlotSpec = {
  id: DialogueSlotId;
  type: "single" | "multiple" | "text";
  required: boolean;
  allowCustomAnswer: boolean;
  titleZh: string;
  titleEn: string;
  options: SlotOptionSpec[];
};

const SLOTS: Record<DialogueSlotId, SlotSpec> = {
  data_source: {
    id: "data_source",
    type: "single",
    required: true,
    allowCustomAnswer: true,
    titleZh: "这次用什么数据？",
    titleEn: "What data should this run use?",
    options: [
      { id: "counts", labelZh: "我上传表达矩阵（counts）", labelEn: "a count matrix I will upload" },
      { id: "fastq", labelZh: "我上传 FASTQ 原始读段", labelEn: "FASTQ reads I will upload" },
      { id: "de_table", labelZh: "我已有算好的差异表", labelEn: "a differential table I already have" },
      { id: "public", labelZh: "用公共数据（GEO/SRA）", labelEn: "public data (GEO/SRA)" },
    ],
  },
  comparison: {
    id: "comparison",
    type: "text",
    required: true,
    allowCustomAnswer: true,
    titleZh: "要比较哪两组？",
    titleEn: "Which two groups should be compared?",
    options: [],
  },
  group_column: {
    id: "group_column",
    type: "single",
    required: true,
    allowCustomAnswer: true,
    titleZh: "样本分组写在哪一列？",
    titleEn: "Which column holds the sample groups?",
    options: [],
  },
  de_table: {
    id: "de_table",
    type: "single",
    required: true,
    allowCustomAnswer: true,
    titleZh: "用哪张差异表画图？",
    titleEn: "Which differential table should be plotted?",
    options: [],
  },
  de_columns: {
    id: "de_columns",
    type: "text",
    required: true,
    allowCustomAnswer: true,
    titleZh: "log2FC 与 padj 分别是哪两列？",
    titleEn: "Which columns hold log2FC and padj?",
    options: [],
  },
  fastq_input: {
    id: "fastq_input",
    type: "single",
    required: true,
    allowCustomAnswer: true,
    titleZh: "原始读段从哪来？",
    titleEn: "Where do the raw reads come from?",
    options: [
      { id: "upload", labelZh: "我马上上传 FASTQ", labelEn: "I will upload FASTQ now" },
      { id: "public", labelZh: "公共数据库（需要 accession）", labelEn: "a public archive (with accession)" },
    ],
  },
  species: {
    id: "species",
    type: "single",
    required: true,
    allowCustomAnswer: true,
    titleZh: "物种与参考基因组用哪个？",
    titleEn: "Which organism and reference build?",
    options: [
      { id: "human", labelZh: "人 GRCh38", labelEn: "human GRCh38" },
      { id: "mouse", labelZh: "小鼠 GRCm39", labelEn: "mouse GRCm39" },
    ],
  },
  single_cell_input: {
    id: "single_cell_input",
    type: "single",
    required: true,
    allowCustomAnswer: true,
    titleZh: "单细胞数据是什么格式？",
    titleEn: "What format is the single-cell data?",
    options: [
      { id: "tenx", labelZh: "10x 矩阵目录（barcodes/features/matrix）", labelEn: "10x matrix directory" },
      { id: "h5", labelZh: "10x .h5", labelEn: "10x .h5" },
      { id: "counts", labelZh: "普通基因×细胞 counts 表", labelEn: "a gene × cell counts table" },
    ],
  },
  atac_input: {
    id: "atac_input",
    type: "single",
    required: true,
    allowCustomAnswer: true,
    titleZh: "ATAC/ChIP 的输入是哪一种？",
    titleEn: "What is the ATAC/ChIP input?",
    options: [
      { id: "fastq", labelZh: "FASTQ 读段", labelEn: "FASTQ reads" },
      { id: "bam", labelZh: "已比对 BAM", labelEn: "aligned BAM" },
      { id: "peaks", labelZh: "peak 矩阵", labelEn: "a peak matrix" },
    ],
  },
  accession: {
    id: "accession",
    type: "text",
    required: true,
    allowCustomAnswer: true,
    titleZh: "数据集编号或检索目标是什么？",
    titleEn: "Which accession or search target should I use?",
    options: [],
  },
  pdf: {
    id: "pdf",
    type: "text",
    required: true,
    allowCustomAnswer: true,
    titleZh: "论文 PDF 是哪一个？",
    titleEn: "Which paper PDF should I read?",
    options: [],
  },
  goal: {
    id: "goal",
    type: "text",
    required: true,
    allowCustomAnswer: true,
    titleZh: "你想先拿到什么结果？",
    titleEn: "What result do you want first?",
    options: [],
  },
};

export type DecisionSource = "model" | "heuristic" | "heuristic_after_model";

export type DialogueDecision = {
  action: DialogueAction;
  family: DialogueFamily;
  /** Topic key. A new turn on a different topic supersedes the old card. */
  topic: string;
  language: DialogueLanguage;
  /** Blocking gaps only — what the next step truly cannot start without. */
  missing: DialogueSlotId[];
  /** Pipeline the proposal targets; engine still applies its own gates. */
  pipelineId?: string;
  reason: string;
  source: DecisionSource;
};

export type DecideInput = {
  query: string;
  facts: ProjectFacts;
  /** Answers already persisted for this topic (server-loaded). */
  answered?: ClarificationAnswer[];
  /** Canonical answers of the submission being handled this turn. */
  answers?: ClarificationAnswer[];
  /** Slots the pending card already asked and the user answered. */
  answeredSlots?: DialogueSlotId[];
  /** Family of the card being answered (topic key prefix), when applicable. */
  familyHint?: DialogueFamily;
  mode?: string;
  /** Statements typed as a lock/approve utterance never reach the policy. */
  fromClarification?: boolean;
};

/** Family encoded in a stored topic key (`family:anchor`), if it is valid. */
export function familyFromTopic(topic: string | undefined): DialogueFamily | undefined {
  if (!topic) return undefined;
  const head = topic.split(":")[0];
  return (DIALOGUE_FAMILIES as readonly string[]).includes(head) ? (head as DialogueFamily) : undefined;
}

function answerOption(input: DecideInput, slot: DialogueSlotId): string | null {
  const answer = (input.answers ?? []).find((entry) => entry.questionId === slot);
  const first = answer?.optionIds?.[0];
  return typeof first === "string" ? first : null;
}

function hasFamilyData(family: DialogueFamily, facts: ProjectFacts): boolean {
  switch (family) {
    case "fastq_pipeline":
      return facts.fastqSamples > 0;
    case "single_cell":
      return (
        facts.countsFiles.length > 0 ||
        facts.otherTables.some((file) => /\.(mtx|h5|h5ad|loom)$/i.test(file)) ||
        facts.otherTables.some((file) => /barcode|feature|matrix/i.test(file))
      );
    case "atac":
      return facts.fastqSamples > 0 || facts.otherTables.length > 0;
    case "de_visualization":
      return facts.deTables.length > 0;
    case "counts_differential":
    case "rnaseq_generic":
      return facts.countsFiles.length > 0;
    default:
      return true;
  }
}

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
export function detectLanguage(query: string): DialogueLanguage {
  return CJK.test(query) ? "zh" : "en";
}

/**
 * A bare continuation utterance — the user wants the conversation's current
 * topic to move on ("继续/开始吧/go ahead"), not to start a new one. The engine
 * uses this to resume the live clarification topic together with that topic's
 * persisted answers, so an answered-card-then-uploaded flow can actually
 * proceed instead of falling through to meta/inspect and stalling (WB1A
 * multi-turn continuity). Full match only: "继续教育" or "继续用单细胞做聚类" is
 * a fresh request, not a bare continuation.
 */
const BARE_CONTINUATION_RE =
  /^(?:好的?|好|行|可以|嗯|恩|那就|那)?[，,。!！\s]*(?:继续|接着|接着来|开始吧|可以开始|就这么开始|就这么办|跑吧|分析吧|开始分析|go\s+ahead|proceed|continue)\s*[。.!！]?$/i;
export function isBareContinuation(query: string): boolean {
  return BARE_CONTINUATION_RE.test(query.trim());
}

const KNOWLEDGE_RE =
  /是什么|什么是|为什么|为何|原理|区别|差别|解释|含义|定义|怎么理解|如何理解|怎么选|如何选择|适用|能不能用|what\s+is|what\s+are|why\s|how\s+does|how\s+do\s+i|difference\s+between|explain|meaning\s+of|when\s+should\s+i\s+use/i;
const DATA_OWNERSHIP_RE =
  /我的|我上传|我们上传|这批|这份|这个表|这些文件|刚才的|my\s+(data|files?|table|matrix)|our\s+data|uploaded|the\s+file\s+i|this\s+table/i;
const RUN_RE = /跑|做|分析|起草|提交|run\b|analyz|analys|pipeline|流程|plot|画/i;

const WALLET_RE = /积分|钱包|余额|credits?\b|wallet|balance/i;
const CATALOG_RE = /能做什么|能干什么|有哪些|价目|价格|多少钱|目录|服务清单|what\s+can\s+you\s+do|catalog|pricing|price/i;
const TROUBLESHOOT_RE = /失败|报错|出错|日志|为什么跑不|failed|error|log\b|crash/i;
const REVISE_RE = /修订|重跑|重试|再跑|修复计划|revise|rerun|retry/i;
const LIT_REPRO_RE = /复现|reproduc/i;
const LIT_READ_RE = /这篇文献|这篇论文|文献|论文|paper|pdf|preprint/i;
const PLOT_RE = /火山|volcano|热图|heatmap|散点|scatter|\bpca\b|画图|绘图|plot|figure|chart/i;
const FASTQ_RE = /fastq|\.fq\b|\bfq\b|原始读段|原始数据|raw\s+reads|reads|测序读段/i;
const SCRNA_RE = /单细胞|scrna|single[-\s]?cell|10x|barcode|umap/i;
const ATAC_RE = /\batac\b|chip[-\s]?seq|cut&?run|peak/i;
const PUBLIC_RE = /公共数据|公共数据库|geo\b|sra\b|ena\b|accession|gse\d+|public\s+data|download\s+from/i;
const COUNTS_RE = /counts?|count\s+matrix|表达矩阵|表达量|转录组|rna[-\s]?seq|差异|deg\b|deseq|edger|limma/i;
const UNSUPPORTED_RE = /蛋白(质)?结构预测|alphafold|分子对接|docking|冷冻电镜|cryo[-\s]?em/i;
const NON_MODEL_SPECIES_RE = /斑马鱼|zebrafish|大鼠|\brat\b|拟南芥|arabidopsis|酵母|yeast|猪\b|pig\b|牛\b|cattle|鸡\b|chicken|非模式|non[-\s]?model/i;

export function classifyFamily(input: DecideInput): DialogueFamily {
  const q = input.query;
  const hinted = input.familyHint;
  if (hinted) {
    // Answering a card keeps the topic; only an explicit data-source choice may
    // move it (public archive / finished DE table / FASTQ reads).
    const choice = answerOption(input, "data_source") ?? answerOption(input, "fastq_input");
    if (choice === "public") return "public_data";
    if (choice === "de_table") return "de_visualization";
    if (choice === "fastq" || choice === "upload") return "fastq_pipeline";
    return hinted;
  }
  if (WALLET_RE.test(q)) return "wallet";
  if (TROUBLESHOOT_RE.test(q) && REVISE_RE.test(q)) return "troubleshoot";
  if (LIT_REPRO_RE.test(q)) return "literature_reproduce";
  if (KNOWLEDGE_RE.test(q) && !DATA_OWNERSHIP_RE.test(q) && !RUN_RE.test(q)) return "knowledge";
  if (UNSUPPORTED_RE.test(q)) return "unsupported";
  if (LIT_READ_RE.test(q) && !PLOT_RE.test(q)) return "literature_read";
  if (TROUBLESHOOT_RE.test(q)) return "troubleshoot";
  if (CATALOG_RE.test(q)) return "catalog";
  if (PLOT_RE.test(q)) return "de_visualization";
  if (SCRNA_RE.test(q)) return "single_cell";
  if (ATAC_RE.test(q)) return "atac";
  if (FASTQ_RE.test(q)) return "fastq_pipeline";
  if (PUBLIC_RE.test(q)) return "public_data";
  if (COUNTS_RE.test(q)) return input.facts.countsFiles.length ? "counts_differential" : "rnaseq_generic";
  return "meta";
}

function deColumnsKnown(facts: ProjectFacts): { table: string; log2fc: boolean; padj: boolean } | null {
  for (const table of facts.deTables) {
    const columns = (facts.tableColumns[table] || []).map((c) => c.toLowerCase());
    if (!columns.length) return null;
    const log2fc = columns.some((c) => /^log2.?fc|logfc|log2foldchange/.test(c));
    const padj = columns.some((c) => /^(padj|adj\.?p|fdr|q.?value|p.?adjust)/.test(c));
    return { table, log2fc, padj };
  }
  return null;
}

/** Blocking gaps for the family. An empty array means the turn may propose. */
export function blockingMissing(input: DecideInput, family: DialogueFamily): DialogueSlotId[] {
  const { facts } = input;
  const q = input.query;
  switch (family) {
    case "counts_differential": {
      if (!facts.countsFiles.length) return ["data_source"];
      if (!facts.metadataFiles.length) return ["comparison"];
      if (facts.metadataGroupColumn && facts.metadataGroupCount >= 2) return [];
      return ["group_column"];
    }
    case "rnaseq_generic": {
      if (!facts.countsFiles.length && !facts.fastqSamples && !facts.deTables.length) return ["data_source"];
      if (!facts.metadataFiles.length && facts.countsFiles.length) return ["comparison"];
      return [];
    }
    case "de_visualization": {
      if (!facts.deTables.length) {
        if (facts.otherTables.length) return ["de_table"];
        return ["de_table"];
      }
      const known = deColumnsKnown(facts);
      if (known && known.log2fc && known.padj) return [];
      if (known && (!known.log2fc || !known.padj)) return ["de_columns"];
      return [];
    }
    case "fastq_pipeline": {
      if (!facts.fastqSamples) {
        const choice = answerOption(input, "fastq_input");
        if (choice === "upload") return [];
        if (choice === "public") return ["accession"];
        return ["fastq_input"];
      }
      if (NON_MODEL_SPECIES_RE.test(q)) return ["species"];
      return [];
    }
    case "single_cell": {
      if (!hasFamilyData("single_cell", facts)) return ["single_cell_input", "species"];
      return [];
    }
    case "atac": {
      if (!hasFamilyData("atac", facts)) return ["atac_input", "species"];
      return [];
    }
    case "public_data": {
      if (/gse\d+|gsm\d+|prjna\d+|srr\d+|e-mtab/i.test(q)) return [];
      return ["accession"];
    }
    case "literature_reproduce":
      return facts.pdfs.length ? [] : ["pdf"];
    case "literature_read":
    case "knowledge":
    case "wallet":
    case "catalog":
    case "meta":
    case "unsupported":
      return [];
    case "troubleshoot":
      return [];
    default:
      return [];
  }
}

const FAMILY_PIPELINE: Partial<Record<DialogueFamily, string>> = {
  counts_differential: "bulk-rnaseq-v1",
  rnaseq_generic: "bulk-rnaseq-v1",
  de_visualization: "plot-agent-v1",
  fastq_pipeline: "bulk-rnaseq-fastq-v1",
  single_cell: "scrna-seq-v1",
  atac: "atac-bulk-v1",
};

/** Families whose next step is a read/compute on data we actually hold. */
const PROPOSE_FAMILIES: ReadonlySet<DialogueFamily> = new Set([
  "counts_differential",
  "rnaseq_generic",
  "de_visualization",
  "fastq_pipeline",
  "single_cell",
  "atac",
  "literature_reproduce",
  "troubleshoot",
]);

export function topicFor(input: DecideInput, family: DialogueFamily): string {
  const anchor = [
    factsAnchor(input.facts),
    /gse\d+/i.exec(input.query)?.[0]?.toLowerCase() ?? "",
  ]
    .filter(Boolean)
    .join("|");
  return `${family}:${anchor || "none"}`;
}

function factsAnchor(facts: ProjectFacts): string {
  return [
    facts.countsFiles[0] ?? "",
    facts.deTables[0] ?? "",
    facts.fastqSamples ? `fastq${facts.fastqSamples}` : "",
    facts.pdfs[0] ?? "",
  ]
    .filter(Boolean)
    .join(",");
}

function actionFor(input: DecideInput, family: DialogueFamily, missing: DialogueSlotId[]): DialogueAction {
  if (family === "knowledge" || family === "unsupported") return "explain";
  if (family === "troubleshoot") return input.facts.failedJobId ? "propose" : "inspect";
  // No downloader is wired: without an accession we ask for one, with one we
  // answer honestly instead of drafting a run that cannot fetch the data.
  if (family === "public_data") return missing.length ? "clarify" : "inspect";
  if (!PROPOSE_FAMILIES.has(family)) return "inspect";
  if (missing.length) return "clarify";
  // No data yet: a draft would have to invent inputs, so stay read-only.
  if (!hasFamilyData(family, input.facts)) return "inspect";
  return "propose";
}

export function decideDialogueHeuristic(input: DecideInput): DialogueDecision {
  const family = classifyFamily(input);
  const answered = new Set(input.answeredSlots ?? []);
  const missing = blockingMissing(input, family).filter((slot) => !answered.has(slot));
  const action = actionFor(input, family, missing);
  const language = detectLanguage(input.query);
  return {
    action,
    family,
    topic: topicFor(input, family),
    language,
    missing: action === "clarify" ? missing : [],
    ...(FAMILY_PIPELINE[family] ? { pipelineId: FAMILY_PIPELINE[family] } : {}),
    reason: `${family} → ${action}${missing.length ? ` (missing ${missing.join(",")})` : ""}`,
    source: "heuristic",
  };
}

/* ------------------------------------------------------------------ *
 * Model-assisted decision (validated, never trusted for authority)
 * ------------------------------------------------------------------ */

const ACTIONS: readonly DialogueAction[] = ["explain", "inspect", "clarify", "propose"];
const LANGUAGES: readonly DialogueLanguage[] = ["zh", "en"];
const ANSWERABLE_FAMILIES = DIALOGUE_FAMILIES;

/** Slots a family may legitimately ask about; anything else is rejected. */
export function allowedSlotsFor(family: DialogueFamily): DialogueSlotId[] {
  const base = blockingMissing(
    { query: "", facts: emptyFacts() },
    family,
  );
  const extra: Record<string, DialogueSlotId[]> = {
    counts_differential: ["data_source", "comparison", "group_column"],
    rnaseq_generic: ["data_source", "comparison", "species"],
    de_visualization: ["de_table", "de_columns"],
    fastq_pipeline: ["fastq_input", "species", "accession"],
    single_cell: ["single_cell_input", "species", "comparison"],
    atac: ["atac_input", "species", "comparison"],
    public_data: ["accession", "comparison"],
    literature_reproduce: ["pdf"],
    troubleshoot: ["goal"],
  };
  return [...new Set([...base, ...(extra[family] ?? [])])];
}

export function buildDecisionPrompt(input: DecideInput): string {
  const facts = input.facts;
  const summary = [
    `counts files: ${facts.countsFiles.join(", ") || "none"}`,
    `metadata files: ${facts.metadataFiles.join(", ") || "none"}`,
    `other tables: ${facts.otherTables.join(", ") || "none"}`,
    `differential tables: ${facts.deTables.join(", ") || "none"}`,
    `fastq samples: ${facts.fastqSamples} (paired ${facts.pairedFastqSamples})`,
    `pdfs: ${facts.pdfs.join(", ") || "none"}`,
    `documents: ${facts.documents.join(", ") || "none"}`,
    `metadata columns: ${facts.metadataColumns.join(", ") || "unknown"}`,
    `group column: ${facts.metadataGroupColumn ?? "unknown"} (${facts.metadataGroupCount} groups)`,
    `failed job: ${facts.failedJobId ?? "none"}`,
    `answered slots: ${(input.answeredSlots ?? []).join(", ") || "none"}`,
  ].join("\n");
  return [
    "你是对话规划器。只输出 JSON，不要解释。",
    'JSON: {"action":"explain|inspect|clarify|propose","family":"<family>","topic":"<short key>","language":"zh|en","missing":["<slot>"],"reason":"<short>"}',
    `family ∈ ${DIALOGUE_FAMILIES.join(" | ")}`,
    `slot ∈ ${DIALOGUE_SLOTS.join(" | ")}`,
    "规则：",
    "- explain：知识/概念问题，直接回答，不建计划。",
    "- inspect：需要先只读查看已有文件/日志/余额/目录，或当前没有可推进的数据。",
    "- clarify：要推进分析但缺关键信息；missing 只列出真正卡住下一步的项（1-3 个），已答的不要再列。",
    "- propose：信息足够，可以起草计划；propose 时 missing 必须为空。",
    "- 不要把所有问题都当成 RNA 全流程；已有差异表只画图就不要要求 FASTQ。",
    `当前项目实况：\n${summary}`,
  ].join("\n");
}

function identifierish(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(value);
}

/** Strict validation of a model-produced decision. Returns null → degrade. */
export function parseModelDecision(raw: string, input: DecideInput): DialogueDecision | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const value = parsed as Record<string, unknown>;
  const keys = Object.keys(value);
  if (keys.some((key) => !["action", "family", "topic", "language", "missing", "reason"].includes(key))) return null;
  if (typeof value.action !== "string" || !ACTIONS.includes(value.action as DialogueAction)) return null;
  if (typeof value.family !== "string" || !ANSWERABLE_FAMILIES.includes(value.family as DialogueFamily)) return null;
  if (typeof value.language !== "string" || !LANGUAGES.includes(value.language as DialogueLanguage)) return null;
  if (typeof value.topic !== "string" || !identifierish(value.topic)) return null;
  if (value.reason !== undefined && (typeof value.reason !== "string" || value.reason.length > 300)) return null;
  const action = value.action as DialogueAction;
  const family = value.family as DialogueFamily;
  const language = value.language as DialogueLanguage;

  const rawMissing = value.missing ?? [];
  if (!Array.isArray(rawMissing) || rawMissing.length > 6) return null;
  if (!rawMissing.every((slot) => typeof slot === "string" && DIALOGUE_SLOTS.includes(slot as DialogueSlotId))) return null;
  const allowed = allowedSlotsFor(family);
  const missing = [...new Set(rawMissing as DialogueSlotId[])];
  if (missing.some((slot) => !allowed.includes(slot))) return null;
  if (new Set(rawMissing).size !== rawMissing.length) return null;
  if (action === "propose" && missing.length) return null;
  // A model may not propose against data the project does not hold: that is how
  // a "default 6 samples" draft used to appear from nowhere.
  if (action === "propose" && !hasFamilyData(family, input.facts)) return null;
  // A propose is only legal for families whose next step is a draft, and only
  // when the *server-side* gap check is empty. The model saying `missing: []`
  // cannot override what the project facts actually lack (e.g. counts with no
  // metadata must still ask for the comparison), so we re-run blockingMissing
  // here rather than trusting the model's own list.
  if (action === "propose") {
    if (!PROPOSE_FAMILIES.has(family)) return null;
    const realGaps = blockingMissing(input, family).filter((slot) => !new Set(input.answeredSlots ?? []).has(slot));
    if (realGaps.length) return null;
  }
  if (action === "clarify") {
    if (!missing.length) return null;
    if (!PROPOSE_FAMILIES.has(family) && family !== "troubleshoot" && family !== "public_data") return null;
  }
  if (action === "explain" && family !== "knowledge" && family !== "unsupported") return null;

  return {
    action,
    family,
    topic: value.topic,
    language,
    missing: action === "clarify" ? missing : [],
    ...(FAMILY_PIPELINE[family] ? { pipelineId: FAMILY_PIPELINE[family] } : {}),
    reason: typeof value.reason === "string" ? value.reason : "model",
    source: "model",
  };
}

/* ------------------------------------------------------------------ *
 * Clarification card construction (server-authored, persisted)
 * ------------------------------------------------------------------ */

const CARD_COPY = {
  zh: {
    title: "开始前还差几项信息",
    description: (found: string) => (found ? `我已经看到：${found}。只问还没确认的部分。` : "还缺少可以推进的输入，确认后我再起草计划。"),
    optionsHint: "（推荐项只是提示，不会自动选中或提交）",
  },
  en: {
    title: "A few details before I start",
    description: (found: string) => (found ? `I can already see: ${found}. I will only ask what is still unclear.` : "There is not enough input to proceed yet. Confirm these and I will draft the plan."),
    optionsHint: "(recommendations are hints only — nothing is auto-selected or submitted)",
  },
} as const;

function foundSummary(facts: ProjectFacts, language: DialogueLanguage): string {
  const bits: string[] = [];
  if (facts.countsFiles.length) bits.push(facts.countsFiles.slice(0, 3).join("、"));
  if (facts.metadataFiles.length) bits.push(facts.metadataFiles.slice(0, 2).join("、"));
  if (facts.deTables.length) bits.push(facts.deTables.slice(0, 2).join("、"));
  if (facts.fastqSamples) bits.push(`${facts.fastqSamples} ${language === "zh" ? "个 FASTQ 样本" : "FASTQ samples"}`);
  if (facts.pdfs.length) bits.push(facts.pdfs.slice(0, 2).join("、"));
  return bits.join(language === "zh" ? "；" : "; ");
}

function optionsForSlot(slot: SlotSpec, input: DecideInput, language: DialogueLanguage): ClarificationOption[] {
  const facts = input.facts;
  if (slot.id === "group_column") {
    return facts.metadataColumns
      .slice(0, 8)
      .map((column) => ({ id: `col_${column.replace(/[^A-Za-z0-9_.:-]/g, "_")}`, label: column }));
  }
  if (slot.id === "de_table") {
    return facts.deTables.slice(0, 8).map((file, index) => ({ id: `de_${index + 1}`, label: file }));
  }
  return slot.options.map((option) => ({ id: option.id, label: language === "zh" ? option.labelZh : option.labelEn }));
}

/** Card id is generated server-side; never accepted from the client. */
export function newClarificationCardId(): string {
  return `cl_${globalThis.crypto.randomUUID()}`;
}

export function buildClarificationCard(
  decision: DialogueDecision,
  input: DecideInput,
  cardId: string = newClarificationCardId(),
): ClarificationCard {
  const language = decision.language;
  const copy = CARD_COPY[language];
  const slots = decision.missing.map((slot) => SLOTS[slot]).filter(Boolean);
  const questions: ClarificationQuestion[] = slots.slice(0, 6).map((slot) => {
    const options = optionsForSlot(slot, input, language);
    const isText = slot.type === "text" || options.length === 0;
    return {
      id: slot.id,
      title: language === "zh" ? slot.titleZh : slot.titleEn,
      type: isText ? "text" : slot.type,
      required: slot.required,
      allowCustomAnswer: isText ? true : slot.allowCustomAnswer,
      options: isText ? [] : options,
    };
  });
  return {
    kind: "clarification",
    version: CLARIFICATION_VERSION,
    id: cardId,
    title: copy.title,
    description: copy.description(foundSummary(input.facts, language)),
    questions,
  };
}

/** Prose that accompanies the card. Bilingual, no approval boilerplate. */
export function clarificationReply(
  decision: DialogueDecision,
  card: ClarificationCard,
  facts: ProjectFacts,
): string {
  const zh = decision.language === "zh";
  const asked = card.questions.map((q) => q.title).join(zh ? "；" : "; ");
  const found = foundSummary(facts, decision.language);
  if (zh) {
    const head =
      decision.family === "literature_reproduce"
        ? "要复现文献，我还需要论文本身。"
        : decision.family === "rnaseq_generic"
          ? "我先不猜数据，也不按默认样本数开价。"
          : "我先确认还缺的信息，不按默认流程硬跑。";
    return `${head}${found ? `我在项目里看到：${found}。` : ""}这一轮只问：${asked}。回答后我再按实际数据起草计划。`;
  }
  const head =
    decision.family === "literature_reproduce"
      ? "To reproduce the paper I need the paper itself."
      : decision.family === "rnaseq_generic"
        ? "I will not guess your data or price a default sample count."
        : "Let me confirm what is still missing instead of running a fixed default pipeline.";
  return `${head}${found ? ` I can see: ${found}.` : ""} This turn I only ask: ${asked}. Once answered I will draft from your real data.`;
}

/** Honest copy for explain turns without a model reply. */
export function explainFallback(decision: DialogueDecision, query: string): string {
  const zh = decision.language === "zh";
  if (decision.family === "unsupported") {
    return zh
      ? "这个问题超出平台当前已接通的能力（例如蛋白结构预测/对接/冷冻电镜重建）。我不会伪造结果或给出未验证的结构。可以改做表达、变异、表观或图表类分析。"
      : "This is outside what the platform actually runs today (for example structure prediction, docking or cryo-EM reconstruction). I will not fabricate a result. Expression, variant, epigenomic or figure work is available.";
  }
  return zh
    ? `这是概念问题，我先直接解释，不会因此起草计划或冻结积分。关于「${query.slice(0, 60)}」，可以继续问我具体指标或实验设计上的取舍。`
    : `This is a conceptual question, so I answer it directly — no plan, no credits. Ask me about the specific metric or design trade-off in “${query.slice(0, 60)}” and I will go deeper.`;
}
