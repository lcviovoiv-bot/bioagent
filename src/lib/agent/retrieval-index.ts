/**
 * Lexical retrieval metadata for catalog pipelines.
 * Regex routing remains in `matchPipelineIntent`; this index augments scoring.
 */
import { FIGURE_UI_CAPTIONS, PLOT_KINDS, SCIENTIFIC_TITLES, type PlotKind } from "@/lib/plot/captions";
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

/**
 * Hand-curated aliases for the classic chart kinds. Every other kind gets
 * auto-derived aliases from the plot captions (Chinese UI caption + English
 * scientific title + the kind id), so the retrieval surface covers all 255
 * chart kinds in `PLOT_KINDS` without drifting from the caption tables.
 */
/**
 * Hand-curated aliases. The ten classic kinds keep their original alias sets,
 * plus the kinds whose auto-derived aliases would be too thin (short ids, or
 * English words that also occur inside unrelated terms).
 */
const PLOT_KIND_ALIASES: Partial<Record<PlotKind, string[]>> = {
  volcano: ["火山", "volcano", "差异图", "DEG"],
  ma_plot: ["MA", "ma图", "ma-plot"],
  heatmap: ["热图", "热力图", "clustergram"],
  pca: ["pca", "主成分", "pca图"],
  scatter: ["散点", "散点图", "scatter 图"],
  bar: ["柱状", "柱图", "bar 图"],
  box: ["箱线", "箱图", "boxplot"],
  violin: ["小提琴", "小提琴图"],
  dot: ["点图", "dotplot", "富集点图"],
  km: ["生存", "kaplan", "km", "survival", "生存曲线"],
  umap: ["umap", "umap 图"],
  tsne: ["tsne", "t-sne", "t-sne 图"],
  venn: ["venn", "venn 图"],
  euler: ["euler", "euler 图"],
  pie: ["饼图", "pie chart"],
  qq: ["q-q", "qq plot"],
  f2: ["f2", "fst 汇总"],
  fst: ["fst"],
  dxy: ["dxy"],
  line: ["line chart", "折线"],
  area: ["area chart", "面积图"],
  force: ["force directed", "force-directed", "力导向"],
  tree: ["tree plot", "dendrogram", "树图"],
  stream: ["streamgraph", "流图"],
  slope: ["slope chart", "slopegraph", "斜率图"],
  bump: ["bump chart", "凹凸图"],
  ridge: ["ridgeline", "山脊图"],
  bean: ["beanplot", "豆图"],
  network: ["network graph", "网络图"],
  histogram: ["直方图", "histogram 图"],
  manhattan: ["manhattan", "曼哈顿图"],
};

/**
 * Single-token ids that also occur inside unrelated words ("line" in
 * "pipeline", "area" in "areas", "force" in "enforce"). Retrieval matches by
 * substring, so these are left to their hand-curated aliases above.
 */
const GENERIC_PLOT_TOKENS = new Set(["line", "area", "force", "tree", "stream", "slope", "bump", "ridge", "bean"]);

/** Same normalization the query goes through, so `kind` ids match after `_`→space. */
function normalizePlotAlias(alias: string): string {
  return alias.trim().toLowerCase().replace(/[_/]+/g, " ");
}

/**
 * Auto-derived aliases for every registered kind: the Chinese UI caption, the
 * English scientific title, and the kind id when it is distinctive enough to
 * match without dragging in unrelated queries.
 */
function plotKindAliases(kind: PlotKind): string[] {
  const hand = PLOT_KIND_ALIASES[kind] ?? [];
  const id = normalizePlotAlias(kind);
  // The UI caption carries the product brand (`智生 · ...`); retrieval aliases
  // use the bare chart name so natural-language queries still match.
  const auto = [
    FIGURE_UI_CAPTIONS[kind].replace(/^智生\s*·\s*/u, ""),
    SCIENTIFIC_TITLES[kind],
  ];
  const multiWord = id.includes(" ");
  if (multiWord || (id.length >= 5 && !GENERIC_PLOT_TOKENS.has(id))) auto.push(kind);
  return [...hand, ...auto.map(normalizePlotAlias).filter((alias) => alias && !hand.includes(alias))];
}

export const PLOT_KIND_TEMPLATES: {
  id: string;
  aliases: string[];
  defaults: Record<string, unknown>;
}[] = PLOT_KINDS.map((kind) => ({
  id: kind,
  aliases: plotKindAliases(kind),
  defaults: { kind },
}));
