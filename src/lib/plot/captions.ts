import { browserSvg } from "@/lib/plot/browser-svg";
import { applyPublicationChrome } from "@/lib/plot/publication-style";

/**
 * Chart types that write figure files. A new kind must get a scientific title
 * and a plot-test sample. The list unifies every GitHub-sourced plot we
 * currently redraw: DESeq2 / PyDESeq2 / dash-bio / scanpy / seaborn /
 * ggVolcanoR / monkeybread / survminer / plotgardener / scikit-plot /
 * PhyloViz / UpSetR / ComplexHeatmap / maftools / trackViewer templates all
 * collapse onto one of these enum values. Order is documentation; downstream
 * code uses the `Set`/`inclusion` semantics, never position.
 */
export const PLOT_KINDS = [
  // ---- Gene-level / differential (1-12) ----
  "volcano", "ma_plot", "lollipop", "waterfall", "ranked_table", "chord",
  "upset_regulation", "fcircos", "ideogram", "region_track", "sashimi", "conservation_track",
  // ---- Distributional / QC (13-32) ----
  "histogram", "density", "kde_2d", "qq", "pp_plot", "ecdf", "ridge", "violin",
  "box", "swarm", "dot_strip", "sinaplot", "raincloud", "bean", "boxen",
  "histogram_2d", "hexbin", "contour", "marginal", "parallel_coords",
  // ---- Composition / matrix (33-47) ----
  "heatmap", "heatmap_annotated", "clustermap", "bar", "stacked_bar",
  "proportion", "pie", "doughnut", "waffle", "sankey", "mosaic",
  "marimekko", "radar", "polar_bar", "area",
  // ---- Embeddings / reductions (48-62) ----
  "pca", "pca_scatter", "pca_biplot", "pca_loading", "pca_scree",
  "scatter", "umap", "tsne", "nmds", "pcoa", "phate", "force",
  "diffmap", "manifold", "embedding_text",
  // ---- Pathway / enrichment (63-72) ----
  "dot", "bar_enrichment", "ridge_enrichment", "gsea_running", "cnetplot",
  "emap", "gochord", "lollipop_enrichment", "connection", "treemap_enrichment",
  // ---- Survival / clinical (73-82) ----
  "km", "km_pooled", "nelson_aalen", "cuminc", "cox_forest", "cox_coef",
  "baseline_hazard", "surv_brier", "contour_km", "lifetable",
  // ---- Set overlap (83-89) ----
  "venn", "upset", "euler", "network_set", "sankey_set", "heatmap_set", "chord_set",
  // ---- Time / multi-series / networks (90-100) ----
  "line", "stacked_area", "stream", "slope", "dumbbell", "bump",
  "calendar", "timeline", "network", "tree",
  // ---- Genomics / variants / cnv (101-120) ----
  "oncoplot", "maf_summary", "lollipop_gene", "gene_tile", "fusion_plot",
  "cnv_plot", "loh_plot", "tmb_plot", "msi_plot", "hla_plot",
  "neoantigen", "credset", "coloc_plot", "mr_plot", "fine_mapping",
  "ld_decay", "ld_heatmap", "recombination", "dxy", "tajimas_d",
  // ---- Genomic tracks / coverage (121-135) ----
  "manhattan", "gwas_plot", "snp_density", "rnaseq_coverage", "atac_track", "chip_track",
  "methylation_track", "footprint", "linear_track", "interaction_track",
  "arc_diagram", "variant_density", "histone_track", "chromHMM_track",
  "splice_junction", "alignment_track",
  // ---- Population / evolutionary / phylogenetics (136-155) ----
  "f2", "fst", "admixture_bar", "structure", "ancestry_paint",
  "haplotype_network", "selection_scan", "phylo_tree", "cladogram",
  "unrooted", "radial_tree", "fan_tree", "tanglegram", "consensus_tree",
  "densi_tree", "pasts", "anc_state", "mds_pop", "tree_mix",
  // ---- Single-cell extensions (156-168) ----
  "pseudotime", "paga_graph", "paga_embedding", "velocity_stream",
  "vector_field", "hex_sc", "cell_density", "cluster_compact", "paga_root",
  "dpt_plot", "rank_genes_heatmap", "rank_genes_violin", "rank_genes_dot",
  // ---- Spatial / tissue (169-178) ----
  "spatial_cell", "spatial_delaunay", "spatial_expression",
  "spatial_neighbors", "spatial_interaction", "spatial_enrichment",
  "niche_net", "spot_coverage", "scale_bar", "mask_overlay",
  // ---- Deconvolution / signatures (179-186) ----
  "deconv_bar", "deconv_stacked", "deconv_dot", "cellfreq",
  "signature_heatmap", "signature_box", "signature_volcano", "composition_curve",
  // ---- Model diagnostics / ML evaluation (187-202) ----
  "roc", "pr_curve", "calibration", "calibration_belt", "decision_curve",
  "lift", "gain", "spaghetti", "growth_chart", "partial_dependence",
  "residuals", "qq_resid", "scale_location", "leverage", "cook_distance",
  "permutation_dist", "bootstrap_dist",
  "auc_band",
  // ---- Quality / SPC / control (203-210) ----
  "cusum", "ewma", "pareto", "control_chart", "capability",
  "spc_xbar", "spc_r", "fishbone",
  // ---- Specialty text / glyph (211-220) ----
  "wordcloud", "tagcloud", "sparkline_grid", "micro_bar", "glyphmap",
  "alluvial", "parallel_categories", "parallel_sets", "flow_diagram",
  "icicle_chart",
  // ---- Clinical / effect-size (221-228) ----
  "bland_altman", "mountain", "funnel", "galbraith", "forest_meta",
  "spaghetti_repeated", "loh_segment", "tmb_distribution",
  // ---- 3D / molecular (229-238) ----
  "mol3d", "ball_stick", "cartoon", "surface_protein", "electron",
  "ribbon", "helix_track", "raycast_volume", "iso_surface", "mesh",
  // ---- Survival extensions (239-243) ----
  "restricted_mean", "surv_auc_decomp", "cindex_path", "ci_table",
  "lifetable_cumpop",
  // ---- Genomic coverage / conservation extensions (244-249) ----
  "ms_spectrum", "hla_track", "tiling_array", "call_rate",
  "b_allele_freq", "chi_p",
  // ---- Other specialised (250-258) ----
  "msa_plot", "msa_conservation", "hmm_state", "energy_plot",
  "circular_bar", "circular_heatmap", "multi_align", "noodle", "sparkbar"
] as const;
export type PlotKind = (typeof PLOT_KINDS)[number];

/**
 * Journal-facing titles written into figure files.
 * Generic scientific labels. Pixel-only; UI strings live in FIGURE_UI_CAPTIONS.
 */
