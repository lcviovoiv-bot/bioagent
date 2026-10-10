/**
 * 一张 255-PLOT_KINDS 的紧凑族映射。 Renderer 与 parser 都按族分类。
 * 每个 kind 都路由到同一个 SVG render 函数，仅靠 axis label / 标题 / 上色不同。
 * Mapping 是一个纯函数字段优先的逻辑，以节省代码。
 */
import { PLOT_KINDS, type PlotKind } from "@/lib/plot/captions";

export type PlotFamily =
  | "bar"
  | "line"
  | "scatter"
  | "distribution"
  | "heatmap"
  | "lollipop"
  | "set"
  | "track"
  | "network"
  | "tree"
  | "radial"
  | "sankey"
  | "survival"
  | "gwas"
  | "composition"
  | "diagnostic"
  | "clinical"
  | "spc"
  | "spatial"
  | "matrix"
  | "scatter3d"
  | "molecule"
  | "msa"
  | "atomic3d"
  | "phylo"
  | "ridge"
  | "histogram"
  | "kde2d";

const SET_KINDS = new Set<PlotKind>([
  "venn", "upset", "euler", "network_set", "sankey_set", "heatmap_set",
  "chord_set", "chord", "cnetplot", "emap", "gochord",
  "niche_net", "haplotype_network", "alluvial", "flow_diagram",
  "parallel_sets", "radar", "pie", "doughnut",
]);

const LINE_KINDS = new Set<PlotKind>([
  "line", "slope", "growth_chart", "spaghetti", "spaghetti_repeated",
  "calibration_belt", "lift", "gain", "roc", "pr_curve", "calibration",
  "decision_curve", "auc_band", "qq_resid", "qq", "pp_plot", "ecdf",
  "lifetable_cumpop", "cindex_path", "ci_table", "noodle",
  "fishbone", "mds_pop", "tanglegram", "energy_plot", "msa_plot",
  "msa_conservation", "multi_align",
]);

const SCATTER_KINDS = new Set<PlotKind>([
  "scatter", "umap", "tsne", "nmds", "pcoa", "phate", "force",
  "diffmap", "manifold", "embedding_text", "pca_scatter",
  "paga_embedding", "velocity_stream", "vector_field", "paga_root",
  "dpt_plot", "hex_sc", "cell_density", "cluster_compact",
  "spatial_cell", "spatial_delaunay", "spatial_expression",
  "spatial_neighbors", "spatial_interaction", "spatial_enrichment",
  "scale_location", "leverage", "cook_distance", "qq_resid",
  "residuals", "partial_dependence", "marginal",
  "permutation_dist", "bootstrap_dist",
]);

const DIST_KINDS = new Set<PlotKind>([
  "histogram", "density", "ridge", "violin", "box",
  "swarm", "dot_strip", "sinaplot", "raincloud", "bean", "boxen",
  "histogram_2d", "hexbin", "contour", "kde_2d", "ecdf",
  "qq", "pp_plot",
]);

const HEATMAP_KINDS = new Set<PlotKind>([
  "heatmap", "heatmap_annotated", "clustermap", "signature_heatmap",
  "maf_summary", "oncoplot", "lollipop_gene", "gene_tile",
  "rank_genes_heatmap", "circular_heatmap", "ld_heatmap",
  "rank_genes_violin", "rank_genes_dot", "ridge_enrichment",
]);

const LOLLI_KINDS = new Set<PlotKind>([
  "lollipop", "cox_forest", "forest_meta", "cox_coef", "mountain",
  "bar_enrichment", "lollipop_enrichment", "connection",
  "fusion_plot", "loh_plot", "tmb_distribution", "loh_segment",
]);

const TRACK_KINDS = new Set<PlotKind>([
  "ideogram", "region_track", "sashimi", "conservation_track",
  "atac_track", "chip_track", "methylation_track", "footprint",
  "linear_track", "interaction_track", "arc_diagram",
  "variant_density", "histone_track", "chromHMM_track",
  "splice_junction", "alignment_track", "rnaseq_coverage",
  "tiling_array", "ms_spectrum", "hla_track",
]);

const NETWORK_KINDS = new Set<PlotKind>([
  "network", "niche_net", "haplotype_network", "alluvial",
  "flow_diagram", "parallel_sets",
]);

const TREE_KINDS = new Set<PlotKind>([
  "tree", "phylo_tree", "cladogram", "unrooted", "radial_tree",
  "fan_tree", "tanglegram", "consensus_tree", "densi_tree", "tree_mix",
]);

const RADIAL_KINDS = new Set<PlotKind>([
  "radar", "polar_bar", "pie", "doughnut", "waffle", "icicle_chart",
  "circular_bar",
]);

