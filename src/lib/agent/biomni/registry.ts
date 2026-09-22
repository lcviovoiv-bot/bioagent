/**
 * Biomni tool bridge.
 *
 * Biomni ships ~260 tool functions across 24 modules (`upstream/biomni/biomni/tool/`).
 * They are not all reachable from a Next.js route, and pretending otherwise
 * would just produce a catalog of lies. So each tool is classified honestly:
 *
 *   `native`  — re-implemented here as a real callable. Biomni's `database.py`
 *               tools are thin wrappers over public REST APIs, and several
 *               `molecular_biology.py` tools are pure string maths. Both port
 *               to TypeScript exactly, with no Python and no GPU.
 *   `routed`  — genuinely needs Python / a GPU / a large data lake. The bridge
 *               does not fake a result: it reports the requirement and hands
 *               the work to the analysis gateway, which is where BioGenius
 *               already runs heavy pipelines.
 *
 * Contract, same as `data-tools.ts`: a tool always resolves to a string and
 * never throws, so a network failure degrades the answer instead of breaking
 * the turn.
 */

import { defaultPlanSteps, getPipeline } from "@/lib/pipelines/catalog";

export type BiomniToolKind = "native" | "routed";

export type BiomniParam = {
  name: string;
  type: "string" | "integer" | "number" | "boolean" | "string[]";
  required?: boolean;
  description: string;
};

export type BiomniToolMeta = {
  /** The upstream function name — kept identical so the link is auditable. */
  name: string;
  /** Upstream module under `biomni/tool/`. */
  module: string;
  kind: BiomniToolKind;
  summary: string;
  /** What a `routed` tool needs before the gateway can run it. */
  needs?: ("network" | "python" | "gpu" | "large-data")[];
  /**
   * For a `routed` tool: the BioGenius SKU that can actually run it. Routing is
   * the difference between "we know about this tool" and "you can use it" —
   * a routed tool without a SKU is still unreachable, and says so.
   */
  pipelineId?: string;
  params: BiomniParam[];
};

/* ------------------------------------------------------------------ *
 * Curated enzyme table (molecular_biology.find_restriction_sites)
 * ------------------------------------------------------------------ */

/** Recognition sites for common type-II enzymes. Curated subset, IUPAC-aware. */
const ENZYMES: Record<string, string> = {
  EcoRI: "GAATTC",
  BamHI: "GGATCC",
  HindIII: "AAGCTT",
  NotI: "GCGGCCGC",
  XhoI: "CTCGAG",
  PstI: "CTGCAG",
  SalI: "GTCGAC",
  XbaI: "TCTAGA",
  KpnI: "GGTACC",
  SacI: "GAGCTC",
  SmaI: "CCCGGG",
  XmaI: "CCCGGG",
  NcoI: "CCATGG",
  NdeI: "CATATG",
  BglII: "AGATCT",
  EcoRV: "GATATC",
  SpeI: "ACTAGT",
  NheI: "GCTAGC",
  MluI: "ACGCGT",
  AscI: "GGCGCGCC",
  AgeI: "ACCGGT",
  SphI: "GCATGC",
  ApaI: "GGGCCC",
  HpaI: "GTTAAC",
  ClaI: "ATCGAT",
  SnaBI: "TACGTA",
  AflII: "CTTAAG",
  NsiI: "ATGCAT",
  SbfI: "CCTGCAGG",
  BstEII: "GGTNACC",
};

const IUPAC: Record<string, string> = {
  A: "A",
  C: "C",
  G: "G",
  T: "T",
  R: "[AG]",
  Y: "[CT]",
  S: "[GC]",
  W: "[AT]",
  K: "[GT]",
  M: "[AC]",
  B: "[CGT]",
  D: "[AGT]",
  H: "[ACT]",
  V: "[ACG]",
  N: "[ACGT]",
};

function iupacToRegex(site: string): RegExp {
  return new RegExp(
    site
      .toUpperCase()
      .split("")
      .map((c) => IUPAC[c] ?? c)
      .join(""),
    "g",
  );
}

export function reverseComplement(seq: string): string {
  const map: Record<string, string> = { A: "T", T: "A", C: "G", G: "C", N: "N" };
  return seq
    .toUpperCase()
    .split("")
    .reverse()
    .map((c) => map[c] ?? c)
    .join("");
}