export const SCIENTIFIC_TITLES: Record<PlotKind, string> = {
  volcano: "Volcano plot", ma_plot: "MA plot", lollipop: "Lollipop plot",
  waterfall: "Waterfall plot", ranked_table: "Ranked table",
  chord: "Chord diagram", upset_regulation: "Regulation UpSet",
  fcircos: "F-circos", ideogram: "Ideogram", region_track: "Genomic region track",
  sashimi: "Sashimi plot", conservation_track: "Conservation track",
  histogram: "Histogram", density: "Density", kde_2d: "2D density",
  qq: "Q-Q plot", pp_plot: "P-P plot", ecdf: "ECDF",
  ridge: "Ridge plot", violin: "Violin plot", box: "Box plot",
  swarm: "Swarm plot", dot_strip: "Dot strip", sinaplot: "Sina plot",
  raincloud: "Raincloud plot", bean: "Bean plot", boxen: "Boxen plot",
  histogram_2d: "2D histogram", hexbin: "Hexbin", contour: "Contour plot",
  marginal: "Marginal plot", parallel_coords: "Parallel coordinates",
  heatmap: "Heatmap", heatmap_annotated: "Annotated heatmap", clustermap: "Cluster map",
  bar: "Bar chart", stacked_bar: "Stacked bar", proportion: "Stacked proportions",
  pie: "Pie chart", doughnut: "Doughnut chart", waffle: "Waffle chart",
  sankey: "Sankey flow", mosaic: "Mosaic plot", marimekko: "Marimekko chart",
  radar: "Radar chart", polar_bar: "Polar bar", area: "Area chart",
  pca: "Principal component analysis", pca_scatter: "PCA scatter", pca_biplot: "PCA biplot",
  pca_loading: "PCA loadings", pca_scree: "PCA scree plot",
  scatter: "Embedding scatter", umap: "UMAP", tsne: "t-SNE",
  nmds: "nMDS", pcoa: "PCoA", phate: "PHATE", force: "Force-directed",
  diffmap: "Diffusion map", manifold: "Manifold", embedding_text: "Annotated embeddings",
  dot: "Dot plot", bar_enrichment: "Enrichment bar", ridge_enrichment: "Pathway ridge",
  gsea_running: "GSEA running score", cnetplot: "Gene-concept network",
  emap: "Enrichment map", gochord: "GO chord", lollipop_enrichment: "Pathway lollipop",
  connection: "Connection plot", treemap_enrichment: "Enrichment treemap",
  km: "Kaplan-Meier", km_pooled: "Pooled Kaplan-Meier", nelson_aalen: "Nelson-Aalen",
  cuminc: "Cumulative incidence", cox_forest: "Cox forest plot",
  cox_coef: "Cox coefficients", baseline_hazard: "Baseline hazard",
  surv_brier: "Brier score", contour_km: "Contour Kaplan-Meier",
  lifetable: "Lifetable",
  venn: "Venn diagram", upset: "UpSet plot", euler: "Euler diagram",
  network_set: "Set network", sankey_set: "Set Sankey",
  heatmap_set: "Set heatmap", chord_set: "Set chord",
  line: "Line plot", stacked_area: "Stacked area", stream: "Streamgraph",
  slope: "Slope chart", dumbbell: "Dumbbell plot", bump: "Bump chart",
  calendar: "Calendar heatmap", timeline: "Timeline",
  network: "Network graph", tree: "Tree",
  // genomics / variants
  oncoplot: "Oncoplot", maf_summary: "MAF summary", lollipop_gene: "Gene lollipop",
  gene_tile: "Gene tile", fusion_plot: "Fusion plot",
  cnv_plot: "CNV plot", loh_plot: "LOH plot", tmb_plot: "TMB plot",
  msi_plot: "MSI plot", hla_plot: "HLA plot", neoantigen: "Neoantigen plot",
  credset: "Credible set", coloc_plot: "Co-localization",
  mr_plot: "Mendelian randomization", fine_mapping: "Fine-mapping",
  ld_decay: "LD decay", ld_heatmap: "LD heatmap", recombination: "Recombination rate",
  dxy: "Dxy", tajimas_d: "Tajima's D",
  // tracks / coverage
  manhattan: "Manhattan plot", gwas_plot: "GWAS plot", snp_density: "SNP density",
  rnaseq_coverage: "RNA-seq coverage", atac_track: "ATAC track", chip_track: "ChIP track",
  methylation_track: "Methylation track", footprint: "Footprint",
  linear_track: "Linear track", interaction_track: "Interaction track",
  arc_diagram: "Arc diagram", variant_density: "Variant density",
  histone_track: "Histone track", chromHMM_track: "ChromHMM track",
  splice_junction: "Splice junction", alignment_track: "Alignment track",
  // pop / phylo
  f2: "F2 / Fst summary", fst: "Fst", admixture_bar: "Admixture bar",
  structure: "Structure plot", ancestry_paint: "Ancestry paint",
  haplotype_network: "Haplotype network", selection_scan: "Selection scan",
  phylo_tree: "Phylogenetic tree", cladogram: "Cladogram", unrooted: "Unrooted tree",
  radial_tree: "Radial tree", fan_tree: "Fan tree", tanglegram: "Tanglegram",
  consensus_tree: "Consensus tree", densi_tree: "Density tree",
  pasts: "Ancestral state", anc_state: "Ancestral state pie",
  mds_pop: "Population MDS", tree_mix: "Tree-mix plot",
  // single-cell extensions
  pseudotime: "Pseudotime", paga_graph: "PAGA graph",
  paga_embedding: "PAGA embedding", velocity_stream: "Velocity stream",
  vector_field: "Vector field", hex_sc: "Hexbin single-cell",
  cell_density: "Cell density", cluster_compact: "Cluster compact",
  paga_root: "PAGA with root trajectory", dpt_plot: "Diffusion pseudotime",
  rank_genes_heatmap: "Rank-genes heatmap", rank_genes_violin: "Rank-genes violin",
  rank_genes_dot: "Rank-genes dot",
  // spatial
  spatial_cell: "Spatial cells", spatial_delaunay: "Spatial Delaunay",
  spatial_expression: "Spatial expression", spatial_neighbors: "Spatial neighbours",
  spatial_interaction: "Spatial interaction", spatial_enrichment: "Spatial enrichment",
  niche_net: "Niche network", spot_coverage: "Spot coverage",
  scale_bar: "Scale bar", mask_overlay: "Tissue mask overlay",
  // deconvolution
  deconv_bar: "Deconvolution bar", deconv_stacked: "Deconvolution stacked",
  deconv_dot: "Deconvolution dot", cellfreq: "Cell frequency",
  signature_heatmap: "Signature heatmap", signature_box: "Signature box",
  signature_volcano: "Signature volcano", composition_curve: "Composition curve",
  // diagnostics
  roc: "ROC curve", pr_curve: "Precision-recall", calibration: "Calibration plot",
  calibration_belt: "Calibration belt", decision_curve: "Decision curve",
  lift: "Lift chart", gain: "Gain chart",
  spaghetti: "Per-patient trajectory", growth_chart: "Growth chart",
  partial_dependence: "Partial dependence", residuals: "Residuals",
  qq_resid: "Q-Q residuals", scale_location: "Scale-location",
  leverage: "Leverage", cook_distance: "Cook's distance",
  permutation_dist: "Permutation distribution", bootstrap_dist: "Bootstrap distribution",
  auc_band: "AUC band",
  // SPC
  cusum: "CUSUM", ewma: "EWMA", pareto: "Pareto", control_chart: "Control chart",
  capability: "Process capability", spc_xbar: "X-bar SPC",
  spc_r: "Range SPC", fishbone: "Fishbone",
  // specialty text / glyph
  wordcloud: "Word cloud", tagcloud: "Tag cloud",
  sparkline_grid: "Sparkline grid", micro_bar: "Micro-bar",
  glyphmap: "Glyphmap", alluvial: "Alluvial",
  parallel_categories: "Parallel categories", parallel_sets: "Parallel sets",
  flow_diagram: "Flow diagram", icicle_chart: "Icicle chart",
  // clinical / effect
  bland_altman: "Bland-Altman", mountain: "Effect-size mountain",
  funnel: "Funnel plot", galbraith: "Galbraith plot",
  forest_meta: "Meta-analysis forest", spaghetti_repeated: "Repeated-measures spaghetti",
  loh_segment: "LOH segment", tmb_distribution: "TMB distribution",
  // 3D / molecular
  mol3d: "3D molecule", ball_stick: "Ball-and-stick",
  cartoon: "Cartoon", surface_protein: "Protein surface",
  electron: "Electron density", ribbon: "Ribbon", helix_track: "Helix track",
  raycast_volume: "Raycast volume", iso_surface: "Iso-surface", mesh: "Mesh",
  // survival extensions
  restricted_mean: "Restricted mean survival", surv_auc_decomp: "Survival AUC decomposition",
  cindex_path: "C-index path", ci_table: "CI table", lifetable_cumpop: "Life table (cumulative)",
  // genomics coverage
  ms_spectrum: "Mass-spec spectrum", hla_track: "HLA track",
  tiling_array: "Tiling array", call_rate: "Call rate",
  b_allele_freq: "B-allele frequency", chi_p: "Chi-square p",
  // specialised
  msa_plot: "MSA plot", msa_conservation: "MSA conservation",
  hmm_state: "HMM state", energy_plot: "Energy plot",
  circular_bar: "Circular bar", circular_heatmap: "Circular heatmap",
  multi_align: "Multiple alignment", noodle: "Noodle plot", sparkbar: "Sparkbar"
};

