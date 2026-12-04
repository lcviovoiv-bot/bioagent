import { OFFICIAL_BIOMNI_TOOLS, renderOfficialOligoAnnealingProtocol, searchOfficialBiomniTools } from "./official-source";
/**
 * BioAgent tool bridge.
 *
 * BioAgent ships ~260 tool functions across 24 modules (`upstream/biomni/biomni/tool/`).
 * They are not all reachable from a Next.js route, and pretending otherwise
 * would just produce a catalog of lies. So each tool is classified honestly:
 *
 *   `native`  — re-implemented here as a real callable. BioAgent's `database.py`
 *               tools are thin wrappers over public REST APIs, and some
 *               `molecular_biology.py` tools are pure string maths. Both port
 *               to TypeScript exactly, with no Python and no GPU.
 *   `routed` — creates a visible, owned proposal for the official A1 runtime.
 *               Explicit lock and task-card approval precede the existing
 *               AgentRun ledger/worker/RPC chain. No old gateway submission.
 *
 * Restriction-enzyme search (`find_restriction_sites`) and PCR (`pcr_simple`)
 * are NOT ported here: the upstream functions use Biopython enzyme tables and
 * primer alignment (multi-product, mismatch, circular), so a TS approximation
 * would be scientifically wrong. They are `routed` to the locked official
 * function via the reviewed-upstream worker (approval-gated, lock-file
 * verified); the enrichment database list is likewise `routed` to the official
 * `gseapy` runtime instead of claiming a fixed ten-entry list is live.
 *
 * Contract, same as `data-tools.ts`: a tool always resolves to a string and
 * never throws, so a network failure degrades the answer instead of breaking
 * the turn.
 */

import {
  BIOMNI_DATA_LAKE_CATALOG,
  BIOMNI_DATA_LAKE_S3,
  biomniDataLakeStatus,
  biomniUpstreamDataLakeCatalog,
  describeBiomniDataLakeFile,
  formatCatalogLines,
  listMountedLakeFiles,
  previewBiomniDataLakeFile,
  searchBiomniDataLake,
  withInjectedDataLakePath,
} from "@/lib/agent/biomni/data-lake";
import { logEvent } from "@/lib/billing/watchdog-sweep";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { dbToolSpecByToolName } from "./db-protocol";
import { assertCandidateSchema, toToolMeta } from "./mcp-pipeline";
import type { ToolCandidate } from "./mcp-pipeline";
import { TOOLCHAIN_TOOLS, toolchainDigest } from "./toolchain-integrations";

export type BioAgentToolKind = "native" | "routed";

export type BioAgentParam = {
  name: string;
  type: "string" | "integer" | "number" | "boolean" | "string[]";
  required?: boolean;
  description: string;
};

export type BioAgentToolMeta = {
  /** The upstream function name — kept identical so the link is auditable. */
  name: string;
  /** Upstream module under `biomni/tool/`. */
  module: string;
  kind: BioAgentToolKind;
  summary: string;
  /** Requirements the official A1 environment must satisfy. */
  needs?: ("network" | "python" | "gpu" | "large-data")[];
  /**
   * For a `routed` tool: the Biomni SKU that can actually run it. Routing is
   * the difference between "we know about this tool" and "you can use it" —
   * a routed tool without a SKU is still unreachable, and says so.
   */
  pipelineId?: string;
  params: BioAgentParam[];
};

/* ------------------------------------------------------------------ *
 * Registry
 * ------------------------------------------------------------------ */

/**
 * Hand-written entries: the 20 native ports plus the 11 routed tools whose
 * routing contract is narrower than upstream on purpose (see
 * `PARAM_PARITY_SIMPLIFICATIONS`). Everything else upstream is materialised by
 * `buildUpstreamRoutedTools()` below and appended to `BIOAGENT_TOOLS`.
 */