function findRestrictionSites(args: Record<string, unknown>): string {
  const seq = String(args.dna_sequence ?? "").toUpperCase().replace(/\s/g, "");
  if (!seq) return "错误：dna_sequence 为空。";
  if (!/^[ACGTNRYSWKMBDHV]+$/.test(seq)) return "错误：dna_sequence 含非法碱基字符。";

  const requested = Array.isArray(args.enzymes) ? (args.enzymes as string[]).map(String) : [];
  const names = requested.length ? requested : Object.keys(ENZYMES);
  const unknown = names.filter((n) => !ENZYMES[n]);
  if (unknown.length && requested.length) {
    return `错误：未知酶 ${unknown.join("、")}。可用：${Object.keys(ENZYMES).join("、")}`;
  }

  const circular = args.is_circular !== false;
  // For a circular molecule, sites spanning the origin must be found too.
  const hay = circular ? seq + seq.slice(0, 20) : seq;
  const lines: string[] = [];
  for (const name of names) {
    const site = ENZYMES[name];
    if (!site) continue;
    const re = iupacToRegex(site);
    const positions: number[] = [];
    for (const m of hay.matchAll(re)) {
      const p = (m.index ?? 0) + 1; // 1-based
      if (p > seq.length) continue;
      positions.push(p);
    }
    if (positions.length) lines.push(`${name}（${site}）：${positions.join(", ")}（${positions.length} 个位点）`);
  }
  if (!lines.length) return `序列长度 ${seq.length} bp（${circular ? "环状" : "线性"}）：未发现所列酶的识别位点。`;
  return `序列长度 ${seq.length} bp（${circular ? "环状" : "线性"}）：\n${lines.join("\n")}`;
}

function pcrSimple(args: Record<string, unknown>): string {
  const seq = String(args.sequence ?? "").toUpperCase().replace(/\s/g, "");
  const fwd = String(args.forward_primer ?? "").toUpperCase().replace(/\s/g, "");
  const rev = String(args.reverse_primer ?? "").toUpperCase().replace(/\s/g, "");
  if (!seq || !fwd || !rev) return "错误：sequence / forward_primer / reverse_primer 均为必填。";

  const circular = args.circular === true;
  const hay = circular ? seq + seq : seq;
  const f = hay.indexOf(fwd);
  if (f < 0) return `错误：正向引物 ${fwd} 未在模板中找到。`;
  // The reverse primer binds the complement strand; the product carries its
  // reverse complement in the top strand.
  const rc = reverseComplement(rev);
  const r = hay.indexOf(rc, f + fwd.length);
  if (r < 0) return `错误：反向引物 ${rev}（模板链 ${rc}）未在正向引物下游找到。`;
  const product = hay.slice(f, r + rc.length);
  const gc = product.length ? Math.round(((product.match(/[GC]/g) || []).length / product.length) * 1000) / 10 : 0;
  return [
    `产物长度：${product.length} bp`,
    `起点：${f + 1}（1-based）`,
    `正向引物：${fwd}（${fwd.length} nt）`,
    `反向引物：${rev}（${rev.length} nt）`,
    `GC 含量：${gc}%`,
  ].join("\n");
}

const ANNEALING_PROTOCOL = [
  "寡核苷酸退火方案（oligo annealing）",
  "1. 将正/反向寡核苷酸用 TE buffer 稀释至 100 μM 母液。",
  "2. 取等体积（各 5 μL）混合，加入 45 μL 退火缓冲液（10 mM Tris-HCl pH 8.0, 50 mM NaCl）。",
  "3. 95 °C 加热 5 min，随后缓慢降温至室温（约 1 °C/min，可用 PCR 仪梯度降温）。",
  "4. 退火产物即为双链插入片段，可直接用于连接反应（终浓度约 10 μM）。",
].join("\n");

/** Mirrors `get_gene_set_enrichment_analysis_supported_database_list()`. */
const ENRICHMENT_DATABASES = [
  "GO_Biological_Process_2023",
  "GO_Cellular_Component_2023",
  "GO_Molecular_Function_2023",
  "KEGG_2021_Human",
  "Reactome_2022",
  "MSigDB_Hallmark_2020",
  "WikiPathway_2023_Human",
  "BioPlanet_2019",
  "DisGeNET",
  "OMIM_Disease",
];

/* ------------------------------------------------------------------ *
 * Registry
 * ------------------------------------------------------------------ */