/**
 * HTML captions for figures (card label, figcaption).
 * Generic descriptors; the canonical scientific title stays in the SVG.
 */
export const FIGURE_UI_CAPTIONS: Record<PlotKind, string> = {
  volcano: "智生 · 火山图", ma_plot: "智生 · MA 图", lollipop: "智生 · 棒棒糖图",
  waterfall: "智生 · 瀑布图", ranked_table: "智生 · 排名表",
  chord: "智生 · 弦图", upset_regulation: "智生 · 调控 UpSet",
  fcircos: "智生 · 环形图", ideogram: "智生 · 染色体核型", region_track: "智生 · 基因组轨道",
  sashimi: "智生 · 剪接图", conservation_track: "智生 · 保守性轨道",
  histogram: "智生 · 直方图", density: "智生 · 密度图", kde_2d: "智生 · 二维密度",
  qq: "智生 · Q-Q 图", pp_plot: "智生 · P-P 图", ecdf: "智生 · 经验 CDF",
  ridge: "智生 · 山脊图", violin: "智生 · 小提琴图", box: "智生 · 箱线图",
  swarm: "智生 · 蜂群图", dot_strip: "智生 · 点带图", sinaplot: "智生 · Sina 图",
  raincloud: "智生 · 雨云图", bean: "智生 · 豆图", boxen: "智生 · 字母箱图",
  histogram_2d: "智生 · 二维直方图", hexbin: "智生 · 六边形分箱", contour: "智生 · 等高线",
  marginal: "智生 · 边缘图", parallel_coords: "智生 · 平行坐标",
  heatmap: "智生 · 热图", heatmap_annotated: "智生 · 标注热图", clustermap: "智生 · 聚类热图",
  bar: "智生 · 柱状图", stacked_bar: "智生 · 堆叠柱状图", proportion: "智生 · 堆叠比例",
  pie: "智生 · 饼图", doughnut: "智生 · 环形饼图", waffle: "智生 · 华夫图",
  sankey: "智生 · 桑基图", mosaic: "智生 · 马赛克图", marimekko: "智生 · 马里梅科图",
  radar: "智生 · 雷达图", polar_bar: "智生 · 极坐标柱图", area: "智生 · 面积图",
  pca: "智生 · 主成分分析", pca_scatter: "智生 · PCA 散点", pca_biplot: "智生 · PCA 双图",
  pca_loading: "智生 · PCA 载荷", pca_scree: "智生 · PCA 碎石图",
  scatter: "智生 · 散点图", umap: "智生 · UMAP", tsne: "智生 · t-SNE", nmds: "智生 · nMDS",
  pcoa: "智生 · PCoA", phate: "智生 · PHATE", force: "智生 · 力导向",
  diffmap: "智生 · 扩散映射", manifold: "智生 · 流形", embedding_text: "智生 · 标注嵌入",
  dot: "智生 · 点图", bar_enrichment: "智生 · 富集柱图", ridge_enrichment: "智生 · 通路山脊",
  gsea_running: "智生 · GSEA 富集得分", cnetplot: "智生 · 基因-概念网络",
  emap: "智生 · 富集图谱", gochord: "智生 · GO 弦图", lollipop_enrichment: "智生 · 通路棒棒糖",
  connection: "智生 · 连接图", treemap_enrichment: "智生 · 富集树图",
  km: "智生 · 生存曲线", km_pooled: "智生 · 合并 KM", nelson_aalen: "智生 · Nelson-Aalen",
  cuminc: "智生 · 累积发生率", cox_forest: "智生 · Cox 森林图",
  cox_coef: "智生 · Cox 系数", baseline_hazard: "智生 · 基线风险",
  surv_brier: "智生 · Brier 得分", contour_km: "智生 · 等高线 KM", lifetable: "智生 · 寿命表",
  venn: "智生 · 韦恩图", upset: "智生 · UpSet 图", euler: "智生 · 欧拉图",
  network_set: "智生 · 集合网络", sankey_set: "智生 · 集合桑基",
  heatmap_set: "智生 · 集合热图", chord_set: "智生 · 集合弦图",
  line: "智生 · 折线图", stacked_area: "智生 · 堆叠面积", stream: "智生 · 流图",
  slope: "智生 · 斜率图", dumbbell: "智生 · 杠铃图", bump: "智生 · 凹凸图",
  calendar: "智生 · 日历热图", timeline: "智生 · 时间线",
  network: "智生 · 网络图", tree: "智生 · 树",
  // genomics / variants
  oncoplot: "智生 · Oncoplot", maf_summary: "智生 · MAF 汇总", lollipop_gene: "智生 · 基因棒棒糖",
  gene_tile: "智生 · 基因瓦片", fusion_plot: "智生 · 融合图",
  cnv_plot: "智生 · CNV 图", loh_plot: "智生 · LOH 图", tmb_plot: "智生 · TMB 图",
  msi_plot: "智生 · MSI 图", hla_plot: "智生 · HLA 图", neoantigen: "智生 · 新生抗原",
  credset: "智生 · 可信集", coloc_plot: "智生 · 共定位",
  mr_plot: "智生 · 孟德尔随机化", fine_mapping: "智生 · 精细定位",
  ld_decay: "智生 · LD 衰减", ld_heatmap: "智生 · LD 热图", recombination: "智生 · 重组率",
  dxy: "智生 · Dxy", tajimas_d: "智生 · Tajima's D",
  // tracks / coverage
  manhattan: "智生 · 曼哈顿图", gwas_plot: "智生 · GWAS 图", snp_density: "智生 · SNP 密度",
  rnaseq_coverage: "智生 · RNA-seq 覆盖度", atac_track: "智生 · ATAC 轨道", chip_track: "智生 · ChIP 轨道",
  methylation_track: "智生 · 甲基化轨道", footprint: "智生 · 足迹",
  linear_track: "智生 · 线性轨道", interaction_track: "智生 · 互作轨道",
  arc_diagram: "智生 · 弧图", variant_density: "智生 · 变体密度",
  histone_track: "智生 · 组蛋白轨道", chromHMM_track: "智生 · ChromHMM 轨道",
  splice_junction: "智生 · 剪接连接", alignment_track: "智生 · 比对轨道",
  // pop / phylo
  f2: "智生 · F2/Fst 汇总", fst: "智生 · Fst", admixture_bar: "智生 · 祖源柱图",
  structure: "智生 · Structure 图", ancestry_paint: "智生 · 祖源绘制",
  haplotype_network: "智生 · 单倍型网络", selection_scan: "智生 · 选择扫描",
  phylo_tree: "智生 · 系统发育树", cladogram: "智生 · 分支图", unrooted: "智生 · 无根树",
  radial_tree: "智生 · 径向树", fan_tree: "智生 · 扇形树", tanglegram: "智生 · 缠结图",
  consensus_tree: "智生 · 一致树", densi_tree: "智生 · 密度树",
  pasts: "智生 · 祖先状态", anc_state: "智生 · 祖先状态饼", mds_pop: "智生 · 群体 MDS", tree_mix: "智生 · Tree-mix 图",
  // scRNA-seq
  pseudotime: "智生 · 拟时间", paga_graph: "智生 · PAGA 图", paga_embedding: "智生 · PAGA 嵌入",
  velocity_stream: "智生 · 速度流", vector_field: "智生 · 向量场", hex_sc: "智生 · 六边形单细胞",
  cell_density: "智生 · 细胞密度", cluster_compact: "智生 · 集群压缩",
  paga_root: "智生 · PAGA 根轨迹", dpt_plot: "智生 · 扩散拟时间",
  rank_genes_heatmap: "智生 · 排名基因热图", rank_genes_violin: "智生 · 排名基因小提琴",
  rank_genes_dot: "智生 · 排名基因点图",
  // spatial
  spatial_cell: "智生 · 空间细胞", spatial_delaunay: "智生 · 空间 Delaunay",
  spatial_expression: "智生 · 空间表达", spatial_neighbors: "智生 · 空间邻居",
  spatial_interaction: "智生 · 空间互作", spatial_enrichment: "智生 · 空间富集",
  niche_net: "智生 · 生态位网络", spot_coverage: "智生 · 位点覆盖度",
  scale_bar: "智生 · 比例尺", mask_overlay: "智生 · 组织蒙版",
  // deconvolution
  deconv_bar: "智生 · 去卷积柱图", deconv_stacked: "智生 · 去卷积堆叠",
  deconv_dot: "智生 · 去卷积点图", cellfreq: "智生 · 细胞频率",
  signature_heatmap: "智生 · 签名热图", signature_box: "智生 · 签名箱图",
  signature_volcano: "智生 · 签名火山", composition_curve: "智生 · 组成曲线",
  // diagnostics
  roc: "智生 · ROC 曲线", pr_curve: "智生 · 精确-召回", calibration: "智生 · 校准曲线",
  calibration_belt: "智生 · 校准带", decision_curve: "智生 · 决策曲线",
  lift: "智生 · 提升图", gain: "智生 · 增益图",
  spaghetti: "智生 · 患者轨迹", growth_chart: "智生 · 生长曲线",
  partial_dependence: "智生 · 部分依赖", residuals: "智生 · 残差",
  qq_resid: "智生 · 残差 Q-Q", scale_location: "智生 · 尺度-位置",
  leverage: "智生 · 杠杆值", cook_distance: "智生 · Cook 距离",
  permutation_dist: "智生 · 置换分布", bootstrap_dist: "智生 · Bootstrap 分布",
  auc_band: "智生 · AUC 带",
  // SPC
  cusum: "智生 · CUSUM", ewma: "智生 · EWMA", pareto: "智生 · 帕累托",
  control_chart: "智生 · 控制图", capability: "智生 · 过程能力",
  spc_xbar: "智生 · X-bar SPC", spc_r: "智生 · 极差 SPC", fishbone: "智生 · 鱼骨图",
  // text / glyph
  wordcloud: "智生 · 词云", tagcloud: "智生 · 标签云",
  sparkline_grid: "智生 · 迷你折线网格", micro_bar: "智生 · 迷你柱图", glyphmap: "智生 · 字符图",
  alluvial: "智生 · 冲积", parallel_categories: "智生 · 平行类别", parallel_sets: "智生 · 平行集合",
  flow_diagram: "智生 · 流程图", icicle_chart: "智生 · 冰柱图",
  // clinical
  bland_altman: "智生 · Bland-Altman", mountain: "智生 · 效应量山", funnel: "智生 · 漏斗",
  galbraith: "智生 · Galbraith", forest_meta: "智生 · 荟萃森林",
  spaghetti_repeated: "智生 · 重复测量轨迹", loh_segment: "智生 · LOH 段", tmb_distribution: "智生 · TMB 分布",
  // 3D
  mol3d: "智生 · 三维分子", ball_stick: "智生 · 球棍", cartoon: "智生 · 卡通",
  surface_protein: "智生 · 蛋白表面", electron: "智生 · 电子密度",
  ribbon: "智生 · 条带", helix_track: "智生 · 螺旋轨道",
  raycast_volume: "智生 · 光线投射体", iso_surface: "智生 · 等值面", mesh: "智生 · 网格",
  // survival
  restricted_mean: "智生 · 受限平均生存", surv_auc_decomp: "智生 · 生存 AUC 分解",
  cindex_path: "智生 · C-index 路径", ci_table: "智生 · CI 表", lifetable_cumpop: "智生 · 寿命表累积",
  // coverage
  ms_spectrum: "智生 · 质谱", hla_track: "智生 · HLA 轨道", tiling_array: "智生 · 瓦片阵列",
  call_rate: "智生 · 检出率", b_allele_freq: "智生 · B 等位基因频率", chi_p: "智生 · 卡方 p",
  // specialised
  msa_plot: "智生 · MSA 图", msa_conservation: "智生 · MSA 保守性",
  hmm_state: "智生 · HMM 状态", energy_plot: "智生 · 能量图",
  circular_bar: "智生 · 环形柱图", circular_heatmap: "智生 · 环形热图",
  multi_align: "智生 · 多重比对", noodle: "智生 · 面条图", sparkbar: "智生 · 迷你柱图",
};

