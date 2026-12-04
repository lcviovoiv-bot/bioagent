/**
 * Biomni database protocol & domain knowledge (T12).
 *
 * Upstream ships 33 pickled "schema" files under
 * `upstream/biomni/biomni/tool/schema_db/*.pkl` and `database.py` loads them
 * with `pickle.load` — i.e. it *deserializes untrusted bytes*. Every one is a
 * pickle-protocol-4 dict (leading `\x80\x04`), and none of them are needed to
 * describe the protocol: each `.pkl` is just a frozen cache of a public REST
 * API that `database.py` already hard-codes.
 *
 * This module therefore encodes the *traceable protocol* (which public
 * database, which public API base, which domain, which category) for all 33,
 * plus a per-domain success/failure sample pair, WITHOUT ever opening a pkl.
 * It is the deterministic, RAG-able equivalent of the schema caches: the audit
 * trail (public source) is preserved, the untrusted bytes are not executed.
 */

import type { BioAgentParam } from "./registry";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export type DbDomain =
  | "protein"
  | "genomics"
  | "clinical"
  | "pharmacology"
  | "pathway"
  | "literature"
  | "chemistry"
  | "taxonomy"
  | "structure"
  | "proteomics"
  | "interaction"
  | "expression";

export type DbProtocol = {
  /** The `.pkl` basename without extension (kept identical for auditability). */
  id: string;
  /** Human name of the public database. */
  name: string;
  /** Public REST API base the upstream tool actually calls. */
  apiBase: string;
  domain: DbDomain;
  category: "reference" | "experimental" | "clinical" | "pathway" | "literature";
  /** One-line description of what the database provides. */
  summary: string;
  /**
   * Whether the public API requires an API key / token for typical use.
   * `true` = auth typically required (upstream reads an env var).
   */
  authRequired: boolean;
  /**
   * Whether upstream ships a `schema_db/<id>.pkl` cache for this protocol.
   * Defaults to `true`; `alphafold` is `false` because it is a Biomni native
   * tool with a public REST API but no upstream pickle cache. `auditDbProtocols`
   * only audits the `true` set, so adding a native-only protocol can never be
   * mistaken for pkl drift.
   */
  pklBacked?: boolean;
};

/* ------------------------------------------------------------------ *
 * Frozen protocol table (33 pkl-backed databases + native alphafold)
 * ---------------------------------------------------------------- */