export const BIOMNI_TOOLS: BiomniToolMeta[] = [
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
  {
    name: "get_gene_set_enrichment_analysis_supported_database_list",
    module: "genomics",
    kind: "native",
    summary: "列出富集分析支持的基因集数据库清单。",
    params: [],
  },

  // ---- native: pure sequence maths (biomni/tool/molecular_biology.py) ----
  {
    name: "find_restriction_sites",
    module: "molecular_biology",
    kind: "native",
    summary: "在 DNA 序列中查找限制性酶切位点（支持环状/线性、IUPAC 简并位点）。",
    params: [
      { name: "dna_sequence", type: "string", required: true, description: "DNA 序列（ACGT…）" },
      { name: "enzymes", type: "string[]", description: "酶名列表，如 [\"EcoRI\",\"BamHI\"]；留空则查全部常用酶" },
      { name: "is_circular", type: "boolean", description: "是否为环状分子，默认 true" },
    ],
  },
  {
    name: "pcr_simple",
    module: "molecular_biology",
    kind: "native",
    summary: "用给定的正/反向引物在模板上做简单 PCR，返回产物长度、位置与 GC 含量。",
    params: [
      { name: "sequence", type: "string", required: true, description: "模板序列" },
      { name: "forward_primer", type: "string", required: true, description: "正向引物" },
      { name: "reverse_primer", type: "string", required: true, description: "反向引物" },
      { name: "circular", type: "boolean", description: "模板是否环状，默认 false" },
    ],
  },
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
  {
    name: "get_oligo_annealing_protocol",
    module: "molecular_biology",
    kind: "native",
    summary: "返回寡核苷酸退火（oligo annealing）标准操作步骤。",
    params: [],
  },

  // ---- routed: needs Python / GPU / data lake, handled by the gateway ----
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
    pipelineId: "sandbox-96",
    params: [{ name: "command", type: "string", required: true, description: "要执行的 Python 代码" }],
  },
];

export function biomniTool(name: string): BiomniToolMeta | undefined {
  return BIOMNI_TOOLS.find((t) => t.name === name);
}

export function biomniToolNames(kind?: BiomniToolKind): string[] {
  return BIOMNI_TOOLS.filter((t) => !kind || t.kind === kind).map((t) => t.name);
}

/** Short digest injected into the system prompt so 智生 knows the toolbox. */
export function biomniCatalogDigest(): string {
  const native = BIOMNI_TOOLS.filter((t) => t.kind === "native")
    .map((t) => `${t.name}(${t.params.filter((p) => p.required).map((p) => p.name).join(", ")})`)
    .join("、");
  const routed = BIOMNI_TOOLS.filter((t) => t.kind === "routed")
    .map((t) => t.name)
    .join("、");
  return (
    `可用生信工具（Biomni 原生，可直接调用）：${native}。` +
    `重工具（需 python/gpu，交给分析网关：可起草为确认门控的分析计划，未确认不扣积分，` +
    `在确认前不要声称已经跑出结果）：${routed}。`
  );
}

export type BiomniToolSchema = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

/** Tool-calling schemas for the *native* tools only — routed ones are not callable. */
export function biomniToolSchemas(): BiomniToolSchema[] {
  return BIOMNI_TOOLS.filter((t) => t.kind === "native").map((t) => {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const p of t.params) {
      properties[p.name] = {
        type: p.type === "string[]" ? "array" : p.type,
        ...(p.type === "string[]" ? { items: { type: "string" } } : {}),
        description: p.description,
      };
      if (p.required) required.push(p.name);
    }
    return {
      type: "function",
      function: {
        name: t.name,
        description: `${t.summary}（来自 Biomni ${t.module}）`,
        parameters: { type: "object", properties, required, additionalProperties: false },
      },
    };
  });
}

/* ------------------------------------------------------------------ *
 * Execution
 * ------------------------------------------------------------------ */

export type BiomniContext = {
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /**
   * Present when the caller can draft a plan on the user's behalf. Without
   * these, a routed tool can only explain what it needs.
   */
  userId?: string;
  projectId?: string;
};

const USER_AGENT = "BioGenius-Zhisheng/1.0 (biomni bridge)";