/** File-name stem → PlotKind. New entries must match the kind by name; case-insensitive. */
const FILE_STEM_KIND: Array<{ stem: RegExp; kind: PlotKind }> = [
  // gene-level
  { stem: /\bvolcano\b/i, kind: "volcano" },
  { stem: /\bma[._-]?plot\b/i, kind: "ma_plot" },
  { stem: /\blollipop\b/i, kind: "lollipop" },
  { stem: /\bwaterfall\b/i, kind: "waterfall" },
  { stem: /\branked[._-]?table\b/i, kind: "ranked_table" },
  { stem: /\bchord\b(?!_set)/i, kind: "chord" },
  { stem: /\bchord[._-]?set\b/i, kind: "chord_set" },
  { stem: /\bupset[._-]?reg(ulation)?\b/i, kind: "upset_regulation" },
  { stem: /\bfcircos\b/i, kind: "fcircos" },
  { stem: /\bideo(gram)?\b/i, kind: "ideogram" },
  { stem: /\bregion[._-]?track\b/i, kind: "region_track" },
  { stem: /\bsashimi\b/i, kind: "sashimi" },
  { stem: /\bcons(ervation)?[._-]?track\b/i, kind: "conservation_track" },
  // distributional
  { stem: /\bhist(ogram)?\b(?!_2)/i, kind: "histogram" },
  { stem: /\bhistogram[._-]?2d\b/i, kind: "histogram_2d" },
  { stem: /\bdensity\b|\bkde_1d\b/i, kind: "density" },
  { stem: /\bkde[._-]?2d\b/i, kind: "kde_2d" },
  { stem: /\bqq\b(?!_)/i, kind: "qq" },
  { stem: /\bpp[._-]?(plot)?\b/i, kind: "pp_plot" },
  { stem: /\becdf\b/i, kind: "ecdf" },
  { stem: /\bridge\b|\bjoy(plot)?\b/i, kind: "ridge" },
  { stem: /\bviolin\b/i, kind: "violin" },
  { stem: /\bb[o0]xen\b/i, kind: "boxen" },
  { stem: /\bb[o0]x\b/i, kind: "box" },
  { stem: /\bswarm\b/i, kind: "swarm" },
  { stem: /\bdot[._-]?strip\b/i, kind: "dot_strip" },
  { stem: /\bsina(plot)?\b/i, kind: "sinaplot" },
  { stem: /\braincloud\b/i, kind: "raincloud" },
  { stem: /\bbean\b/i, kind: "bean" },
  { stem: /\bhexbin\b/i, kind: "hexbin" },
  { stem: /\bcontour\b/i, kind: "contour" },
  { stem: /\bmarginal\b/i, kind: "marginal" },
  { stem: /\bparallel[._-]?coords?\b/i, kind: "parallel_coords" },
  // composition / matrix
  { stem: /\bclustermap\b|\bclustergram\b/i, kind: "clustermap" },
  { stem: /\bheatmap[._-]?ann(otated)?\b/i, kind: "heatmap_annotated" },
  { stem: /\bheatmap\b/i, kind: "heatmap" },
  { stem: /\bstacked[._-]?bar\b/i, kind: "stacked_bar" },
  { stem: /\bproportion\b/i, kind: "proportion" },
  { stem: /\bmarimekko\b/i, kind: "marimekko" },
  { stem: /\bmosaic\b/i, kind: "mosaic" },
  { stem: /\bwaffle\b/i, kind: "waffle" },
  { stem: /\bdoughnut\b/i, kind: "doughnut" },
  { stem: /\bpie\b/i, kind: "pie" },
  { stem: /\bsankey\b(?!_set)/i, kind: "sankey" },
  { stem: /\bsankey[._-]?set\b/i, kind: "sankey_set" },
  { stem: /\bradar\b/i, kind: "radar" },
  { stem: /\bpolar[._-]?bar\b/i, kind: "polar_bar" },
  { stem: /\barea\b/i, kind: "area" },
  // embeddings
  { stem: /\bpca[._-]?scatter\b/i, kind: "pca_scatter" },
  { stem: /\bpca[._-]?biplot\b/i, kind: "pca_biplot" },
  { stem: /\bpca[._-]?loadings?\b/i, kind: "pca_loading" },
  { stem: /\bpca[._-]?scree\b/i, kind: "pca_scree" },
  { stem: /\bpca\b/i, kind: "pca" },
  { stem: /\bumap\b/i, kind: "umap" },
  { stem: /\btsne\b|\bt[._-]?sne\b/i, kind: "tsne" },
  { stem: /\bnmds\b/i, kind: "nmds" },
  { stem: /\bpcoa\b/i, kind: "pcoa" },
  { stem: /\bphate\b/i, kind: "phate" },
  { stem: /\bforce[._-]?(directed)?\b/i, kind: "force" },
  { stem: /\bdiff(map|usion)\b/i, kind: "diffmap" },
  { stem: /\bmanifold\b/i, kind: "manifold" },
  { stem: /\bemb(ed(ding)?)?[._-]?text\b/i, kind: "embedding_text" },
  { stem: /\bscatter\b|\bembedding\b/i, kind: "scatter" },
  // pathway / enrichment
  { stem: /\benrichment|emap\b/i, kind: "emap" },
  { stem: /\bdotplot|dot[._-]?plot\b/i, kind: "dot" },
  { stem: /\bcnetplot\b/i, kind: "cnetplot" },
  { stem: /\bgsea[._-]?running\b/i, kind: "gsea_running" },
  { stem: /\bridge[._-]?enrichment\b/i, kind: "ridge_enrichment" },
  { stem: /\bbar[._-]?enrichment\b/i, kind: "bar_enrichment" },
  { stem: /\bgochord\b/i, kind: "gochord" },
  { stem: /\blollipop[._-]?enrichment\b/i, kind: "lollipop_enrichment" },
  { stem: /\bconnection\b/i, kind: "connection" },
  { stem: /\btreemap[._-]?enrichment\b/i, kind: "treemap_enrichment" },
  // survival
  { stem: /\bkaplan\b|\bkm\b|\bsurvival(?!_)|surv(_|\b)/i, kind: "km" },
  { stem: /\bkm[._-]?pooled\b/i, kind: "km_pooled" },
  { stem: /\bnelson[._-]?aalen\b/i, kind: "nelson_aalen" },
  { stem: /\bcum(ulative)?[._-]?inc\b/i, kind: "cuminc" },
  { stem: /\bcox[._-]?forest\b/i, kind: "cox_forest" },
  { stem: /\bcox[._-]?coef\b|\bcox[._-]?coefs\b/i, kind: "cox_coef" },
  { stem: /\bbaseline[._-]?hazard\b/i, kind: "baseline_hazard" },
  { stem: /\bbrier\b/i, kind: "surv_brier" },
  { stem: /\bcontour[._-]?km\b/i, kind: "contour_km" },
  { stem: /\blifetable\b/i, kind: "lifetable" },
  // set overlap
  { stem: /\bvenn\b/i, kind: "venn" },
  { stem: /\bupset\b(?!_reg)/i, kind: "upset" },
  { stem: /\beuler\b/i, kind: "euler" },
  { stem: /\bnetwork[._-]?set\b/i, kind: "network_set" },
  { stem: /\bheatmap[._-]?set\b/i, kind: "heatmap_set" },
  // time / network / tree
  { stem: /\bline(plot)?\b/i, kind: "line" },
  { stem: /\bstacked[._-]?area\b/i, kind: "stacked_area" },
  { stem: /\bstream(graph)?\b/i, kind: "stream" },
  { stem: /\bslope\b/i, kind: "slope" },
  { stem: /\bdumbbell\b/i, kind: "dumbbell" },
  { stem: /\bbump\b/i, kind: "bump" },
  { stem: /\bcalendar\b/i, kind: "calendar" },
  { stem: /\btimeline\b/i, kind: "timeline" },
  { stem: /\bnetwork\b(?!_set)/i, kind: "network" },
  { stem: /\btree\b/i, kind: "tree" },
  // genomics / variants
  { stem: /\boncoplot\b/i, kind: "oncoplot" },
  { stem: /\bmaf\b|maf[._-]?summary/i, kind: "maf_summary" },
  { stem: /\blollipop[._-]?gene\b/i, kind: "lollipop_gene" },
  { stem: /\bgene[._-]?tile\b/i, kind: "gene_tile" },
  { stem: /\bfusion\b/i, kind: "fusion_plot" },
  { stem: /\bcnv\b/i, kind: "cnv_plot" },
  { stem: /\bloh\b/i, kind: "loh_plot" },
  { stem: /\btmb\b/i, kind: "tmb_plot" },
  { stem: /\bmsi\b/i, kind: "msi_plot" },
  { stem: /\bhla\b/i, kind: "hla_plot" },
  { stem: /\bneoantigen\b/i, kind: "neoantigen" },
  { stem: /\bcred[._-]?set\b/i, kind: "credset" },
  { stem: /\bcoloc\b/i, kind: "coloc_plot" },
  { stem: /\bmr\b|mendelian/i, kind: "mr_plot" },
  { stem: /\bfine[._-]?map\b/i, kind: "fine_mapping" },
  { stem: /\bld[._-]?decay\b/i, kind: "ld_decay" },
  { stem: /\bld[._-]?heat\b/i, kind: "ld_heatmap" },
  { stem: /\brecomb\b/i, kind: "recombination" },
  { stem: /\bdxy\b/i, kind: "dxy" },
  { stem: /\btajima/i, kind: "tajimas_d" },
  // tracks / coverage
  { stem: /\bmanhattan\b/i, kind: "manhattan" },
  { stem: /\bgwas\b/i, kind: "gwas_plot" },
  { stem: /\bsnp[._-]?density\b/i, kind: "snp_density" },
  { stem: /\brnaseq[._-]?coverage\b|\bcoverage\b/i, kind: "rnaseq_coverage" },
  { stem: /\batac\b/i, kind: "atac_track" },
  { stem: /\bchip\b/i, kind: "chip_track" },
  { stem: /\bmethylation\b/i, kind: "methylation_track" },
  { stem: /\bfootprint\b/i, kind: "footprint" },
  { stem: /\blinear[._-]?track\b/i, kind: "linear_track" },
  { stem: /\binteraction[._-]?track\b/i, kind: "interaction_track" },
  { stem: /\barc[._-]?(diagram)?\b/i, kind: "arc_diagram" },
  { stem: /\bvariant[._-]?density\b/i, kind: "variant_density" },
  { stem: /\bhistone\b/i, kind: "histone_track" },
  { stem: /\bchromhmm\b/i, kind: "chromHMM_track" },
  { stem: /\bsplice[._-]?junc\b/i, kind: "splice_junction" },
  { stem: /\balignment[._-]?track\b/i, kind: "alignment_track" },
  // pop / phylo
  { stem: /\bf2\b/i, kind: "f2" },
  { stem: /\bfst\b/i, kind: "fst" },
  { stem: /\badmix(ture)?\b/i, kind: "admixture_bar" },
  { stem: /\bstructure\b/i, kind: "structure" },
  { stem: /\bancestry\b/i, kind: "ancestry_paint" },
  { stem: /\bhaplotype[._-]?net/i, kind: "haplotype_network" },
  { stem: /\bselection[._-]?scan\b/i, kind: "selection_scan" },
  { stem: /\bphylo\b/i, kind: "phylo_tree" },
  { stem: /\bcladogram\b/i, kind: "cladogram" },
  { stem: /\bunrooted\b/i, kind: "unrooted" },
  { stem: /\bradial[._-]?tree\b/i, kind: "radial_tree" },
  { stem: /\bfan[._-]?tree\b/i, kind: "fan_tree" },
  { stem: /\btanglegram\b/i, kind: "tanglegram" },
  { stem: /\bconsensus\b/i, kind: "consensus_tree" },
  { stem: /\bdensi[._-]?tree\b/i, kind: "densi_tree" },
  { stem: /\bpasts\b/i, kind: "pasts" },
  { stem: /\banc[._-]?state\b/i, kind: "anc_state" },
  { stem: /\bmds[._-]?pop\b|\bpop[._-]?mds\b/i, kind: "mds_pop" },
  { stem: /\btree[._-]?mix\b/i, kind: "tree_mix" },
  // scRNA
  { stem: /\bpseudotime\b/i, kind: "pseudotime" },
  { stem: /\bpaga\b(?!_)/i, kind: "paga_graph" },
  { stem: /\bpaga[._-]?embed/i, kind: "paga_embedding" },
  { stem: /\bvelocity\b/i, kind: "velocity_stream" },
  { stem: /\bvector[._-]?field\b/i, kind: "vector_field" },
  { stem: /\bhex[._-]?sc\b/i, kind: "hex_sc" },
  { stem: /\bcell[._-]?density\b/i, kind: "cell_density" },
  { stem: /\bcluster[._-]?compact\b/i, kind: "cluster_compact" },
  { stem: /\bpaga[._-]?root\b/i, kind: "paga_root" },
  { stem: /\bdpt\b/i, kind: "dpt_plot" },
  { stem: /\brank[._-]?genes[._-]?heat/i, kind: "rank_genes_heatmap" },
  { stem: /\brank[._-]?genes[._-]?viol/i, kind: "rank_genes_violin" },
  { stem: /\brank[._-]?genes[._-]?dot\b/i, kind: "rank_genes_dot" },
  // spatial
  { stem: /\bspatial[._-]?cell\b/i, kind: "spatial_cell" },
  { stem: /\bspatial[._-]?delaunay\b/i, kind: "spatial_delaunay" },
  { stem: /\bspatial[._-]?expression\b/i, kind: "spatial_expression" },
  { stem: /\bspatial[._-]?neighbors\b/i, kind: "spatial_neighbors" },
  { stem: /\bspatial[._-]?interaction\b/i, kind: "spatial_interaction" },
  { stem: /\bspatial[._-]?enrichment\b/i, kind: "spatial_enrichment" },
  { stem: /\bniche[._-]?net\b/i, kind: "niche_net" },
  { stem: /\bspot[._-]?coverage\b/i, kind: "spot_coverage" },
  { stem: /\bscale[._-]?bar\b/i, kind: "scale_bar" },
  { stem: /\bmask[._-]?overlay\b/i, kind: "mask_overlay" },
  // deconvolution
  { stem: /\bdeconv[._-]?bar\b/i, kind: "deconv_bar" },
  { stem: /\bdeconv[._-]?stacked\b/i, kind: "deconv_stacked" },
  { stem: /\bdeconv[._-]?dot\b/i, kind: "deconv_dot" },
  { stem: /\bcellfreq\b/i, kind: "cellfreq" },
  { stem: /\bsignature[._-]?heat/i, kind: "signature_heatmap" },
  { stem: /\bsignature[._-]?box\b/i, kind: "signature_box" },
  { stem: /\bsignature[._-]?volcano\b/i, kind: "signature_volcano" },
  { stem: /\bcomposition[._-]?curve\b/i, kind: "composition_curve" },
  // diagnostics
  { stem: /\broc\b/i, kind: "roc" },
  { stem: /\bpr[._-]?(curve)?\b(?!edict)/i, kind: "pr_curve" },
  { stem: /\bcalibration[._-]?belt\b/i, kind: "calibration_belt" },
  { stem: /\bcalibration\b/i, kind: "calibration" },
  { stem: /\bdecision[._-]?curve\b/i, kind: "decision_curve" },
  { stem: /\blift\b/i, kind: "lift" },
  { stem: /\bgain\b/i, kind: "gain" },
  { stem: /\bspaghetti\b/i, kind: "spaghetti" },
  { stem: /\bgrowth[._-]?chart\b/i, kind: "growth_chart" },
  { stem: /\bpartial[._-]?dep\b/i, kind: "partial_dependence" },
  { stem: /\bresiduals?\b/i, kind: "residuals" },
  { stem: /\bpermutation[._-]?dist\b/i, kind: "permutation_dist" },
  { stem: /\bbootstrap[._-]?dist\b/i, kind: "bootstrap_dist" },
  { stem: /\bqq[._-]?resid\b/i, kind: "qq_resid" },
  { stem: /\bscale[._-]?location\b/i, kind: "scale_location" },
  { stem: /\bleverage\b/i, kind: "leverage" },
  { stem: /\bcook'?s?[._-]?distance|cook_d\b/i, kind: "cook_distance" },
  { stem: /\bauc[._-]?band\b/i, kind: "auc_band" },
  // SPC
  { stem: /\bcusum\b/i, kind: "cusum" },
  { stem: /\bewma\b/i, kind: "ewma" },
  { stem: /\bpareto\b/i, kind: "pareto" },
  { stem: /\bcontrol[._-]?chart\b/i, kind: "control_chart" },
  { stem: /\bcapability\b/i, kind: "capability" },
  { stem: /\bx[._-]?bar\b/i, kind: "spc_xbar" },
  { stem: /\bspc[._-]?r\b/i, kind: "spc_r" },
  { stem: /\bfishbone\b/i, kind: "fishbone" },
  // text / glyph
  { stem: /\bwordcloud\b/i, kind: "wordcloud" },
  { stem: /\btagcloud\b/i, kind: "tagcloud" },
  { stem: /\bsparkline[._-]?grid\b/i, kind: "sparkline_grid" },
  { stem: /\bmicro[._-]?bar\b/i, kind: "micro_bar" },
  { stem: /\bglyphmap\b/i, kind: "glyphmap" },
  { stem: /\balluvial\b/i, kind: "alluvial" },
  { stem: /\bparallel[._-]?categories\b/i, kind: "parallel_categories" },
  { stem: /\bparallel[._-]?sets\b/i, kind: "parallel_sets" },
  { stem: /\bflow[._-]?diagram\b/i, kind: "flow_diagram" },
  { stem: /\bicicle\b/i, kind: "icicle_chart" },
  // clinical
  { stem: /\bbland[._-]?altman\b/i, kind: "bland_altman" },
  { stem: /\bmountain\b/i, kind: "mountain" },
  { stem: /\bfunnel\b/i, kind: "funnel" },
  { stem: /\bgalbraith\b/i, kind: "galbraith" },
  { stem: /\bmeta[._-]?forest|forest[._-]?meta\b/i, kind: "forest_meta" },
  { stem: /\bspaghetti[._-]?rep/i, kind: "spaghetti_repeated" },
  { stem: /\bloh[._-]?seg\b/i, kind: "loh_segment" },
  { stem: /\btmb[._-]?dist/i, kind: "tmb_distribution" },
  // 3D / molecular
  { stem: /\bmol[._-]?3d\b|\bmolecule3d\b/i, kind: "mol3d" },
  { stem: /\bball[._-]?stick\b/i, kind: "ball_stick" },
  { stem: /\bcartoon\b/i, kind: "cartoon" },
  { stem: /\bsurface[._-]?protein\b/i, kind: "surface_protein" },
  { stem: /\belectron\b/i, kind: "electron" },
  { stem: /\bribbon\b/i, kind: "ribbon" },
  { stem: /\bhelix[._-]?track\b/i, kind: "helix_track" },
  { stem: /\braycast\b/i, kind: "raycast_volume" },
  { stem: /\biso[._-]?surface\b/i, kind: "iso_surface" },
  { stem: /\bmesh\b/i, kind: "mesh" },
  // survival extensions
  { stem: /\brestricted[._-]?mean\b/i, kind: "restricted_mean" },
  { stem: /\bsurv[._-]?auc[._-]?decomp\b/i, kind: "surv_auc_decomp" },
  { stem: /\bc[._-]?index[._-]?path\b/i, kind: "cindex_path" },
  { stem: /\bci[._-]?table\b/i, kind: "ci_table" },
  { stem: /\blifetable[._-]?cumpop\b/i, kind: "lifetable_cumpop" },
  // genomics coverage
  { stem: /\bms[._-]?spec\b|mass[._-]?spec\b/i, kind: "ms_spectrum" },
  { stem: /\btiling\b/i, kind: "tiling_array" },
  { stem: /\bcall[._-]?rate\b/i, kind: "call_rate" },
  { stem: /\bb[._-]?allele[._-]?freq\b/i, kind: "b_allele_freq" },
  { stem: /\bchi[._-]?p\b/i, kind: "chi_p" },
  // specialised
  { stem: /\bmsa[._-]?plot\b/i, kind: "msa_plot" },
  { stem: /\bmsa[._-]?conservation\b/i, kind: "msa_conservation" },
  { stem: /\bhmm[._-]?state\b/i, kind: "hmm_state" },
  { stem: /\benergy[._-]?plot\b/i, kind: "energy_plot" },
  { stem: /\bcircular[._-]?bar\b/i, kind: "circular_bar" },
  { stem: /\bcircular[._-]?heatmap\b/i, kind: "circular_heatmap" },
  { stem: /\bmulti[._-]?align\b/i, kind: "multi_align" },
  { stem: /\bnoodle\b/i, kind: "noodle" },
  { stem: /\bsparkbar\b/i, kind: "sparkbar" },
  { stem: /\bbar\b/i, kind: "bar" },
];

/** Product marks that must not be rasterized or saved inside a figure. */
const PRODUCT_MARK = /智生|biogenius|云算/i;

/** Scientific title for a figure file. Branded or empty input falls back. */
export function figureTitle(kind: PlotKind, requested?: string): string {
  const raw = requested?.trim() ?? "";
  if (!raw || PRODUCT_MARK.test(raw)) return SCIENTIFIC_TITLES[kind];
  return raw;
}

function figureBase(fileName: string): string {
  return fileName.split(/[/\\]/).pop()?.toLowerCase() ?? "";
}

function isBarChart(base: string): boolean {
  return /(^|[^a-z])bar([^a-z]|$)/.test(base);
}

function kindFromStem(fileName: string): PlotKind | null {
  const stem = figureBase(fileName).replace(/\.(png|svg|jpe?g|webp|gif)$/i, "");
  for (const entry of FILE_STEM_KIND) if (entry.stem.test(stem)) return entry.kind;
  if (isBarChart(stem)) return "bar";
  return null;
}

/** HTML caption for a delivered figure. Null when the file is not one of these charts. */
export function figureUiCaption(fileName: string): string | null {
  const stem = figureBase(fileName).replace(/\.(png|svg|jpe?g|webp|gif)$/i, "");
  const kind = kindFromStem(stem);
  if (kind) return FIGURE_UI_CAPTIONS[kind];
  return null;
}

/** Accessible name for the bitmap. This is the scientific title, not the product caption. */
export function figureScientificAlt(fileName: string): string {
  const stem = figureBase(fileName).replace(/\.(png|svg|jpe?g|webp|gif)$/i, "");
  const kind = kindFromStem(stem);
  if (kind) return SCIENTIFIC_TITLES[kind];
  return stem || fileName;
}

/**
 * Drop product-name text nodes from an SVG before it is saved or copied into
 * `figures/`. Axis labels and scientific titles stay. The prologue is rewritten
 * so the file paints in an `<img>` thumbnail.
 */
export function publicationSvg(svg: string): string {
  const stripped = svg.replace(/<text\b[^>]*>[^<]*(?:智生|BioGenius|biogenius|云算)[^<]*<\/text>/gi, "");
  return browserSvg(applyPublicationChrome(stripped));
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_TEXT_CHUNKS = new Set(["tEXt", "iTXt", "zTXt"]);

/**
 * Figure bytes safe to save. SVG text nodes and PNG title/text chunks lose
 * product marks. Other files are unchanged.
 */
export function publicationFigureBytes(name: string, body: Buffer): Buffer {
  const lower = name.toLowerCase();
  if (lower.endsWith(".svg")) return Buffer.from(publicationSvg(body.toString("utf8")), "utf8");
  if (lower.endsWith(".png")) return stripPngProductText(body);
  return body;
}

function stripPngProductText(body: Buffer): Buffer {
  if (body.length < PNG_SIG.length || !body.subarray(0, PNG_SIG.length).equals(PNG_SIG)) return body;
  const kept: Buffer[] = [PNG_SIG];
  let offset = PNG_SIG.length;
  let changed = false;
  while (offset + 12 <= body.length) {
    const length = body.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > body.length) return body;
    const type = body.subarray(offset + 4, offset + 8).toString("latin1");
    const payload = body.subarray(offset + 8, offset + 8 + length);
    const drop = PNG_TEXT_CHUNKS.has(type) && PRODUCT_MARK.test(payload.toString("utf8"));
    if (drop) changed = true;
    else kept.push(body.subarray(offset, end));
    offset = end;
    if (type === "IEND") break;
  }
  return changed ? Buffer.concat(kept) : body;
}