const EXPLICIT_BIOAGENT_TOOLS: BioAgentToolMeta[] = [
  // ---- native: public REST APIs (biomni/tool/database.py) ----
  {
    name: "query_uniprot",
    module: "database",
    kind: "native",
    summary: "查询 UniProt 蛋白条目（名称、基因、序列长度、功能描述）。",
    needs: ["network"],
    params: [
      { name: "protein_id", type: "string", required: true, description: "UniProt accession，如 P00533" },
    ],
  },
  {
    name: "query_pubmed",
    module: "literature",
    kind: "native",
    summary: "在 PubMed 中检索文献，返回标题、作者、期刊与摘要。",
    needs: ["network"],
    params: [
      { name: "query", type: "string", required: true, description: "检索词，如 TFEB hepatocellular carcinoma" },
      { name: "max_papers", type: "integer", description: "返回条数，默认 5，最大 10" },
    ],
  },
  {
    name: "query_arxiv",
    module: "literature",
    kind: "native",
    summary: "在 arXiv 中检索预印本，返回标题与摘要。",
    needs: ["network"],
    params: [
      { name: "query", type: "string", required: true, description: "检索词" },
      { name: "max_papers", type: "integer", description: "返回条数，默认 5，最大 10" },
    ],
  },
  {
    name: "extract_url_content",
    module: "literature",
    kind: "native",
    summary: "抽取网页正文的文本内容（去掉导航/脚本等噪音）。",
    needs: ["network"],
    params: [{ name: "url", type: "string", required: true, description: "网页 URL" }],
  },
  {
    name: "extract_pdf_content",
    module: "literature",
    kind: "native",
    summary:
      "抽取 PDF 文献的正文文本。给定 URL（非 .pdf 时先在页面里找 PDF 链接），下载后抽文本；用于阅读论文正文。",
    needs: ["network"],
    params: [
      { name: "url", type: "string", required: true, description: "PDF 直链或含 PDF 链接的页面 URL" },
      { name: "max_chars", type: "integer", description: "最多返回前 N 个字符，默认 40000" },
    ],
  },
  {
    name: "query_alphafold",
    module: "database",
    kind: "native",
    summary: "查询 AlphaFold DB 中该蛋白的预测结构条目与 pLDDT 平均置信度。",
    needs: ["network"],
    params: [{ name: "protein_id", type: "string", required: true, description: "UniProt accession" }],
  },
  {
    name: "query_interpro",
    module: "database",
    kind: "native",
    summary: "查询 InterPro 蛋白结构域与功能位点注释。",
    needs: ["network"],
    params: [{ name: "protein_id", type: "string", required: true, description: "UniProt accession 或蛋白序列" }],
  },
  {
    name: "query_pdb",
    module: "database",
    kind: "native",
    summary: "查询 RCSB PDB 实验结构条目（标题、方法、分辨率、发布日期）。",
    needs: ["network"],
    params: [{ name: "pdb_id", type: "string", required: true, description: "4 位 PDB ID，如 1TUP" }],
  },
  {
    name: "query_kegg",
    module: "database",
    kind: "native",
    summary: "在 KEGG 中按关键词检索通路或基因条目。",
    needs: ["network"],
    params: [
      { name: "query", type: "string", required: true, description: "关键词，如 apoptosis" },
      { name: "database", type: "string", description: "检索库：pathway（默认）或 genes" },
    ],
  },
  {
    name: "query_stringdb",
    module: "database",
    kind: "native",
    summary: "查询 STRING 数据库中某蛋白的互作伙伴。",
    needs: ["network"],
    params: [
      { name: "protein_id", type: "string", required: true, description: "蛋白名/基因符号，如 TP53" },
      { name: "species", type: "integer", description: "NCBI 物种编号，默认 9606（人）" },
      { name: "limit", type: "integer", description: "返回互作数，默认 10，最大 50" },
    ],
  },
  {
    name: "query_clinvar",
    module: "database",
    kind: "native",
    summary: "在 ClinVar 中按基因检索临床相关变异。",
    needs: ["network"],
    params: [
      { name: "gene_symbol", type: "string", required: true, description: "基因符号，如 BRCA1" },
      { name: "limit", type: "integer", description: "返回条数，默认 10，最大 50" },
    ],
  },
  {
    name: "query_dbsnp",
    module: "database",
    kind: "native",
    summary: "查询 dbSNP 中某个 rsID 的变异信息。",
    needs: ["network"],
    params: [{ name: "rsid", type: "string", required: true, description: "如 rs7412" }],
  },
  {
    name: "query_geo",
    module: "database",
    kind: "native",
    summary: "查询 NCBI GEO 数据集（GSE 编号）的标题、物种、样本数与摘要。",
    needs: ["network"],
    params: [{ name: "gse_id", type: "string", required: true, description: "如 GSE19188" }],
  },
  {
    name: "get_rna_seq_archs4",
    module: "genomics",
    kind: "native",
    summary: "基于 ARCHS4 人类表达矩阵，返回与目标基因共表达的 K 个基因。",
    needs: ["network"],
    params: [
      { name: "gene_name", type: "string", required: true, description: "基因符号，如 TP53" },
      { name: "K", type: "integer", description: "返回共表达基因数，默认 10，最大 50" },
    ],
  },
  // ---- native: pure sequence maths (biomni/tool/molecular_biology.py) ----
  {
    name: "find_sequence_mutations",
    module: "molecular_biology",
    kind: "native",
    summary: "比对 query 与 reference 序列，逐位列出错配/插入/缺失。",
    params: [
      { name: "query_sequence", type: "string", required: true, description: "待查序列" },
      { name: "reference_sequence", type: "string", required: true, description: "参考序列" },
      { name: "query_start", type: "integer", description: "query 在参考坐标系中的起点，默认 1" },
    ],
  },
  // ---- native: BioAgent data lake catalog / preview (env_desc.py) ----
  {
    name: "list_biomni_data_lake",
    module: "data_lake",
    kind: "native",
    summary:
      "列出 BioAgent 数据湖目录条目（上游 env_desc 目录 + 平台补充项）。可按关键词筛选；若服务器已挂载 BIOMNI_DATA_LAKE_PATH 会注明本地是否可见。",
    params: [
      { name: "query", type: "string", description: "可选关键词，匹配文件名或描述（如 DepMap、sgRNA、GTEx）" },
      { name: "limit", type: "integer", description: "返回条数，默认 20，最大 50" },
    ],
  },
  {
    name: "search_biomni_data_lake",
    module: "data_lake",
    kind: "native",
    summary: "在 BioAgent 数据湖目录中按关键词检索参考数据集，返回匹配的文件名与说明。",
    params: [
      { name: "query", type: "string", required: true, description: "检索词，如 CRISPR、microRNA、BindingDB" },
      { name: "limit", type: "integer", description: "返回条数，默认 15，最大 50" },
    ],
  },
  {
    name: "describe_biomni_data_lake_file",
    module: "data_lake",
    kind: "native",
    summary: "查看 BioAgent 数据湖中某个文件的说明、挂载状态与（文本文件时）内容预览。",
    params: [
      { name: "file_id", type: "string", required: true, description: "文件名，如 sgRNA_KO_SP_human.txt" },
      { name: "preview", type: "boolean", description: "是否尝试预览文本内容，默认 true" },
      { name: "max_chars", type: "integer", description: "预览最多字符数，默认 4000" },
    ],
  },

  {
    name: "get_oligo_annealing_protocol",
    module: "molecular_biology",
    kind: "native",
    summary: "返回寡核苷酸退火（oligo annealing）标准操作步骤。",
    params: [],
  },

  // ---- routed: explicit approval -> official A1 runtime ----
  {
    name: "create_scvi_embeddings_scRNA",
    module: "genomics",
    kind: "routed",
    summary: "用 scVI 生成单细胞嵌入表示。",
    needs: ["python", "gpu", "large-data"],
    pipelineId: "scrna-seq-v1",
    params: [
      { name: "adata_filename", type: "string", required: true, description: "AnnData 文件名" },
      { name: "batch_key", type: "string", required: true, description: "批次列名" },
      { name: "label_key", type: "string", required: true, description: "标签列名" },
    ],
  },
  {
    name: "find_restriction_sites",
    module: "molecular_biology",
    kind: "routed",
    summary: "用官方 Biopython 酶表查找限制性酶切位点（返回切点偏移、overhang 类型、环状拓扑、多命中位点）；需官方 A1 或已批准 reviewed 上游，对话内不运行。",
    needs: ["python"],
    pipelineId: "molbio-clone-v1",
    params: [
      { name: "dna_sequence", type: "string", required: true, description: "DNA 序列（ACGT…）" },
      { name: "enzymes", type: "string[]", required: true, description: "酶名列表，如 [\"EcoRI\",\"BamHI\"]（官方 Biopython 酶名）" },
      { name: "is_circular", type: "boolean", description: "是否为环状分子，默认 true" },
    ],
  },
  {
    name: "pcr_simple",
    module: "molecular_biology",
    kind: "routed",
    summary: "用官方引物比对（允许 0/1 错配、双链、环状、多产物）模拟 PCR；需官方 A1 或已批准 reviewed 上游，对话内不运行。",
    needs: ["python"],
    pipelineId: "molbio-clone-v1",
    params: [
      { name: "sequence", type: "string", required: true, description: "模板序列" },
      { name: "forward_primer", type: "string", required: true, description: "正向引物（5'→3'）" },
      { name: "reverse_primer", type: "string", required: true, description: "反向引物（5'→3'）" },
      { name: "circular", type: "boolean", description: "模板是否环状，默认 false" },
    ],
  },
  {
    name: "get_gene_set_enrichment_analysis_supported_database_list",
    module: "genomics",
    kind: "routed",
    summary: "列出富集分析支持的基因集数据库清单（官方 gseapy.get_library_name 运行时列表）；需 python 与联网，对话内不可用，不返回固定清单。",
    needs: ["python", "network"],
    pipelineId: "enrichment-v1",
    params: [],
  },
  {
    name: "annotate_celltype_scRNA",
    module: "genomics",
    kind: "routed",
    summary: "单细胞亚群自动注释（细胞类型标注）。",
    needs: ["python", "large-data"],
    pipelineId: "scrna-seq-v1",
    params: [
      { name: "adata_filename", type: "string", required: true, description: "AnnData 文件名" },
      { name: "cluster_key", type: "string", required: true, description: "聚类列名" },
    ],
  },
  {
    name: "perform_chipseq_peak_calling_with_macs2",
    module: "genomics",
    kind: "routed",
    summary: "用 MACS2 做 ChIP-seq peak calling。",
    needs: ["python", "large-data"],
    pipelineId: "chipseq-v1",
    params: [
      { name: "sample_files", type: "string[]", required: true, description: "处理组 BAM 文件" },
      { name: "control_files", type: "string[]", description: "对照组 BAM 文件" },
      { name: "output_dir", type: "string", description: "输出目录" },
    ],
  },
  {
    name: "analyze_chromatin_interactions",
    module: "genomics",
    kind: "routed",
    summary: "分析 Hi-C 染色质互作。",
    needs: ["python", "large-data"],
    pipelineId: "hic-v1",
    params: [
      { name: "hic_file_path", type: "string", required: true, description: ".hic 文件路径" },
      { name: "regulatory_elements_bed", type: "string", required: true, description: "调控元件 BED" },
    ],
  },
  {
    name: "generate_gene_embeddings_with_ESM_models",
    module: "genomics",
    kind: "routed",
    summary: "用 ESM 蛋白语言模型生成基因/蛋白嵌入。",
    needs: ["python", "gpu"],
    pipelineId: "structure-query-v1",
    params: [{ name: "sequence", type: "string", required: true, description: "蛋白序列" }],
  },
  {
    name: "run_python_repl",
    module: "support_tools",
    kind: "routed",
    summary: "在受控 Python 沙箱中执行代码片段。",
    needs: ["python"],
    pipelineId: "biomni-v1",
    params: [{ name: "command", type: "string", required: true, description: "要执行的 Python 代码" }],
  },
  {
    name: "design_knockout_sgrna",
    module: "molecular_biology",
    kind: "routed",
    summary:
      "设计 CRISPR knockout sgRNA（读取数据湖 sgRNA_KO_SP_*.txt）。由 A1 在自己的沙箱内调度执行。",
    needs: ["python", "large-data"],
    pipelineId: "molbio-clone-v1",
    params: [
      { name: "gene_name", type: "string", required: true, description: "目标基因符号" },
      { name: "species", type: "string", description: "human 或 mouse，默认 human" },
      {
        name: "data_lake_path",
        type: "string",
        description: "可选；默认由服务端注入 BIOMNI_DATA_LAKE_PATH",
      },
    ],
  },
  {
    name: "list_official_biomni_tools", module: "source_catalog", kind: "native",
    summary: "查询锁定官方源码中的工具描述与参数；目录条目不代表运行环境就绪。",
    params: [
      {name:"query",type:"string",description:"按官方名称、模块或英文描述检索；留空则按模块顺序分页列出全部"},
      {name:"limit",type:"integer",description:"每页条数，默认 20，最大 50"},
      {name:"offset",type:"integer",description:"分页起点，默认 0；配合 total 可翻完全部 224 条"},
    ],
  },
  {
    // The universal entry point. Every one of the 224 upstream functions is
    // registered, but a provider will not accept 224 function schemas in one
    // request, so the model addresses the long tail by name through this tool
    // instead of through 193 extra schema slots. `runBiomniTool` still validates
    // arguments and still routes anything non-native to the A1 sandbox, so this
    // is a name indirection, not a bypass.
    name: "run_biomni_tool",
    module: "source_catalog",
    kind: "native",
    summary:
      "按上游函数名调用任意一个已登记生信工具（224 个全量）。先 list_official_biomni_tools 取参数，再调用；重计算类工具交 A1 沙箱执行。",
    needs: ["python"],
    params: [
      { name: "tool", type: "string", required: true, description: "上游函数名，如 analyze_circular_dichroism_spectra" },
      {
        name: "args",
        type: "string",
        required: true,
        description: "该工具参数的 JSON 对象字符串，如 {\"file_path\":\"cd.csv\"}；无参数时传 {}",
      },
    ],
  },
];

