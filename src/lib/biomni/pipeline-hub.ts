/** The captured nf-core reference topics. These are not promises that the
 * corresponding nf-core workflows can be executed by BioAgent.
 *
 * `description` is the upstream English one-liner captured from the reference
 * page (Biomni keeps pipeline data in English even in the zh UI); the zh/en
 * fields are kept for other surfaces that may localize the short label. */
export const PIPELINE_REFERENCES = [
  { id: "fetchngs", title: "FetchNGS", description: "Pipeline to fetch metadata and raw FastQ files from public databases", zh: "从公共测序数据库获取数据的参考流程", en: "Reference workflow for retrieving public sequencing data", related: [] },
  { id: "rnaseq", title: "RNA-seq", description: "RNA sequencing analysis pipeline for gene/isoform quantification and extensive quality control.", zh: "RNA 测序分析参考流程", en: "Reference workflow for RNA sequencing analysis", related: ["bulk-rnaseq-v1", "bulk-rnaseq-fastq-v1"] },
  { id: "sarek", title: "Sarek", description: "An open-source analysis pipeline to detect germline or somatic variants from whole genome or targeted sequencing", zh: "基因组变异分析参考流程", en: "Reference workflow for genomic variant analysis", related: [] },
  { id: "scrnaseq", title: "scRNA-seq", description: "Pipeline for processing 10x Genomics single cell rnaseq data", zh: "单细胞 RNA 测序参考流程", en: "Reference workflow for single-cell RNA sequencing", related: ["scrna-seq-v1"] },
  { id: "chipseq", title: "ChIP-seq", description: "ChIP-seq peak-calling and differential analysis pipeline.", zh: "ChIP 测序分析参考流程", en: "Reference workflow for ChIP sequencing", related: ["chipseq-v1"] },
  { id: "atacseq", title: "ATAC-seq", description: "ATACSeq peak-calling and differential analysis pipeline.", zh: "染色质可及性分析参考流程", en: "Reference workflow for chromatin accessibility analysis", related: ["atac-bulk-v1"] },
  { id: "methylseq", title: "Methyl-seq", description: "Methylation (Bisulfite-Sequencing) Best Practice analysis pipeline, part of the nf-core community.", zh: "DNA 甲基化测序参考流程", en: "Reference workflow for DNA methylation sequencing", related: [] },
  { id: "nanoseq", title: "Nano-seq", description: "A pipeline to demultiplex, QC and map Nanopore data", zh: "纳米孔测序数据分析参考流程", en: "Reference workflow for nanopore sequencing data", related: [] },
  { id: "raredisease", title: "Rare disease", description: "call and score variants from WGS/WES of rare disease patients", zh: "罕见病基因组分析参考流程", en: "Reference workflow for rare disease genomics", related: [] },
  { id: "oncoanalyser", title: "Oncoanalyser", description: "A comprehensive cancer DNA/RNA analysis and reporting pipeline", zh: "肿瘤测序分析参考流程", en: "Reference workflow for cancer sequencing analysis", related: [] },
] as const;

/** Translations of catalog entries only; capability and inclusion come from
 * the real catalog, and these are related analyses rather than nf-core ports. */
export const RELATED_COPY: Record<string, { title: { zh: string; en: string }; zh: string; en: string }> = {
  "bulk-rnaseq-v1": { title: { zh: "Bulk RNA-Seq 标准分析", en: "Bulk RNA-seq standard analysis" }, zh: "计数矩阵的演示分析，不处理 FASTQ。", en: "Demonstration analysis of count matrices; does not process FASTQ." },
  "bulk-rnaseq-fastq-v1": { title: { zh: "Bulk RNA-Seq FASTQ 分析", en: "Bulk RNA-seq FASTQ analysis" }, zh: "FASTQ 输入的 BioAgent 分析流程。", en: "BioAgent analysis workflow for FASTQ input." },
  "scrna-seq-v1": { title: { zh: "单细胞 RNA-Seq 标准", en: "Single-cell RNA-seq standard" }, zh: "基因×细胞计数矩阵的质控、归一化与聚类，不处理 FASTQ。", en: "QC, normalization and clustering of gene-by-cell count matrices; does not process FASTQ." },
  "chipseq-v1": { title: { zh: "ChIP-Seq / CUT&Tag", en: "ChIP-seq / CUT&Tag" }, zh: "汇总已调用的 narrowPeak/BED，不进行 FASTQ 比对或 MACS2 峰检测。", en: "Summarizes called narrowPeak/BED data; does not align FASTQ or run MACS2 peak calling." },
  "atac-bulk-v1": { title: { zh: "ATAC-Seq（bulk）", en: "ATAC-seq (bulk)" }, zh: "对已定量的峰计数做差异分析，不进行比对或峰检测。", en: "Differential analysis of quantified peak counts; no alignment or peak calling." },
};
