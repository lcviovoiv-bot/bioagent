/**
 * Lexical retrieval metadata for catalog pipelines.
 * Regex routing remains in `matchPipelineIntent`; this index augments scoring.
 */
export const PIPELINE_RETRIEVAL: Record<
  string,
  { aliases: string[]; keywords: string[]; paramHints?: Record<string, unknown> }
> = {
  "plot-agent-v1": {
    aliases: ["plot", "画图", "画一张", "科研画图", "出图", "可视化"],
    keywords: ["火山图", "volcano", "pca", "柱状图", "bar", "svg"],
  },
  "bulk-rnaseq-v1": {
    aliases: ["bulk rna-seq", "bulk rnaseq", "rna-seq", "rnaseq", "转录组", "差异分析", "deseq"],
    keywords: ["counts", "表达矩阵", "deg", "padj", "log2fc"],
    paramHints: { species: "mouse", treatGroup: "treat", ctrlGroup: "ctrl" },
  },
  "bulk-rnaseq-fastq-v1": {
    aliases: ["fastq 全流程", "fastq rna", "hisat2"],
    keywords: ["fastq", "fastp", "featurecounts"],
  },
  "biogenius-v1": {
    aliases: ["biogenius", "多智能体", "chip-seq", "hi-c", "单细胞规划"],
    keywords: ["plan agent", "execute", "debug", "check"],
  },
  "scrna-seq-v1": {
    aliases: ["单细胞", "scrna", "sc-rna", "10x"],
    keywords: ["cellranger", "scanpy", "seurat"],
  },
  "enrichment-v1": {
    aliases: ["富集", "go kegg", "kegg", "reactome"],
    keywords: ["pathway", "通路"],
  },
  "wgs-v1": {
    aliases: ["wgs", "全基因组", "重测序"],
    keywords: ["whole genome"],
  },
  "wes-v1": {
    aliases: ["wes", "外显子组", "外显子测序"],
    keywords: ["exome"],
  },
  "spatial-tx-v1": {
    aliases: ["空间转录", "visium", "stereo-seq"],
    keywords: ["spatial transcriptomics"],
  },
  "spatial-neighbors-v1": {
    aliases: ["空间邻域", "spatial neighbors"],
    keywords: ["knn"],
  },
  "spatial-stats-v1": {
    aliases: ["空间自相关", "空间统计", "moran", "geary"],
    keywords: ["moran's i"],
  },
  "spatial-domains-v1": {
    aliases: ["空间结构域", "spatial domain"],
    keywords: ["spagcn"],
  },
  "spatial-comm-v1": {
    aliases: ["空间通讯", "空间配体受体"],
    keywords: ["commot"],
  },
  "sc-annotation-v1": {
    aliases: ["单细胞注释", "celltypist", "singler"],
    keywords: ["marker"],
  },
  "sc-batch-v1": {
    aliases: ["批次整合", "批次校正", "harmony"],
    keywords: ["scvi"],
  },
  "chipseq-v1": {
    aliases: ["chip-seq", "cut&tag", "cutnrun"],
    keywords: ["peak calling"],
  },
};

export const SPECIES_TEMPLATES: {
  id: string;
  aliases: string[];
  defaults: Record<string, unknown>;
  sampleCount: number;
}[] = [
  {
    id: "mouse-default",
    aliases: ["小鼠", "mouse", "mus musculus"],
    defaults: { species: "mouse", treatGroup: "treat", ctrlGroup: "ctrl" },
    sampleCount: 6,
  },
  {
    id: "arabidopsis-default",
    aliases: ["拟南芥", "arabidopsis", "tair"],
    defaults: { species: "arabidopsis", treatGroup: "treat", ctrlGroup: "ctrl" },
    sampleCount: 6,
  },
  {
    id: "zebrafish-default",
    aliases: ["斑马鱼", "zebrafish", "danio"],
    defaults: { species: "zebrafish", treatGroup: "treat", ctrlGroup: "ctrl" },
    sampleCount: 6,
  },
  {
    id: "rat-default",
    aliases: ["大鼠", "rat", "rattus"],
    defaults: { species: "rat", treatGroup: "treat", ctrlGroup: "ctrl" },
    sampleCount: 6,
  },
];

export const PLOT_KIND_TEMPLATES: {
  id: string;
  aliases: string[];
  defaults: Record<string, unknown>;
}[] = [
  { id: "volcano", aliases: ["火山", "volcano", "差异图"], defaults: { kind: "volcano" } },
  { id: "pca", aliases: ["pca", "主成分"], defaults: { kind: "pca" } },
  { id: "bar", aliases: ["柱状", "bar", "柱图"], defaults: { kind: "bar" } },
];