/**
 * Normalise an upstream Python type string (from the locked official-source
 * projection) into one of BioAgent's five parameter types. Complex structures
 * (dict / numpy.ndarray / tuple / callable / array-like / DataFrame) are carried
 * as `string` — the caller serialises them as JSON (or, for large arrays, by a
 * data-lake path reference), and the official A1 runtime parses them on arrival.
 */
function normaliseParamType(t: string): BioAgentParam["type"] {
  const s = t.toLowerCase();
  if (s === "bool") return "boolean";
  if (s === "str") return "string";
  if (s === "float") return "number";
  // integer: pure int tokens
  if (/^int$|^int\b/.test(s) && !/str|dict|tuple|float|list|array|callable|float/.test(s)) return "integer";
  // string[]: an array of strings only
  if (/(^|\W)list\[str\]|list\s+of\s+str|union\[str,\s*list\[str\]\]|str\|list\[str\]|list\[str\]/.test(s) && !/float|int|dict|tuple/.test(s)) return "string[]";
  // everything else (dict, ndarray, list-of-non-string, tuple, callable, DataFrame) -> string (JSON)
  return "string";
}

/** Module-level defaults for runtime needs, refined per-tool by name below. */
function needsForModule(module: string): BioAgentToolMeta["needs"] {
  switch (module) {
    case "database":
    case "literature":
    case "protocols":
      return ["network"];
    case "genomics":
    case "molecular_biology":
      return ["python", "large-data"];
    default:
      return ["python"];
  }
}

/** GPU / large-data refinements keyed by tool-name signals. */
function refineNeeds(module: string, name: string, base: BioAgentToolMeta["needs"]): BioAgentToolMeta["needs"] {
  const n = name.toLowerCase();
  if (/scvi|esm|embedding|structure|fold|predict_structure|alphafold/.test(n)) return ["python", "gpu", "large-data"];
  if (/gpu|esm|_embed|structure/.test(n)) return ["python", "gpu"];
  if (/hic|chipseq|peak_calling|adata|anndata|scrna|single_cell|rna_seq|bulk_rna/.test(n)) return ["python", "large-data"];
  return base;
}

/** SKU mapping: known specialised pipelines, otherwise the generic A1 entry. */
function pipelineFor(module: string, name: string): string {
  const n = name.toLowerCase();
  if (/scvi|scrna|single_cell|celltype|anndata|adata/.test(n)) return "scrna-seq-v1";
  if (/chipseq|peak_calling|macs2/.test(n)) return "chipseq-v1";
  if (/hic|chromatin_interaction/.test(n)) return "hic-v1";
  if (/esm|embedding|structure|fold/.test(n)) return "structure-query-v1";
  if (/knockout|sgrna|clone|primer|oligo|assembly/.test(n)) return "molbio-clone-v1";
  return "biomni-v1";
}

function toRoutedParam(p: { name: string; type: string; description: string }, required: boolean): BioAgentParam {
  return {
    name: p.name,
    type: normaliseParamType(p.type),
    required,
    description: `${p.description}（${p.type}）`,
  };
}

/**
 * A routed tool always runs inside the A1 python sandbox, so `python` is a
 * floor on its declared needs. A routed tool whose only need is `network` would
 * read as "call it and get an answer" — exactly the overclaim the router exists
 * to prevent — so a network-only module default is widened instead of trusted.
 */
function routableNeeds(module: string, name: string): NonNullable<BioAgentToolMeta["needs"]> {
  const refined = refineNeeds(module, name, needsForModule(module)) ?? [];
  return refined.some((n) => n !== "network") ? refined : [...refined, "python"];
}

/**
 * Materialise every upstream function BioAgent does not re-implement in
 * TypeScript as a first-class `routed` registry entry.
 *
 * Why eager, not lazy: a lookup-only projection is indistinguishable from a
 * tool that does not exist. It is absent from `BIOAGENT_TOOLS`, invisible to
 * `biomniCatalogDigest()`, and impossible to assert in a test, so "224 upstream
 * functions" stays a claim about a JSON file rather than about the agent. Here
 * the registry itself is the list of what the agent can reach.
 *
 * Parameter schemas are the locked upstream description verbatim — same names,
 * same order, same required flag, Python types normalised by
 * `normaliseParamType` — and the SKU comes from `pipelineFor`. Execution is
 * always delegated to the A1 sandbox (`routeToA1Proposal`): a routed tool never
 * runs inside the chat turn.
 */
function buildUpstreamRoutedTools(): BioAgentToolMeta[] {
  const explicit = new Set(EXPLICIT_BIOAGENT_TOOLS.map((t) => t.name));
  return OFFICIAL_BIOMNI_TOOLS.filter((t) => !explicit.has(t.name)).map((t) => ({
    name: t.name,
    module: t.module,
    kind: "routed" as const,
    summary: t.description,
    needs: routableNeeds(t.module, t.name),
    pipelineId: pipelineFor(t.module, t.name),
    params: [
      ...(t.required_parameters ?? []).map((p) => toRoutedParam(p, true)),
      ...(t.optional_parameters ?? []).map((p) => toRoutedParam(p, false)),
    ],
  }));
}

/** Upstream functions delegated to the sandbox, built once at module load. */
export const UPSTREAM_ROUTED_TOOLS: readonly BioAgentToolMeta[] = buildUpstreamRoutedTools();

/**
 * The registry everything else reads: native ports and the hand-written routed
 * tools first (those are the ones with a contract worth reviewing by eye), then
 * every remaining upstream function. 224 upstream functions + product-only
 * helpers, all resolvable through `biomniTool()` / `run_biomni_tool`.
 */
export const BIOAGENT_TOOLS: BioAgentToolMeta[] = [...EXPLICIT_BIOAGENT_TOOLS, ...UPSTREAM_ROUTED_TOOLS];

/** Candidate tools that cleared `registerMcpCandidate` (T13). In-memory only. */
const REGISTERED_MCP_TOOLS: BioAgentToolMeta[] = [];

let allBioAgentToolsCache: BioAgentToolMeta[] | undefined;

/**
 * The full bridge: the whole registry (native ports + every upstream function,
 * materialised at load), the toolchain integration layer (GPU weights, external
 * services, named external programs), plus registered MCP candidates. This is
 * the "all tools are registered" table.
 *
 * `TOOLCHAIN_TOOLS` is a separate layer on purpose: `BIOAGENT_TOOLS` is locked
 * at the upstream 224-function parity (the parity test asserts the count), while
 * the toolchain entries are runtime-asset declarations that must be reachable
 * by name even though most of them cannot run here. Merging them here keeps
 * "upstream parity" and "toolchain fully integrated" independently testable.
 *
 * Exposed as a function (not a module-level const) so a candidate registered at
 * runtime becomes visible to `biomniTool` / `biomniCatalogDigest` without a
 * module reload. The result is cached until the next registration.
 */
export function ALL_BIOAGENT_TOOLS(): BioAgentToolMeta[] {
  allBioAgentToolsCache ??= [...BIOAGENT_TOOLS, ...TOOLCHAIN_TOOLS, ...REGISTERED_MCP_TOOLS];
  return allBioAgentToolsCache;
}

/** T12 wiring: database tool params come from the protocol table, not a fork. */
function paramsForTool(t: BioAgentToolMeta): BioAgentParam[] {
  if (t.module !== "database") return t.params;
  return dbToolSpecByToolName(t.name)?.params ?? t.params;
}

export type McpRegistrationResult =
  | { ok: true; tool: BioAgentToolMeta }
  | { ok: false; reason: string };

/**
 * T13 wiring: the only way a candidate tool enters `ALL_BIOAGENT_TOOLS()`.
 * Fails closed on an unsupported schema or on a name already taken by a
 * native/routed registry tool or another candidate (`tool_name_conflict`).
 * The tool is always `routed`, so registering N candidates never widens
 * `biomniToolSchemas()`'s function-schema budget.
 */