async function getJson(url: string, ctx: BiomniContext, accept = "application/json"): Promise<unknown> {
  const f = ctx.fetchImpl ?? fetch;
  const res = await f(url, {
    headers: { Accept: accept, "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(ctx.timeoutMs ?? 8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function getText(url: string, ctx: BiomniContext, accept = "text/plain"): Promise<string> {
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

type Impl = (args: Record<string, unknown>, ctx: BiomniContext) => Promise<string> | string;

const NATIVE_IMPL: Record<string, Impl> = {
  get_gene_set_enrichment_analysis_supported_database_list: () =>
    `支持的基因集数据库（${ENRICHMENT_DATABASES.length} 个）：\n${ENRICHMENT_DATABASES.map((d) => `- ${d}`).join("\n")}`,

  get_oligo_annealing_protocol: () => ANNEALING_PROTOCOL,

  find_restriction_sites: findRestrictionSites,
  pcr_simple: pcrSimple,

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
    const data = (await getJson(`https://rest.uniprot.org/uniprotkb/${encodeURIComponent(id)}.json`, ctx)) as Record<string, any>;
    const seq = data.sequence?.length ?? "?";
    const names = (data.proteinDescription?.recommendedName?.fullName?.value ?? "") as string;
    const genes = (data.genes ?? []).map((g: any) => g.geneName?.value).filter(Boolean).join(", ");
    return [
      `UniProt ${data.primaryAccession ?? id}`,
      `蛋白名：${names || "—"}`,
      `基因：${genes || "—"}`,
      `物种：${data.organism?.scientificName ?? "—"}`,
      `序列长度：${seq} aa`,
      `是否已审阅：${data.entryType ?? "—"}`,
    ].join("\n");
  },

  query_alphafold: async (args, ctx) => {
    const id = String(args.protein_id ?? "").trim();
    if (!id) return "错误：缺少 protein_id。";
    const data = (await getJson(`https://alphafold.ebi.ac.uk/api/prediction/${encodeURIComponent(id)}`, ctx)) as any[];
    if (!Array.isArray(data) || !data.length) return `AlphaFold 中没有 ${id} 的预测结构。`;
    return data
      .slice(0, 3)
      .map((e) => `AlphaFold ${e.entryId ?? id}\n平均 pLDDT：${e.globalMetricValue ?? "—"}\n条目创建：${e.entryCreatedDate ?? "—"}`)
      .join("\n---\n");
  },

  query_interpro: async (args, ctx) => {
    const id = String(args.protein_id ?? "").trim();
    if (!id) return "错误：缺少 protein_id。";
    const data = (await getJson(
      `https://www.ebi.ac.uk/interpro/api/entry/all/protein/uniprot/${encodeURIComponent(id)}/?page_size=20`,
      ctx,
    )) as any;
    const results = data?.results ?? [];
    if (!results.length) return `InterPro 中没有 ${id} 的结构域注释。`;
    return results
      .slice(0, 15)
      .map((r: any) => `- ${r.metadata?.accession} ${r.metadata?.name ?? ""}（${r.metadata?.type ?? ""}）`)
      .join("\n");
  },

  query_pdb: async (args, ctx) => {
    const id = String(args.pdb_id ?? "").trim().toUpperCase();
    if (!id) return "错误：缺少 pdb_id。";
    const data = (await getJson(`https://data.rcsb.org/rest/v1/core/entry/${encodeURIComponent(id)}`, ctx)) as any;
    return [
      `PDB ${id}`,
      `标题：${data.struct?.title ?? "—"}`,
      `实验方法：${(data.exptl ?? []).map((e: any) => e.method).filter(Boolean).join(", ") || "—"}`,
      `分辨率：${data.rcsb_entry_info?.resolution_combined?.[0] ?? "—"} Å`,
      `发布日期：${data.rcsb_accession_info?.initial_release_date ?? "—"}`,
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
    const esearch = (await getJson(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=clinvar&retmode=json&retmax=${limit}&term=${encodeURIComponent(`${gene}[gene]`)}`,
      ctx,
    )) as any;
    const ids: string[] = esearch?.esearchresult?.idlist ?? [];
    if (!ids.length) return `ClinVar 中没有 ${gene} 的变异记录。`;
    const summary = (await getJson(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=clinvar&retmode=json&id=${ids.join(",")}`,
      ctx,
    )) as any;
    const lines = ids.map((id) => {
      const r = summary?.result?.[id];
      return `- ${id} ${r?.title ?? ""}（临床意义：${r?.germline_classification?.description ?? r?.clinical_significance?.description ?? "—"}）`;
    });
    return `ClinVar ${gene}（${ids.length} 条）：\n${lines.join("\n")}`;
  },

  query_dbsnp: async (args, ctx) => {
    const rsid = String(args.rsid ?? "").replace(/^rs/i, "").trim();
    if (!rsid) return "错误：缺少 rsid。";
    const data = (await getJson(`https://api.ncbi.nlm.nih.gov/variation/v0/refsnp/${encodeURIComponent(rsid)}`, ctx)) as any;
    const placements = (data?.primary_snapshot_data?.placements_with_allele ?? [])
      .map((p: any) => p.seq_id)
      .filter(Boolean)
      .slice(0, 5);
    return [
      `dbSNP rs${rsid}`,
      `参考等位：${data?.primary_snapshot_data?.allele_annotations?.[0]?.frequency?.[0]?.allele_count ?? "—"}`,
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
    const data = (await getJson(
      `https://maayanlab.cloud/archs4/api/coexpression/${encodeURIComponent(gene)}?limit=${K}`,
      ctx,
    )) as any;
    const list: any[] = Array.isArray(data) ? data : (data?.results ?? []);
    if (!list.length) return `ARCHS4 中没有 ${gene} 的共表达结果。`;
    return `ARCHS4 ${gene} 共表达基因（前 ${Math.min(K, list.length)} 个）：\n${list
      .slice(0, K)
      .map((r: any, i: number) => `${i + 1}. ${r.gene ?? r.symbol ?? JSON.stringify(r)}${r.correlation !== undefined ? `（r=${r.correlation}）` : ""}`)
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
async function routeToGateway(
  meta: BiomniToolMeta,
  args: Record<string, unknown>,
  ctx: BiomniContext,
): Promise<string> {
  const needs = (meta.needs ?? []).join(" / ") || "额外运行环境";
  const head = `「${meta.name}」（Biomni ${meta.module}）需要 ${needs}，不能在对话中直接运行。`;

  if (!ctx.userId || !ctx.projectId) {
    return `${head}请在工作台中打开一个项目后再调用它，我会把它起草成可执行的分析计划。`;
  }
  if (!meta.pipelineId) {
    return `${head}该工具尚未绑定可执行的分析流程，暂时无法提交。`;
  }

  // Loaded lazily: the registry must stay importable without a database, so
  // the pure-tool tests never need one.
  let jobs: typeof import("@/lib/hpc/jobs");
  try {
    jobs = await import("@/lib/hpc/jobs");
  } catch {
    return `${head}分析网关暂不可用，请稍后再试。`;
  }

  try {
    const pipe = getPipeline(meta.pipelineId);
    const plan = await jobs.createDraftPlan({
      userId: ctx.userId,
      projectId: ctx.projectId,
      pipelineId: meta.pipelineId,
      params: {
        goal: `Biomni 工具 ${meta.name}`,
        biomniTool: meta.name,
        biomniModule: meta.module,
        biomniArgs: args,
        workbenchMode: "orchestrate",
      },
      sampleCount: 1,
      routeSource: `biomni:${meta.module}`,
    });
    await jobs.attachPlanRun(plan.id, defaultPlanSteps(pipe));
    return [
      head,
      `已把它起草为「${pipe.name}」分析计划（草稿 ${plan.id}，${pipe.priceCopy}）。`,
      `请在中间栏核对后点击确认 —— 未确认不会预冻结积分，也不会开始计算。`,
    ].join("");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return `${head}暂未能起草计划：${msg}`;
  }
}

/**
 * Run one Biomni tool. Always resolves to a string.
 *
 * A `routed` tool is not executed here: it is drafted as a confirm-gated plan,
 * so the model can never claim GPU work happened when it has not.
 */
export async function runBiomniTool(
  name: string,
  argsJson: string,
  ctx: BiomniContext = {},
): Promise<string> {
  const meta = biomniTool(name);
  if (!meta) return `错误：未知 Biomni 工具「${name}」。可用：${biomniToolNames("native").join("、")}`;

  let args: Record<string, unknown> = {};
  if (argsJson) {
    try {
      args = JSON.parse(argsJson) as Record<string, unknown>;
    } catch {
      args = {};
    }
  }

  if (meta.kind === "routed") return await routeToGateway(meta, args, ctx);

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
