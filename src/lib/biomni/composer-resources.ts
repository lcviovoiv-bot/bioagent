/**
 * Composer `@` / `#` resource suggestions.
 *
 * Biomni Lab's Resources typeahead covers databases, tools, and packages.
 * This client index backs inline `@` typeahead until a full resources panel
 * ships; DB_PROTOCOLS extends the curated set without duplicating ids.
 */

import { DB_PROTOCOLS } from "@/lib/agent/biomni/db-protocol";

export type ComposerResourceKind = "database" | "tool" | "package";

export type ComposerResourceSection = "all" | ComposerResourceKind;

export type ComposerResource = {
  id: string;
  name: string;
  kind: ComposerResourceKind;
  description: string;
  descriptionZh: string;
};

/** Curated Biomni-style resources (docs + common lab references). */
const COMPOSER_RESOURCES_CURATED: ComposerResource[] = [
  { id: "pubmed", name: "PubMed", kind: "database", description: "Biomedical literature (NCBI).", descriptionZh: "生物医学文献（NCBI）。" },
  { id: "uniprot", name: "UniProt", kind: "database", description: "Protein sequences and annotations.", descriptionZh: "蛋白质序列与注释。" },
  { id: "pdb", name: "PDB", kind: "database", description: "Experimentally determined structures.", descriptionZh: "实验测定的三维结构。" },
  { id: "ensembl", name: "Ensembl", kind: "database", description: "Genome annotation and BioMart.", descriptionZh: "基因组注释与 BioMart。" },
  { id: "clinvar", name: "ClinVar", kind: "database", description: "Variant clinical significance.", descriptionZh: "变异临床意义。" },
  { id: "geo", name: "GEO", kind: "database", description: "Gene Expression Omnibus datasets.", descriptionZh: "基因表达综合数据库。" },
  { id: "open-targets", name: "Open Targets", kind: "database", description: "Target–disease associations.", descriptionZh: "靶点—疾病关联。" },
  { id: "gwas-catalog", name: "GWAS Catalog", kind: "database", description: "Published GWAS associations.", descriptionZh: "已发表的 GWAS 关联。" },
  { id: "alphafold", name: "AlphaFold DB", kind: "database", description: "Predicted protein structures.", descriptionZh: "预测的蛋白质结构。" },
  { id: "chembl", name: "ChEMBL", kind: "database", description: "Bioactive molecules and assays.", descriptionZh: "活性分子与实验数据。" },
  { id: "string", name: "STRING", kind: "database", description: "Protein–protein interaction networks.", descriptionZh: "蛋白质相互作用网络。" },
  { id: "kegg", name: "KEGG", kind: "database", description: "Pathways and orthology.", descriptionZh: "通路与同源分类。" },
  { id: "star", name: "STAR", kind: "tool", description: "RNA-seq splice-aware aligner.", descriptionZh: "RNA-seq 剪接感知比对。" },
  { id: "salmon", name: "Salmon", kind: "tool", description: "Transcript quantification.", descriptionZh: "转录本定量。" },
  { id: "macs2", name: "MACS2", kind: "tool", description: "ChIP/ATAC peak calling.", descriptionZh: "ChIP/ATAC 峰检测。" },
  { id: "blast", name: "BLAST", kind: "tool", description: "Sequence similarity search.", descriptionZh: "序列相似性搜索。" },
  { id: "deseq2", name: "DESeq2", kind: "package", description: "Differential expression in R.", descriptionZh: "R 差异表达分析。" },
  { id: "scanpy", name: "Scanpy", kind: "package", description: "Single-cell analysis in Python.", descriptionZh: "Python 单细胞分析。" },
  { id: "biopython", name: "Biopython", kind: "package", description: "Sequence and bioinformatics utilities.", descriptionZh: "序列与生信工具库。" },
  { id: "rdkit", name: "RDKit", kind: "package", description: "Cheminformatics toolkit.", descriptionZh: "化学信息学工具包。" },
];

const curatedIds = new Set(COMPOSER_RESOURCES_CURATED.map((resource) => resource.id));

const protocolResources: ComposerResource[] = DB_PROTOCOLS.filter((protocol) => !curatedIds.has(protocol.id)).map((protocol) => ({
  id: protocol.id,
  name: protocol.name,
  kind: "database",
  description: protocol.summary,
  descriptionZh: protocol.summary,
}));

export const COMPOSER_RESOURCES: readonly ComposerResource[] = [
  ...COMPOSER_RESOURCES_CURATED,
  ...protocolResources,
];

export function resourceSectionLabel(section: ComposerResourceSection, english: boolean): string {
  if (section === "all") return english ? "All" : "全部";
  return resourceKindLabel(section, english);
}

export function resourceKindLabel(kind: ComposerResourceKind, english: boolean): string {
  if (kind === "database") return english ? "Database" : "数据库";
  if (kind === "tool") return english ? "Tool" : "工具";
  return english ? "Package" : "软件包";
}