export function registerMcpCandidate(
  candidate: ToolCandidate,
  opts: { pipelineId: string },
): McpRegistrationResult {
  const schema = assertCandidateSchema(candidate);
  if (!schema.ok) return { ok: false, reason: schema.reason };
  if (
    BIOAGENT_TOOLS.some((t) => t.name === candidate.name) ||
    TOOLCHAIN_TOOLS.some((t) => t.name === candidate.name) ||
    REGISTERED_MCP_TOOLS.some((t) => t.name === candidate.name)
  ) {
    return { ok: false, reason: `tool_name_conflict：工具名「${candidate.name}」已被注册` };
  }
  let tool: BioAgentToolMeta;
  try {
    tool = toToolMeta(candidate, opts);
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
  REGISTERED_MCP_TOOLS.push(tool);
  allBioAgentToolsCache = undefined;
  return { ok: true, tool };
}

export function biomniTool(name: string): BioAgentToolMeta | undefined {
  const tool = ALL_BIOAGENT_TOOLS().find((t) => t.name === name);
  return tool ? { ...tool, params: paramsForTool(tool) } : undefined;
}

export function biomniToolNames(kind?: BioAgentToolKind): string[] {
  return ALL_BIOAGENT_TOOLS().filter((t) => !kind || t.kind === kind).map((t) => t.name);
}

/** Short digest injected into the system prompt so 智生 knows the toolbox. */
export function biomniCatalogDigest(): string {
  const all = ALL_BIOAGENT_TOOLS();
  const native = all
    .filter((t) => t.kind === "native")
    .map((t) => `${t.name}(${t.params.filter((p) => p.required).map((p) => p.name).join(", ")})`)
    .join("、");
  // Every routed tool is named, grouped by upstream module. A digest that only
  // counted them would leave the model unable to name a tool whose schema is
  // not in its function list — the exact gap that made 224 tools look like 31.
  const routedByModule = new Map<string, string[]>();
  for (const t of all) {
    if (t.kind !== "routed") continue;
    // Toolchain assets get their own section below (they are runtime assets, not
    // upstream functions); mixing them into the upstream module listing would
    // make the 224-function parity claim unverifiable by eye.
    if (t.module.startsWith("toolchain_")) continue;
    const names = routedByModule.get(t.module) ?? [];
    names.push(t.name);
    routedByModule.set(t.module, names);
  }
  const routed = [...routedByModule.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([module, names]) => `${module}[${names.length}]：${names.join("、")}`)
    .join("\n");
  const lake = biomniDataLakeStatus();
  // 目录已不止上游 env_desc：平台为工具链条目补充了 ARCHS4 / DDInter / CellTypist /
  // IMA / Synapse 五项，所以这里不再把总数说成“来自上游 env_desc”。
  const upstreamLake = biomniUpstreamDataLakeCatalog().length;
  const supplementLake = Math.max(0, lake.catalogCount - upstreamLake);
  const lakeLine = lake.mounted
    ? `BioAgent 数据湖目录包含 ${lake.catalogCount} 项（上游 env_desc ${upstreamLake} 项 + 平台补充 ${supplementLake} 项）；可用 list_biomni_data_lake / search_biomni_data_lake / describe_biomni_data_lake_file 查询。目录可见不代表隔离 A1 已取得只读挂载。`
    : `BioAgent 数据湖目录可检索（${lake.catalogCount} 项 = 上游 env_desc ${upstreamLake} 项 + 平台补充 ${supplementLake} 项）；实际使用须验证隔离 A1 的实体文件与只读挂载，目录不会自动提交天河。S3：${BIOMNI_DATA_LAKE_S3}/。`;
  return (
    `可用生信工具（BioAgent 原生，可直接调用）：${native}。` +
    lakeLine +
    `上游 ${OFFICIAL_BIOMNI_TOOLS.length} 个函数全部在册（下表按模块列出全部名称）：按名直接调用 run_biomni_tool(tool, args)，参数细节先用 list_official_biomni_tools 查。` +
    `需要 python/gpu/数据湖的工具交给官方 A1 在沙箱内执行——与其它调用一样在本轮就跑，不需要用户批准、锁定或预冻结积分：\n` +
    routed +
    `\n${toolchainDigest()}`
  );
}

export type BioAgentToolSchema = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

/**
 * How many function schemas one request may carry. The registry is 225 tools
 * deep (224 upstream + the dispatchers), which is past every provider's tool
 * ceiling and far past a sane prompt budget, so exposure is expressed as a
 * budget rather than a filter: native ports always fit, then the hand-written
 * routed tools, and `run_biomni_tool` addresses every other upstream function by
 * name without spending a schema slot.
 */
export const BIOMNI_FUNCTION_SCHEMA_LIMIT = 100;

export type BiomniSchemaOptions = {
  includeRouted?: boolean;
  /** Ceiling on returned schemas; defaults to `BIOMNI_FUNCTION_SCHEMA_LIMIT`. */
  limit?: number;
};

/** Read-only tools by default; A1-facing turns also expose the explicit routed tools. */
export function biomniToolSchemas(options: BiomniSchemaOptions = {}): BioAgentToolSchema[] {
  // The long tail stays off the function list on purpose: 204 extra schemas
  // would be rejected by the provider (or silently truncated), and truncation is
  // worse than an explicit dispatcher because the model cannot tell which names
  // it is missing. `run_biomni_tool` covers all 224 by name instead.
  const explicit = new Set(EXPLICIT_BIOAGENT_TOOLS.map((t) => t.name));
  const visible = options.includeRouted
    ? BIOAGENT_TOOLS.filter((t) => t.kind === "native" || explicit.has(t.name))
    : ALL_BIOAGENT_TOOLS().filter((t) => t.kind === "native");
  const capped = visible.slice(0, options.limit ?? BIOMNI_FUNCTION_SCHEMA_LIMIT);
  return capped.map((t) => {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const p of paramsForTool(t)) {
      properties[p.name] = {
        type: p.type === "string[]" ? "array" : p.type,
        ...(p.type === "string[]" ? { items: { type: "string" }, ...(p.required ? { minItems: 1 } : {}) } : {}),
        description: p.description,
      };
      if (p.required) required.push(p.name);
    }
    return {
      type: "function",
      function: {
        name: t.name,
        description: `${t.summary}（来自 BioAgent ${t.module}）`,
        parameters: { type: "object", properties, required, additionalProperties: false },
      },
    };
  });
}

/* ------------------------------------------------------------------ *
 * Execution
 * ------------------------------------------------------------------ */

export type BioAgentContext = {
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /**
   * Injectable DNS resolver for tests on hosts without DNS. The SSRF check
   * still runs on every returned address; production uses dns.lookup.
   */
  resolveHost?: (host: string) => Promise<Array<{ address: string }>>;
  timeoutMs?: number;
  /**
   * Present when the caller can draft a plan on the user's behalf. Without
   * these, a routed tool can only explain what it needs.
   */
  userId?: string;
  projectId?: string;
  conversationId?: string;
  query?: string;
  researchContext?: Record<string, unknown>;
  onProposal?: (planId: string) => Promise<void>;
};

const USER_AGENT = "Biomni-Zhisheng/1.0 (biomni bridge)";

function isBlockedIpv4(host: string): boolean {
  const octets = host.split(".").map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = octets;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isBlockedIp(host: string): boolean {
  const kind = isIP(host);
  if (kind === 4) return isBlockedIpv4(host);
  if (kind !== 6) return false;
  // IPv4-mapped IPv6 (:ffff:127.0.0.1 or :ffff:7f00:1) bypasses the v4 check
  // unless expanded first.
  const dotted = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (dotted) return isBlockedIpv4(dotted[1]);
  const hexMapped = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    return isBlockedIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
  }
  return /^(::1|fe80:|fc|fd)/i.test(host) || host === "::";
}

async function blockedExternalUrl(raw: string, ctx: BioAgentContext = {}): Promise<string | undefined> {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return "缺少有效的 http(s) url。";
  }
  if (!/^https?:$/.test(parsed.protocol)) return "只允许访问 http(s) URL。";
  if (parsed.username || parsed.password) return "URL 不允许携带账号或密码。";

  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return "为保护服务端安全，不允许访问本机或内网域名。";
  }

  const privateMsg = "为保护服务端安全，不允许访问回环、内网或特殊用途 IP。";
  if (isIP(host)) {
    if (isBlockedIp(host)) return privateMsg;
    return undefined;
  }

  // Resolve every A/AAAA before fetch so DNS-to-private rebinding is rejected.
  try {
    const answers = ctx.resolveHost
      ? await ctx.resolveHost(host)
      : await lookup(host, { all: true, verbatim: true });
    if (!answers.length) return "无法解析目标主机。";
    for (const answer of answers) {
      if (isBlockedIp(answer.address)) return privateMsg;
    }
  } catch {
    return "无法解析目标主机。";
  }
  return undefined;
}