export const DB_PROTOCOLS: Readonly<DbProtocol[]> = [
  // ---- protein ----
  { id: "uniprot", name: "UniProt", apiBase: "https://rest.uniprot.org", domain: "protein", category: "reference", summary: "蛋白序列、注释、功能与物种。", authRequired: false },
  { id: "interpro", name: "InterPro", apiBase: "https://www.ebi.ac.uk/interpro/api", domain: "protein", category: "reference", summary: "蛋白结构域与功能位点注释。", authRequired: false },
  { id: "stringdb", name: "STRING", apiBase: "https://string-db.org/api", domain: "interaction", category: "reference", summary: "蛋白-蛋白互作网络。", authRequired: false },
  { id: "quickgo", name: "QuickGO", apiBase: "https://www.ebi.ac.uk/QuickGO/services", domain: "protein", category: "reference", summary: "GO 注释与本体。", authRequired: false },

  // ---- genomics ----
  { id: "ensembl", name: "Ensembl", apiBase: "https://rest.ensembl.org", domain: "genomics", category: "reference", summary: "基因组注释、序列与变异。", authRequired: false },
  { id: "ucsc", name: "UCSC Genome Browser", apiBase: "https://api.genome.ucsc.edu", domain: "genomics", category: "reference", summary: "基因组序列与坐标数据。", authRequired: false },
  { id: "dbsnp", name: "dbSNP", apiBase: "https://api.ncbi.nlm.nih.gov/variation", domain: "genomics", category: "reference", summary: "单核苷酸多态与变异。", authRequired: false },
  { id: "gnomad", name: "gnomAD", apiBase: "https://gnomad.broadinstitute.org/api", domain: "genomics", category: "reference", summary: "人群基因组变异频率。", authRequired: false },
  { id: "gwas_catalog", name: "GWAS Catalog", apiBase: "https://www.ebi.ac.uk/gwas/rest/api", domain: "genomics", category: "reference", summary: "全基因组关联研究。", authRequired: false },
  { id: "encode", name: "ENCODE", apiBase: "https://www.encodeproject.org", domain: "genomics", category: "experimental", summary: "功能基因组学实验数据。", authRequired: false },
  { id: "remap", name: "ReMap", apiBase: "https://remap.univ-amu.fr/api/v1", domain: "genomics", category: "experimental", summary: "转录因子结合位点目录。", authRequired: false },
  { id: "geo", name: "NCBI GEO", apiBase: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils", domain: "expression", category: "experimental", summary: "基因表达数据集（GSE）。", authRequired: false },

  // ---- clinical ----
  { id: "clinvar", name: "ClinVar", apiBase: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils", domain: "clinical", category: "clinical", summary: "临床相关变异与解读。", authRequired: false },
  { id: "clinicaltrials", name: "ClinicalTrials.gov", apiBase: "https://clinicaltrials.gov/api/v2", domain: "clinical", category: "clinical", summary: "临床试验注册信息。", authRequired: false },
  { id: "openfda", name: "openFDA", apiBase: "https://api.fda.gov", domain: "clinical", category: "clinical", summary: "FDA 药品不良反应事件。", authRequired: false },
  { id: "dailymed", name: "DailyMed", apiBase: "https://dailymed.nlm.nih.gov/dailymed/services/v2", domain: "clinical", category: "clinical", summary: "药品说明书与标签。", authRequired: false },
  { id: "cbioportal", name: "cBioPortal", apiBase: "https://www.cbioportal.org/api", domain: "clinical", category: "experimental", summary: "癌症基因组学与临床数据。", authRequired: false },

  // ---- pharmacology ----
  { id: "chembl", name: "ChEMBL", apiBase: "https://www.ebi.ac.uk/chembl/api/data", domain: "pharmacology", category: "reference", summary: "生物活性分子与靶点。", authRequired: false },
  { id: "gtopdb", name: "Guide to PHARMACOLOGY", apiBase: "https://www.guidetopharmacology.org/services", domain: "pharmacology", category: "reference", summary: "药物靶点与配体。", authRequired: false },
  { id: "opentarget", name: "Open Targets", apiBase: "https://api.platform.opentargets.org/api/v4", domain: "pharmacology", category: "reference", summary: "靶点-疾病关联证据。", authRequired: false },
  { id: "unichem", name: "UniChem", apiBase: "https://www.ebi.ac.uk/unichem/api/v1", domain: "chemistry", category: "reference", summary: "化合物跨库标识映射。", authRequired: false },

  // ---- pathway ----
  { id: "kegg", name: "KEGG", apiBase: "https://rest.kegg.jp", domain: "pathway", category: "pathway", summary: "代谢通路与基因功能。", authRequired: false },
  { id: "reactome", name: "Reactome", apiBase: "https://reactome.org/ContentService", domain: "pathway", category: "pathway", summary: "信号与代谢通路。", authRequired: false },
  { id: "jaspar", name: "JASPAR", apiBase: "https://jaspar.elixir.no/api/v1", domain: "genomics", category: "reference", summary: "转录因子结合矩阵。", authRequired: false },

  // ---- chemistry ----
  { id: "pubchem", name: "PubChem", apiBase: "https://pubchem.ncbi.nlm.nih.gov/rest/pug", domain: "chemistry", category: "reference", summary: "化合物结构与性质。", authRequired: false },

  // ---- structure ----
  { id: "pdb", name: "RCSB PDB", apiBase: "https://data.rcsb.org/rest/v1", domain: "structure", category: "reference", summary: "蛋白质三维结构。", authRequired: false },
  { id: "emdb", name: "EMDB", apiBase: "https://www.ebi.ac.uk/emdb/api", domain: "structure", category: "experimental", summary: "电子显微镜结构图谱。", authRequired: false },
  // No upstream <id>.pkl: AlphaFold is a Biomni native tool over a public
  // REST API. It was registered in `registry.ts` but missing here, which the
  // tool↔protocol audit reported as `unmappedTool: ["query_alphafold"]`.
  { id: "alphafold", name: "AlphaFold DB", apiBase: "https://alphafold.ebi.ac.uk/api", domain: "structure", category: "reference", summary: "蛋白质结构预测与 pLDDT 平均置信度。", authRequired: false, pklBacked: false },

  // ---- proteomics ----
  { id: "pride", name: "PRIDE", apiBase: "https://www.ebi.ac.uk/pride/ws/archive/v2", domain: "proteomics", category: "experimental", summary: "蛋白质组学质谱数据。", authRequired: false },

  // ---- taxonomy ----
  { id: "iucn", name: "IUCN Red List", apiBase: "https://apiv3.iucnredlist.org/api/v3", domain: "taxonomy", category: "reference", summary: "物种保护等级（需 token）。", authRequired: true },
  { id: "worms", name: "WoRMS", apiBase: "https://www.marinespecies.org/rest", domain: "taxonomy", category: "reference", summary: "海洋物种分类。", authRequired: false },
  { id: "mpd", name: "MPD", apiBase: "https://phenomedoc.jax.org/MPD_API", domain: "expression", category: "experimental", summary: "小鼠表型数据库。", authRequired: false },
  { id: "monarch", name: "Monarch Initiative", apiBase: "https://api.monarchinitiative.org/v3/api", domain: "clinical", category: "reference", summary: "基因-疾病-表型本体。", authRequired: false },
  { id: "paleobiology", name: "Paleobiology DB", apiBase: "https://paleobiodb.org/data1.2", domain: "taxonomy", category: "reference", summary: "古生物化石记录。", authRequired: false },
];

/* ------------------------------------------------------------------ *
 * Domain success/failure samples
 * ------------------------------------------------------------------ */

export type DomainSample = {
  domain: DbDomain;
  /** A representative query that should succeed on the public API. */
  success: string;
  /** A representative query that should fail / return empty. */
  failure: string;
  /** Why the failure case fails (for RAG ground-truth). */
  failureReason: string;
};

export const DOMAIN_SAMPLES: Readonly<DomainSample[]> = [
  { domain: "protein", success: "查询 UniProt accession P01308（胰岛素）", failure: "查询不存在的 accession QZZZZZ0", failureReason: "非法/不存在的 accession，API 返回 404 或空" },
  { domain: "genomics", success: "查询 dbSNP rs7412", failure: "查询 rs0000000000", failureReason: "rsID 不存在" },
  { domain: "clinical", success: "ClinVar 按基因 BRCA1 检索", failure: "按无记录基因 XYZABC 检索", failureReason: "基因符号无 ClinVar 记录" },
  { domain: "pharmacology", success: "ChEMBL 检索 aspirin 靶点", failure: "检索伪造的化合物 ID", failureReason: "ID 不存在" },
  { domain: "pathway", success: "KEGG 检索 pathway hsa00010", failure: "检索不存在的 pathway hsa99999", failureReason: "通路编号无效" },
  { domain: "literature", success: "PubMed 检索 TFEB hepatocellular carcinoma", failure: "检索无意义乱码词", failureReason: "无匹配文献" },
  { domain: "chemistry", success: "PubChem 检索 aspirin（CID 2244）", failure: "检索不存在的 CID", failureReason: "CID 不存在" },
  { domain: "taxonomy", success: "WoRMS 按学名检索 Balaenoptera", failure: "检索不存在的种名", failureReason: "种名无记录" },
  { domain: "structure", success: "RCSB PDB 查询 1TUP", failure: "查询 4 位不存在的 PDB ID", failureReason: "PDB ID 不存在" },
  { domain: "proteomics", success: "PRIDE 检索 project PXD000001", failure: "检索不存在的 project", failureReason: "project 编号无效" },
  { domain: "interaction", success: "STRING 查询 TP53 互作", failure: "查询无互作记录的孤儿基因", failureReason: "无互作数据" },
  { domain: "expression", success: "GEO 查询 GSE19188", failure: "查询不存在的 GSE 编号", failureReason: "GSE 编号无效" },
];

/* ------------------------------------------------------------------ *
 * Native tool ↔ protocol mapping (registry wiring)
 * ---------------------------------------------------------------- */

/**
 * One registry tool mapped onto its authoritative protocol. `params` is fed
 * verbatim into `biomniToolSchemas()` / argument validation by `registry.ts`,
 * so the protocol table — not a second hand-written schema — is what the model
 * sees. `tests/db-protocol.test.ts` pins this array to `BIOAGENT_TOOLS`.
 */
export type DbToolSpec = {
  /** FK → `DB_PROTOCOLS[i].id`. */
  protocolId: string;
  /** Registry tool name (`module: "database"`). */
  toolName: string;
  params: BioAgentParam[];
};

export const DB_TOOL_SPECS: readonly DbToolSpec[] = [
  {
    protocolId: "uniprot",
    toolName: "query_uniprot",
    params: [
      { name: "protein_id", type: "string", required: true, description: "UniProt accession，如 P00533" },
    ],
  },
  {
    protocolId: "alphafold",
    toolName: "query_alphafold",
    params: [{ name: "protein_id", type: "string", required: true, description: "UniProt accession" }],
  },
  {
    protocolId: "interpro",
    toolName: "query_interpro",
    params: [{ name: "protein_id", type: "string", required: true, description: "UniProt accession 或蛋白序列" }],
  },
  {
    protocolId: "pdb",
    toolName: "query_pdb",
    params: [{ name: "pdb_id", type: "string", required: true, description: "4 位 PDB ID，如 1TUP" }],
  },
  {
    protocolId: "kegg",
    toolName: "query_kegg",
    params: [
      { name: "query", type: "string", required: true, description: "关键词，如 apoptosis" },
      { name: "database", type: "string", description: "检索库：pathway（默认）或 genes" },
    ],
  },
  {
    protocolId: "stringdb",
    toolName: "query_stringdb",
    params: [
      { name: "protein_id", type: "string", required: true, description: "蛋白名/基因符号，如 TP53" },
      { name: "species", type: "integer", description: "NCBI 物种编号，默认 9606（人）" },
      { name: "limit", type: "integer", description: "返回互作数，默认 10，最大 50" },
    ],
  },
  {
    protocolId: "clinvar",
    toolName: "query_clinvar",
    params: [
      { name: "gene_symbol", type: "string", required: true, description: "基因符号，如 BRCA1" },
      { name: "limit", type: "integer", description: "返回条数，默认 10，最大 50" },
    ],
  },
  {
    protocolId: "dbsnp",
    toolName: "query_dbsnp",
    params: [{ name: "rsid", type: "string", required: true, description: "如 rs7412" }],
  },
  {
    protocolId: "geo",
    toolName: "query_geo",
    params: [{ name: "gse_id", type: "string", required: true, description: "如 GSE19188" }],
  },
];

export function dbToolSpec(protocolId: string): DbToolSpec | undefined {
  return DB_TOOL_SPECS.find((s) => s.protocolId === protocolId);
}

export function dbToolSpecByToolName(toolName: string): DbToolSpec | undefined {
  return DB_TOOL_SPECS.find((s) => s.toolName === toolName);
}

/**
 * Bidirectional audit of the native database tools against the mapping table.
 * Pass the native `module === "database"` tools. Upstream `tool/database.py`
 * functions share that module but are `routed`: they execute inside the A1
 * sandbox with upstream code and never load a pkl here, so they carry no
 * protocol mapping and must not be counted as drift.
 *
 *   - `unmappedTool`   — a database tool with no protocol mapping (drift: the
 *                        tool exists but cannot be traced to a public API);
 *   - `unusedProtocol` — a mapping whose protocol (or whose tool) is gone
 *                        (drift: the table points at something that no longer
 *                        exists in the registry / protocol table).
 *
 * The other 24 upstream databases have no Biomni native tool by design, so
 * they are *not* drift and are not reported here; `auditDbProtocols` owns the
 * pkl-table contract separately.
 */
export function auditToolProtocols(tools: readonly { name: string }[]): {
  unmappedTool: string[];
  unusedProtocol: string[];
  ok: boolean;
} {
  const specByTool = new Map(DB_TOOL_SPECS.map((s) => [s.toolName, s]));
  const toolNames = new Set(tools.map((t) => t.name));
  const unmappedTool = [...toolNames].filter((name) => !specByTool.has(name)).sort();
  const unusedProtocol = DB_TOOL_SPECS.filter(
    (s) => !toolNames.has(s.toolName) || !dbProtocol(s.protocolId),
  )
    .map((s) => s.protocolId)
    .sort();
  return { unmappedTool, unusedProtocol, ok: unmappedTool.length === 0 && unusedProtocol.length === 0 };
}

/* ------------------------------------------------------------------ *
 * Lookup & validation
 * ------------------------------------------------------------------ */

export function dbProtocol(id: string): DbProtocol | undefined {
  return DB_PROTOCOLS.find((d) => d.id === id);
}

export function dbProtocolsByDomain(domain: DbDomain): DbProtocol[] {
  return DB_PROTOCOLS.filter((d) => d.domain === domain);
}

export function allDbDomains(): DbDomain[] {
  const seen = new Set<DbDomain>();
  for (const d of DB_PROTOCOLS) seen.add(d.domain);
  return [...seen];
}

/**
 * Audit the frozen table against the upstream `schema_db` directory listing.
 * Returns every `.pkl` that has NO protocol entry, and every protocol entry
 * whose `.pkl` is missing from upstream — the contract must not drift from
 * the 33 shipped caches.
 */
export function auditDbProtocols(upstreamPklNames: string[]): { missingEntry: string[]; orphanEntry: string[]; ok: boolean } {
  // Only pkl-backed protocols participate: `alphafold` is a native-only
  // protocol and must never be reported as an orphaned pkl entry.
  const byId = new Set(DB_PROTOCOLS.filter((d) => d.pklBacked !== false).map((d) => d.id));
  const pkl = new Set(upstreamPklNames.map((n) => n.replace(/\.pkl$/i, "")));
  const missingEntry = [...pkl].filter((id) => !byId.has(id)).sort();
  const orphanEntry = [...byId].filter((id) => !pkl.has(id)).sort();
  return { missingEntry, orphanEntry, ok: missingEntry.length === 0 && orphanEntry.length === 0 };
}

/**
 * The "never deserialize" contract, made explicit: given a pkl byte prefix,
 * assert it is a pickle stream and refuse to load it. The only safe operation
 * is to *report* that it is untrusted and describe its public protocol
 * instead. Returns a human-readable refusal, never an object.
 */
export function refuseUntrustedPkl(id: string, head: Uint8Array | string): string {
  // Pickle protocol 2–4 streams begin with \x80\x02/\x80\x03/\x80\x04.
  const bytes = typeof head === "string" ? new TextEncoder().encode(head) : head;
  const isPickle = bytes.length >= 2 && bytes[0] === 0x80 && bytes[1] >= 0x02 && bytes[1] <= 0x05;
  if (isPickle) {
    const proto = dbProtocol(id);
    const desc = proto ? `（${proto.name}，公开 API ${proto.apiBase}）` : "";
    return `拒绝反序列化不可信 pickle「${id}.pkl」${desc}：这是 pickle 协议 ${bytes[1]} 流，仅作为公开 API 的缓存存在，不执行其内容。请改用公开协议查询。`;
  }
  return `「${id}.pkl」不是识别的 pickle 流，拒绝加载。`;
}