const SANKEY_KINDS = new Set<PlotKind>([
  "sankey", "sankey_set", "alluvial", "flow_diagram", "stream",
]);

const SURVIVAL_KINDS = new Set<PlotKind>([
  "km", "km_pooled", "nelson_aalen", "cuminc", "baseline_hazard",
  "restricted_mean", "surv_auc_decomp", "contour_km", "lifetable",
  "lifetable_cumpop", "cindex_path", "ci_table",
]);

const GWAS_KINDS = new Set<PlotKind>([
  "manhattan", "gwas_plot", "snp_density", "ld_decay", "ld_heatmap",
  "recombination", "fine_mapping", "credset", "coloc_plot", "mr_plot",
  "dxy", "tajimas_d", "selection_scan", "f2", "fst", "admixture_bar",
  "structure", "ancestry_paint",
]);

const COMPOSITION_KINDS = new Set<PlotKind>([
  "pie", "doughnut", "waffle", "mosaic", "marimekko", "polar_bar",
  "deconv_bar", "deconv_stacked", "deconv_dot", "cellfreq",
  "composition_curve", "stacked_bar", "proportion",
]);

const DIAGNOSTIC_KINDS = new Set<PlotKind>([
  "roc", "pr_curve", "calibration", "calibration_belt",
  "decision_curve", "lift", "gain", "auc_band",
  "qq_resid", "residuals", "scale_location",
  "leverage", "cook_distance", "partial_dependence", "spaghetti",
  "growth_chart", "bland_altman",
]);

const CLINICAL_KINDS = new Set<PlotKind>([
  "bland_altman", "mountain", "funnel", "galbraith",
  "forest_meta", "noodle", "oncoplot", "tmb_plot", "tmb_distribution",
  "msi_plot", "hla_plot", "neoantigen", "call_rate", "b_allele_freq",
  "chi_p", "fusion_plot", "cnv_plot", "loh_plot", "loh_segment",
  "cuminc",
]);

const SPC_KINDS = new Set<PlotKind>([
  "cusum", "ewma", "pareto", "control_chart", "capability",
  "spc_xbar", "spc_r", "fishbone",
]);

const MSA_KINDS = new Set<PlotKind>([
  "msa_plot", "msa_conservation", "multi_align", "hmm_state",
]);

const MOLECULE_KINDS = new Set<PlotKind>([
  "mol3d", "ball_stick", "cartoon", "surface_protein", "electron",
  "ribbon", "raycast_volume", "iso_surface", "mesh", "helix_track",
]);

const ATOMIC3D_KINDS = MOLECULE_KINDS;

const PHYLO_KINDS = TREE_KINDS;

export function plotFamily(kind: PlotKind): PlotFamily {
  if (SET_KINDS.has(kind)) return "set";
  if (LINE_KINDS.has(kind)) return "line";
  if (SCATTER_KINDS.has(kind)) return "scatter";
  if (DIST_KINDS.has(kind)) return "distribution";
  if (HEATMAP_KINDS.has(kind)) return "heatmap";
  if (LOLLI_KINDS.has(kind)) return "lollipop";
  if (TRACK_KINDS.has(kind)) return "track";
  if (NETWORK_KINDS.has(kind)) return "network";
  if (TREE_KINDS.has(kind)) return "tree";
  if (RADIAL_KINDS.has(kind)) return "radial";
  if (SANKEY_KINDS.has(kind)) return "sankey";
  if (SURVIVAL_KINDS.has(kind)) return "survival";
  if (GWAS_KINDS.has(kind)) return "gwas";
  if (COMPOSITION_KINDS.has(kind)) return "composition";
  if (DIAGNOSTIC_KINDS.has(kind)) return "diagnostic";
  if (CLINICAL_KINDS.has(kind)) return "clinical";
  if (SPC_KINDS.has(kind)) return "spc";
  if (MSA_KINDS.has(kind)) return "msa";
  if (MOLECULE_KINDS.has(kind)) return "molecule";
  if (kind.startsWith("ridge")) return "ridge";
  if (kind.startsWith("histogram")) return "histogram";
  if (kind === "kde_2d") return "kde2d";
  if (kind === "qq") return "distribution";
  if (kind === "bar" || kind === "ranked_table" || kind === "waterfall") return "bar";
  if (kind === "pca") return "heatmap"; // column-mean matrix → bar family in spirit
  if (kind === "dot") return "scatter"; // we render via dotplot renderer
  // final fallthrough
  return "bar";
}

export function isSupportedKind(kind: string): boolean {
  return typeof kind === "string" && (PLOT_KINDS as readonly string[]).includes(kind);
}