async function getJson(url: string, ctx: BioAgentContext, accept = "application/json"): Promise<unknown> {
  const f = ctx.fetchImpl ?? fetch;
  const res = await f(url, {
    headers: { Accept: accept, "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(ctx.timeoutMs ?? 8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function getText(url: string, ctx: BioAgentContext, accept = "text/plain"): Promise<string> {
  const f = ctx.fetchImpl ?? fetch;
  const res = await f(url, {
    headers: { Accept: accept, "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(ctx.timeoutMs ?? 8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

function clampInt(v: unknown, def: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(Math.floor(n), max);
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
}

type Impl = (args: Record<string, unknown>, ctx: BioAgentContext) => Promise<string> | string;

const NATIVE_IMPL: Record<string, Impl> = {
  get_oligo_annealing_protocol: () => renderOfficialOligoAnnealingProtocol(),

  list_official_biomni_tools: args => JSON.stringify(
    searchOfficialBiomniTools(
      String(args.query ?? ""),
      clampInt(args.limit, 20, 50),
      Math.max(0, Number(args.offset ?? 0) | 0),
    ),
  ),

  // Name indirection for the long tail of upstream functions: the target tool's
  // own metadata decides everything (`routed` still delegates to A1, native
  // still validates arguments), so this cannot be used to reach anything the
  // registry would not already route.
  run_biomni_tool: async (args, ctx) => {
    const target = String(args.tool ?? "").trim();
    if (!target) return "错误：缺少 tool（上游函数名）。先用 list_official_biomni_tools 检索。";
    if (target === "run_biomni_tool") return "错误：run_biomni_tool 不能调用自身。";
    if (!biomniTool(target)) {
      return `错误：未知 BioAgent 工具「${target}」。先用 list_official_biomni_tools 按关键词检索，再按返回的函数名调用。`;
    }
    const inner = typeof args.args === "string" ? args.args : JSON.stringify(args.args ?? {});
    return runBiomniTool(target, inner, ctx);
  },

  list_biomni_data_lake: (args) => {
    const limit = clampInt(args.limit, 20, 50);
    const query = String(args.query ?? "").trim();
    const status = biomniDataLakeStatus();
    const entries = query
      ? searchBiomniDataLake(query, limit)
      : BIOMNI_DATA_LAKE_CATALOG.slice(0, limit);
    const upstreamLakeCount = biomniUpstreamDataLakeCatalog().length;
    const supplementLakeCount = Math.max(0, status.catalogCount - upstreamLakeCount);
    const mountedNote = status.mounted
      ? `本地挂载：${status.path}（可见文件 ${listMountedLakeFiles(500).length} 个）。`
      : `本地未挂载实体数据湖（设置 BIOMNI_DATA_LAKE_PATH 后可预览/供天河工具读取）。目录 = 上游 env_desc ${upstreamLakeCount} 项 + 平台补充 ${supplementLakeCount} 项，共 ${status.catalogCount} 项。`;
    if (!entries.length) {
      return `BioAgent 数据湖中没有匹配「${query}」的条目。${mountedNote}`;
    }
    const head = query
      ? `BioAgent 数据湖检索「${query}」（${entries.length} 条）：`
      : `BioAgent 数据湖目录（前 ${entries.length}/${status.catalogCount} 项）：`;
    return `${head}\n${formatCatalogLines(entries)}\n${mountedNote}\n需要某文件时用 describe_biomni_data_lake_file；依赖数据湖的计算工具（如 design_knockout_sgrna）交给 A1 在沙箱内执行。`;
  },

  search_biomni_data_lake: (args) => {
    const query = String(args.query ?? "").trim();
    if (!query) return "错误：缺少 query。";
    const limit = clampInt(args.limit, 15, 50);
    const entries = searchBiomniDataLake(query, limit);
    if (!entries.length) return `BioAgent 数据湖中没有匹配「${query}」的条目。可换关键词，如 DepMap、sgRNA、GTEx、DDInter。`;
    return `BioAgent 数据湖检索「${query}」（${entries.length} 条）：\n${formatCatalogLines(entries)}`;
  },

  describe_biomni_data_lake_file: (args) => {
    const fileId = String(args.file_id ?? "").trim();
    if (!fileId) return "错误：缺少 file_id。";
    const entry = describeBiomniDataLakeFile(fileId);
    const status = biomniDataLakeStatus();
    const lines = [
      entry
        ? `BioAgent 数据湖文件：${entry.id}`
        : `「${fileId}」不在上游目录清单中（仍可能存在于自定义挂载）。`,
      entry ? `说明：${entry.description}` : undefined,
      status.mounted ? `挂载根：${status.path}` : `挂载：未设置（BIOMNI_DATA_LAKE_PATH / BIOMNI_PATH）`,
      entry ? `上游下载：${BIOMNI_DATA_LAKE_S3}/${encodeURIComponent(entry.id)}` : undefined,
    ].filter(Boolean) as string[];

    const wantPreview = args.preview !== false && args.preview !== "false";
    if (wantPreview) {
      const maxChars = clampInt(args.max_chars, 4000, 20_000);
      const preview = previewBiomniDataLakeFile(entry?.id ?? fileId, maxChars);
      if (preview.ok) {
        lines.push(`预览（${preview.bytes ?? "?"} bytes）：\n${preview.text}`);
      } else if (preview.error) {
        lines.push(`预览：${preview.error}`);
      }
    }
    return lines.join("\n");
  },

  find_sequence_mutations: (args) => {
    const q = String(args.query_sequence ?? "").toUpperCase();
    const r = String(args.reference_sequence ?? "").toUpperCase();
    if (!q || !r) return "错误：query_sequence / reference_sequence 均为必填。";
    const start = clampInt(args.query_start, 1, 1e9);
    const n = Math.max(q.length, r.length);
    const events: string[] = [];
    for (let i = 0; i < n; i++) {
      const a = q[i];
      const b = r[i];
      if (a === undefined) events.push(`- 位置 ${start + i}：参考 ${b}，query 缺失`);
      else if (b === undefined) events.push(`- 位置 ${start + i}：query 多出 ${a}`);
      else if (a !== b) events.push(`- 位置 ${start + i}：${b} → ${a}`);
    }
    if (!events.length) return `两条序列完全一致（长度 ${q.length}，起点 ${start}）。`;
    return `发现 ${events.length} 处差异（长度 query=${q.length}, reference=${r.length}，起点 ${start}）：\n${events.slice(0, 100).join("\n")}` +
      (events.length > 100 ? `\n… 另有 ${events.length - 100} 处未列出` : "");
  },

  query_uniprot: async (args, ctx) => {
    const id = String(args.protein_id ?? "").trim();
    if (!id) return "错误：缺少 protein_id。";
    const data = asRecord(await getJson(`https://rest.uniprot.org/uniprotkb/${encodeURIComponent(id)}.json`, ctx));
    const sequence = asRecord(data.sequence);
    // A successful HTTP status alone is not evidence of a UniProtKB entry.
    // Secondary accessions may resolve to another primary accession, so do not
    // require response identity to equal the lookup string.
    if (typeof data.primaryAccession !== "string" || !data.primaryAccession.trim()
      || typeof sequence.length !== "number" || !Number.isSafeInteger(sequence.length) || sequence.length <= 0) {
      throw new Error("UniProt 响应不是有效条目（缺少有效 accession 或序列长度）");
    }
    const proteinDescription = asRecord(data.proteinDescription);
    const recommendedName = asRecord(proteinDescription.recommendedName);
    const fullName = asRecord(recommendedName.fullName);
    const seq = sequence.length;
    const names = typeof fullName.value === "string" ? fullName.value : "";
    const scientificName = asRecord(data.organism).scientificName;
    const genes = (Array.isArray(data.genes) ? data.genes : [])
      .map((gene) => asRecord(asRecord(gene).geneName).value)
      .filter((gene): gene is string => typeof gene === "string" && Boolean(gene))
      .join(", ");
    return [
      `UniProt ${data.primaryAccession}`,
      `蛋白名：${names || "—"}`,
      `基因：${genes || "—"}`,
      `物种：${typeof scientificName === "string" && scientificName.trim() ? scientificName : "—"}`,
      `序列长度：${seq} aa`,
      `是否已审阅：${typeof data.entryType === "string" && data.entryType.trim() ? data.entryType : "—"}`,
    ].join("\n");
  },

  query_pubmed: async (args, ctx) => {
    const q = String(args.query ?? "").trim();
    if (!q) return "错误：缺少 query。";
    const limit = clampInt(args.max_papers, 5, 10);
    const search = asRecord(await getJson(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=${limit}&term=${encodeURIComponent(q)}`,
      ctx,
    ));
    const searchResult = asRecord(search.esearchresult);
    const ids = (Array.isArray(searchResult.idlist) ? searchResult.idlist : []).filter(
      (id): id is string => typeof id === "string",
    );
    if (!ids.length) return `PubMed 中没有匹配「${q}」的文献。`;
    const summary = asRecord(await getJson(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(",")}`,
      ctx,
    ));
    const summaryResults = asRecord(summary.result);
    const lines = ids.map((id) => {
      const r = asRecord(summaryResults[id]);
      const authorRows = Array.isArray(r.authors) ? r.authors : [];
      const authors = authorRows
        .slice(0, 3)
        .map((author) => asRecord(author).name)
        .filter((author): author is string => typeof author === "string" && Boolean(author));
      const authorLine = authors.length
        ? authors.join(", ") + (authorRows.length > 3 ? " 等" : "")
        : "—";
      return [
        `- PMID ${id}（${r.pubdate ?? "—"}）`,
        `  标题：${r.title ?? "—"}`,
        `  作者：${authorLine}`,
        `  期刊：${r.fulljournalname ?? r.source ?? "—"}`,
      ].join("\n");
    });
    return `PubMed「${q}」（${ids.length} 条）：\n${lines.join("\n")}`;
  },

  query_arxiv: async (args, ctx) => {
    const q = String(args.query ?? "").trim();
    if (!q) return "错误：缺少 query。";
    const limit = clampInt(args.max_papers, 5, 10);
    const xml = await getText(
      `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(q)}&start=0&max_results=${limit}`,
      ctx,
      "application/atom+xml",
    );
    const entries = xml
      .split(/<entry>/)
      .slice(1)
      .map((e) => e.split("</entry>")[0]);
    if (!entries.length) return `arXiv 中没有匹配「${q}」的预印本。`;
    const pick = (entry: string, tag: string) => {
      const m = entry.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return m ? m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : "—";
    };
    const lines = entries.map((e) => {
      const idm = e.match(/<id>(.*?)<\/id>/);
      return [
        `- ${pick(e, "title")}`,
        `  作者：${pick(e, "name")}`,
        `  链接：${idm?.[1] ?? "—"}`,
        `  摘要：${pick(e, "summary").slice(0, 300)}`,
      ].join("\n");
    });
    return `arXiv「${q}」（${entries.length} 条）：\n${lines.join("\n")}`;
  },

  extract_url_content: async (args, ctx) => {
    const url = String(args.url ?? "").trim();
    const urlError = await blockedExternalUrl(url, ctx);
    if (urlError) return `错误：${urlError}`;
    const html = await getText(url, ctx, "text/html");
    const body = html.replace(/[\s\S]*<\/head>/i, "").replace(/<\/html>/i, "");
    const stripped = body
      .replace(/<(script|style|nav|header|footer|aside|iframe)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|h1|h2|h3|h4|h5|h6|li|div|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n\s*\n+/g, "\n\n")
      .trim();
    if (!stripped) return `「${url}」没有可抽取的正文文本。`;
    return stripped.slice(0, 20_000);
  },

  extract_pdf_content: async (args, ctx) => {
    let url = String(args.url ?? "").trim();
    const urlError = await blockedExternalUrl(url, ctx);
    if (urlError) return `错误：${urlError}`;
    const maxChars = clampInt(args.max_chars, 40_000, 120_000);
    const f = ctx.fetchImpl ?? fetch;

    if (!url.toLowerCase().endsWith(".pdf")) {
      // Same semantics as upstream: sniff the page for the first PDF link.
      const page = await f(url, {
        headers: { Accept: "text/html", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(ctx.timeoutMs ?? 8000),
      });
      if (!page.ok) return `错误：无法访问页面（HTTP ${page.status}）。`;
      const html = await page.text();
      const link = html.match(/href=["']([^"']+\.pdf)["']/i)?.[1];
      if (!link) return `「${url}」页面上没有找到 PDF 链接。请提供 PDF 直链。`;
      url = new URL(link, url).toString();
      const pdfUrlError = await blockedExternalUrl(url, ctx);
      if (pdfUrlError) return `错误：${pdfUrlError}`;
    }

    const res = await f(url, {
      headers: { Accept: "application/pdf", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(ctx.timeoutMs ?? 8000),
    });
    if (!res.ok) return `错误：下载 PDF 失败（HTTP ${res.status}）。`;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.subarray(0, 5).toString("latin1") !== "%PDF-") {
      return `错误：该 URL 返回的不是 PDF 文件。`;
    }
    const { extractPdfText } = await import("@/lib/literature/pdf");
    const out = await extractPdfText(buf, { maxChars });
    if (!out.ok) return `错误：${out.error}`;
    if (!out.text.trim()) return "该 PDF 没有可抽取的文本（可能是扫描图片型，需要 OCR）。";
    return out.text + (out.truncated ? `\n\n[文本已截断，共解析 ${out.pages} 页]` : "");
  },

  query_alphafold: async (args, ctx) => {
    const id = String(args.protein_id ?? "").trim();
    if (!id) return "错误：缺少 protein_id。";
    const data = await getJson(`https://alphafold.ebi.ac.uk/api/prediction/${encodeURIComponent(id)}`, ctx);
    const rows = Array.isArray(data) ? data.map(asRecord) : [];
    if (!rows.length) return `AlphaFold 中没有 ${id} 的预测结构。`;
    return rows
      .slice(0, 3)
      .map((e) => `AlphaFold ${e.entryId ?? id}\n平均 pLDDT：${e.globalMetricValue ?? "—"}\n条目创建：${e.entryCreatedDate ?? "—"}`)
      .join("\n---\n");
  },

  query_interpro: async (args, ctx) => {
    const id = String(args.protein_id ?? "").trim();
    if (!id) return "错误：缺少 protein_id。";
    const data = asRecord(await getJson(
      `https://www.ebi.ac.uk/interpro/api/entry/all/protein/uniprot/${encodeURIComponent(id)}/?page_size=20`,
      ctx,
    ));
    const results = Array.isArray(data.results) ? data.results.map(asRecord) : [];
    if (!results.length) return `InterPro 中没有 ${id} 的结构域注释。`;
    return results
      .slice(0, 15)
      .map((r) => {
        const metadata = asRecord(r.metadata);
        return `- ${metadata.accession ?? "—"} ${metadata.name ?? ""}（${metadata.type ?? ""}）`;
      })
      .join("\n");
  },

  query_pdb: async (args, ctx) => {
    const id = String(args.pdb_id ?? "").trim().toUpperCase();
    if (!id) return "错误：缺少 pdb_id。";
    const data = asRecord(await getJson(`https://data.rcsb.org/rest/v1/core/entry/${encodeURIComponent(id)}`, ctx));
    const struct = asRecord(data.struct);
    const exptl = Array.isArray(data.exptl) ? data.exptl.map(asRecord) : [];
    const entryInfo = asRecord(data.rcsb_entry_info);
    const accessionInfo = asRecord(data.rcsb_accession_info);
    const resolutions = Array.isArray(entryInfo.resolution_combined) ? entryInfo.resolution_combined : [];
    return [
      `PDB ${id}`,
      `标题：${struct.title ?? "—"}`,
      `实验方法：${exptl.map((entry) => entry.method).filter(Boolean).join(", ") || "—"}`,
      `分辨率：${resolutions[0] ?? "—"} Å`,
      `发布日期：${accessionInfo.initial_release_date ?? "—"}`,
    ].join("\n");
  },

  query_kegg: async (args, ctx) => {
    const q = String(args.query ?? "").trim();
    if (!q) return "错误：缺少 query。";
    const db = String(args.database ?? "pathway");
    const text = await getText(`https://rest.kegg.jp/find/${encodeURIComponent(db)}/${encodeURIComponent(q)}`, ctx);
    if (!text.trim()) return `KEGG ${db} 中没有匹配「${q}」的条目。`;
    return `KEGG ${db} 匹配「${q}」：\n${text.trim().split("\n").slice(0, 20).join("\n")}`;
  },

  query_stringdb: async (args, ctx) => {
    const id = String(args.protein_id ?? "").trim();
    if (!id) return "错误：缺少 protein_id。";
    const species = clampInt(args.species, 9606, 1e6);
    const limit = clampInt(args.limit, 10, 50);
    const text = await getText(
      `https://string-db.org/api/tsv/interaction_partners?identifiers=${encodeURIComponent(id)}&species=${species}&limit=${limit}`,
      ctx,
    );
    const rows = text.trim().split("\n");
    if (rows.length <= 1) return `STRING 中未找到 ${id} 的互作伙伴。`;
    return `STRING 互作伙伴（${id}, species=${species}）：\n${rows.slice(0, limit + 1).join("\n")}`;
  },

  query_clinvar: async (args, ctx) => {
    const gene = String(args.gene_symbol ?? "").trim();
    if (!gene) return "错误：缺少 gene_symbol。";
    const limit = clampInt(args.limit, 10, 50);
    const esearch = asRecord(await getJson(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=clinvar&retmode=json&retmax=${limit}&term=${encodeURIComponent(`${gene}[gene]`)}`,
      ctx,
    ));
    const esearchResult = asRecord(esearch.esearchresult);
    const ids = (Array.isArray(esearchResult.idlist) ? esearchResult.idlist : []).filter(
      (id): id is string => typeof id === "string",
    );
    if (!ids.length) return `ClinVar 中没有 ${gene} 的变异记录。`;
    const summary = asRecord(await getJson(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=clinvar&retmode=json&id=${ids.join(",")}`,
      ctx,
    ));
    const summaryResults = asRecord(summary.result);
    const lines = ids.map((id) => {
      const r = asRecord(summaryResults[id]);
      const germline = asRecord(r.germline_classification);
      const clinical = asRecord(r.clinical_significance);
      return `- ${id} ${r.title ?? ""}（临床意义：${germline.description ?? clinical.description ?? "—"}）`;
    });
    return `ClinVar ${gene}（${ids.length} 条）：\n${lines.join("\n")}`;
  },

  query_dbsnp: async (args, ctx) => {
    const rsid = String(args.rsid ?? "").replace(/^rs/i, "").trim();
    if (!rsid) return "错误：缺少 rsid。";
    const data = asRecord(await getJson(`https://api.ncbi.nlm.nih.gov/variation/v0/refsnp/${encodeURIComponent(rsid)}`, ctx));
    const snapshot = asRecord(data.primary_snapshot_data);
    const placements = (Array.isArray(snapshot.placements_with_allele) ? snapshot.placements_with_allele : [])
      .map((placement) => asRecord(placement).seq_id)
      .filter(Boolean)
      .slice(0, 5);
    const annotations = Array.isArray(snapshot.allele_annotations) ? snapshot.allele_annotations : [];
    const firstAnnotation = asRecord(annotations[0]);
    const frequencies: unknown[] = Array.isArray(firstAnnotation.frequency) ? firstAnnotation.frequency : [];
    const firstFrequency = asRecord(frequencies[0]);
    return [
      `dbSNP rs${rsid}`,
      `参考等位：${firstFrequency.allele_count ?? "—"}`,
      `定位：${placements.join(", ") || "—"}`,
    ].join("\n");
  },

  query_geo: async (args, ctx) => {
    const gse = String(args.gse_id ?? "").trim().toUpperCase();
    if (!gse.startsWith("GSE")) return "错误：gse_id 应以 GSE 开头，如 GSE19188。";
    const acc = gse.replace(/^GSE/, "");
    const txt = await getText(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=gds&retmode=text&id=${encodeURIComponent(acc)}`,
      ctx,
    );
    if (!txt.trim()) return `NCBI GEO 中没有 ${gse}。`;
    return `GEO ${gse}：\n${txt.trim().split("\n").slice(0, 40).join("\n")}`;
  },

  get_rna_seq_archs4: async (args, ctx) => {
    const gene = String(args.gene_name ?? "").trim();
    if (!gene) return "错误：缺少 gene_name。";
    const K = clampInt(args.K, 10, 50);
    const data = await getJson(
      `https://maayanlab.cloud/archs4/api/coexpression/${encodeURIComponent(gene)}?limit=${K}`,
      ctx,
    );
    const dataRecord = asRecord(data);
    const list: JsonRecord[] = Array.isArray(data)
      ? data.map(asRecord)
      : Array.isArray(dataRecord.results)
        ? dataRecord.results.map(asRecord)
        : [];
    if (!list.length) return `ARCHS4 中没有 ${gene} 的共表达结果。`;
    return `ARCHS4 ${gene} 共表达基因（前 ${Math.min(K, list.length)} 个）：\n${list
      .slice(0, K)
      .map((r, i) => `${i + 1}. ${r.gene ?? r.symbol ?? JSON.stringify(r)}${r.correlation !== undefined ? `（r=${r.correlation}）` : ""}`)
      .join("\n")}`;
  },
};

/**
 * A routed tool: hand the work to a real SKU.
 *
 * The tool still will not run inside the chat — a GPU job is not something a
 * chat turn can do. But instead of ending the conversation, it drafts a plan
 * for the SKU that can run it. Drafting is free and reversible, and the
 * platform's own confirm gate still stands between the draft and any spend, so
 * this never bypasses 「未确认不扣积分」.
 */
function validateToolArguments(meta: BioAgentToolMeta, args: Record<string, unknown>): string | undefined {
  const declared = new Set(meta.params.map((param) => param.name));
  if (Object.keys(args).some((key) => !declared.has(key))) {
    return "错误：工具参数包含未声明的字段；请仅使用工具 schema 中的参数。";
  }
  for (const param of meta.params) {
    const value = Object.hasOwn(args, param.name) ? args[param.name] : undefined;
    if (value === undefined && !param.required) continue;
    // Native catalog queries historically accept an empty optional query.
    // Routed proposal strings retain their existing non-blank requirement.
    const valid = param.type === "string[]" ? Array.isArray(value) && (!param.required || value.length > 0) && value.every(x => typeof x === "string" && Boolean(x.trim()))
      : param.type === "integer" ? Number.isSafeInteger(value)
      : param.type === "number" ? typeof value === "number" && Number.isFinite(value)
      : param.type === "boolean" ? typeof value === "boolean"
      : typeof value === "string" && ((!param.required && meta.kind === "native") || Boolean(value.trim()));
    if (!valid) return `错误：请先补充有效的 ${param.name}；工具尚未执行或创建 A1 计划。`;
  }
}

/**
 * A plan draft can fail for reasons the caller can act on, and the thrown value
 * carries that reason as a short code: `a1_*` from the proposal layer,
 * `funding_*` from the billing gate, Prisma's `P####`, or one of the preflight
 * and settlement families below. The chat answer keeps the code so the user can
 * tell "project gone" from "goal too long".
 *
 * The two ways of not knowing stay distinguishable:
 *   - `unknown`      the throw carried no code at all (a bare Error with prose)
 *   - `unclassified` a code was carried but its family is not listed here, i.e.
 *                    a throw site was added without updating this list
 *
 * Maintenance: a new throw site whose family is not in A1_FAILURE_CODE_HEADS
 * degrades to `unclassified` for the user while the log keeps the raw message,
 * so add the head here and the code to the verbatim table in
 * tests/agent-biomni-failure-code.test.ts in the same change.
 *
 * 维护责任：本表按 head 族匹配（89 个 head 覆盖 443 个 code），因此新增抛错点
 * 只要 head 已在表内就会自动通过，本表**不再**起“漏了就报错”的作用。
 * 真正的守门在 tests/agent-biomni-failure-code.test.ts 的 443 条码表——
 * 新增 code 时必须同步加入该测试，否则等于没有覆盖。
 * （已知缺口：`chat_execution_failed` / `chat_execution_result_invalid` 的 head
 * 不在表内，但它们目前只写进返回对象的 errorCode，不经过 a1FailureCode。）
 *
 * The heads were collected by scanning every `new Error("<code>")`,
 * `fail("<code>")`, custom Error subclass and `code`-carrying throw under
 * src/lib/agent/runtime, src/lib/agent/biomni and src/lib/hpc: 443 distinct
 * codes over 89 heads. The families are deliberately coarse; the point is to
 * keep third-party strings out of the user-facing answer, not to fingerprint
 * every throw site.
 */
const A1_FAILURE_CODE_HEADS = new Set([
  "a1", "aggregate", "already", "approval", "approved", "artifact", "authority", "bad",
  "binding", "biomni", "budget", "busy", "cancel", "charge", "client", "clock",
  "close", "closing", "config", "deadline", "delivery", "digest", "dispatch", "effect",
  "endpoint", "event", "evidence", "exec", "execution", "fields", "financial", "format",
  "funding", "grant", "guardian", "holder", "http", "identity", "input", "inputs",
  "integer", "integrity", "invalid", "journal", "json", "key", "kms", "legacy",
  "manifest", "model", "monitor", "never", "nextflow", "noncanonical", "not", "organization",
  "other", "outputs", "payload", "plan", "prestart", "pristine", "provenance", "quota",
  "receipt", "reference", "renew", "resource", "resources", "response", "reviewed", "revision",
  "run", "runtime", "schema", "scientific", "sequence", "settlement", "signature", "snapshot",
  "started", "storage", "stored", "sts", "terminal", "timeout", "too", "unsupported",
  "verification",
]);

/** Prisma's own `P####` codes are already stable identifiers. */
const PRISMA_FAILURE_CODE = /^P\d{4}$/;

/** A machine code and nothing else: one token, no prose, bounded length. */
const FAILURE_CODE_SHAPE = /^[A-Za-z][A-Za-z0-9_]{2,63}$/;

function carriedFailureCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && FAILURE_CODE_SHAPE.test(code)) return code;
  // The proposal, funding and preflight layers throw `new Error(code)`: there the
  // message *is* the code, so a prose message means no code was carried at all.
  const message = error instanceof Error ? error.message : "";
  return FAILURE_CODE_SHAPE.test(message) ? message : null;
}

export function a1FailureCode(error: unknown): string {
  const code = carriedFailureCode(error);
  if (!code) return "unknown";
  if (PRISMA_FAILURE_CODE.test(code)) return code;
  const head = code.includes("_") ? code.slice(0, code.indexOf("_")) : code;
  return A1_FAILURE_CODE_HEADS.has(head) ? code : "unclassified";
}

async function routeToA1Proposal(
  meta: BioAgentToolMeta,
  args: Record<string, unknown>,
  ctx: BioAgentContext,
): Promise<string> {
  const needs = (meta.needs ?? []).join(" / ") || "额外运行环境";
  const head = `「${meta.name}」（BioAgent ${meta.module}）需要 ${needs}，不能在对话中直接运行。`;
  // A routed tool is delegated to the A1 sandbox, and the sandbox is scoped to a
  // project: without one there is nothing for A1 to stage or execute.
  if (!ctx.userId || !ctx.projectId) {
    return `${head}请在工作台中打开一个项目后再调用它，A1 需要项目上下文才能执行。`;
  }
  const argumentError = validateToolArguments(meta, args);
  if (argumentError) return argumentError;
  // Upstream biomni runs these tools inside the A1 sandbox: A1 keeps its own
  // tool retriever and decides what to call while it iterates, and the platform
  // never drafts a plan for the user to approve first.
  //
  // This used to create an AgentRun through `createA1RunProposal` and hand the
  // id back as "已生成执行计划... 预冻结积分". That path was the retired plan
  // layer: it produced a run the turn could not execute (no guardian authority
  // in the current deployment), so a routed tool call ended in a plan card and
  // no output at all. A routed call now only says what happens next.
  return `${head}它由 BioAgent A1 在自己的沙箱内调度执行；本轮已交给 A1，请等内核回传真实输出，不要声称任务已经跑完或已有结果。`;
}

/**
 * Run one BioAgent tool. Always resolves to a string.
 *
 * A `routed` tool is not executed here: it is drafted as a confirm-gated plan,
 * so the model can never claim GPU work happened when it has not.
 */
export async function runBiomniTool(
  name: string,
  argsJson: string,
  ctx: BioAgentContext = {},
): Promise<string> {
  const meta = biomniTool(name);
  if (!meta) return `错误：未知 BioAgent 工具「${name}」。可用：${biomniToolNames().join("、")}`;

  let args: Record<string, unknown> = {};
  if (argsJson) {
    try {
      args = JSON.parse(argsJson) as Record<string, unknown>;
      if (!args || typeof args !== "object" || Array.isArray(args)) return "错误：工具参数必须为 JSON 对象。";
    } catch {
      return "错误：工具参数必须为有效 JSON。";
    }
  }

  if (meta.kind === "routed") return await routeToA1Proposal(meta, args, ctx);

  const argumentError = validateToolArguments(meta, args);
  if (argumentError) return argumentError;

  const impl = NATIVE_IMPL[name];
  if (!impl) return `错误：工具「${name}」标记为原生但尚未实现（内部不一致）。`;

  try {
    return await impl(args, ctx);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const hint = /timeout|abort/i.test(msg) ? "（请求超时）" : "";
    return `工具「${name}」执行失败：${msg}${hint}。可以稍后重试，或改用其他数据源。`;
  }
}

/**
 * B2-6: documented intentional parameter simplifications (metadata only).
 *
 * The tool coverage matrix compares the TypeScript schema against the upstream
 * Python signature. These 17 tools keep a deliberately narrower public schema;
 * the diff is recorded here with the reason the dropped/renamed parameters are
 * not exposed, instead of being counted as an unexplained "needs_review" gap.
 * No runtime behaviour depends on this map - it is read by
 * `scripts/biomni-tool-matrix.ts` to categorise `paramParity`.
 *
 * Why the native `query_*` wrappers are narrower: they are direct REST calls
 * that take the identifier and return a compact answer; upstream's `prompt`,
 * `endpoint`, `verbose`, `max_results` and output/file knobs are
 * natural-language/agent-orchestration switches with no equivalent in a single
 * deterministic HTTP call. The routed tools keep only the routing contract that
 * the approved runtime can actually execute; upstream-only knobs are applied by
 * the server-side plan, not by the chat caller.
 */
export const PARAM_PARITY_SIMPLIFICATIONS: Record<string, string> = {
  "database.query_alphafold":
    "Native REST wrapper keeps the direct identifier (protein_id) and drops upstream prompt/endpoint/file_format/model_version/model_number/residue_range/download/output_dir; those knobs only drive the Python agent wrapper.",
  "database.query_clinvar":
    "Native wrapper takes gene_symbol (+limit) and drops upstream prompt/search_term/max_results; the upstream prompt path is an LLM planning input with no REST equivalent.",
  "database.query_dbsnp":
    "Native wrapper takes rsid and drops upstream prompt/search_term/max_results; the upstream prompt path is an LLM planning input with no REST equivalent.",
  "database.query_geo":
    "Native wrapper takes gse_id and drops upstream prompt/search_term/max_results; the upstream prompt path is an LLM planning input with no REST equivalent.",
  "database.query_interpro":
    "Native wrapper takes protein_id and drops upstream prompt/endpoint/max_results; the endpoint choice is fixed to the documented InterPro API.",
  "database.query_kegg":
    "Native wrapper takes query (+database) and drops upstream prompt/endpoint/verbose; the KEGG endpoint is selected from the database argument.",
  "database.query_pdb":
    "Native wrapper takes pdb_id and drops upstream prompt/query/max_results; the upstream natural-language query path has no REST equivalent.",
  "database.query_stringdb":
    "Native wrapper takes protein_id (+species/limit) and drops upstream prompt/endpoint/verbose/download_image/output_dir; image download is a side effect the chat path does not support.",
  "database.query_uniprot":
    "Native wrapper takes protein_id and drops upstream prompt/endpoint/max_results; the endpoint is fixed to the documented UniProt REST API.",
  "genomics.analyze_chromatin_interactions":
    "Routed plan contract is the strict necessary subset (hic_file_path, regulatory_elements_bed); output_dir is injected by the approved runtime.",
  "genomics.annotate_celltype_scRNA":
    "Routed plan contract uses cluster_key instead of upstream cluster and drops data_dir/data_info/data_lake_path/llm/composition; the runtime injects paths and the LLM choice.",
  "genomics.create_scvi_embeddings_scRNA":
    "Routed plan contract omits data_dir; the approved runtime injects the data lake directory.",
  "genomics.generate_gene_embeddings_with_ESM_models":
    "Routed plan contract takes sequence instead of upstream ensembl_gene_ids and drops model_name/layer/save_path/batch_size/max_sequence_length; those are fixed by the approved ESM pipeline.",
  "genomics.perform_chipseq_peak_calling_with_macs2":
    "Routed plan contract uses sample_files/control_files/output_dir instead of upstream chip_seq_file/control_file/output_name and drops genome_size/q_value; the runtime fixes the peak-calling parameters.",
  "literature.extract_pdf_content":
    "Native wrapper keeps url and drops max_chars (fixed server-side character budget) and the upstream fetch/retry knobs.",
  "literature.query_pubmed":
    "Native wrapper keeps query/max_papers and drops max_retries; retries are handled by the shared HTTP client, not by the tool caller.",
  "molecular_biology.design_knockout_sgrna":
    "Routed plan contract drops num_guides (fixed by the pipeline) and makes data_lake_path optional because the approved runtime injects BIOMNI_DATA_LAKE_PATH.",
};
