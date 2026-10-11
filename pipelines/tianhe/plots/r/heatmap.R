#!/usr/bin/env Rscript
# Clustered heatmap with ComplexHeatmap. Input is a gene x sample matrix
# (first column = gene id). Optional --meta (sample, group) adds a group bar.
#
# Usage: heatmap.R --input counts.tsv --out DIR [--meta metadata.tsv]
#                  [--top-n 50] [--norm log2|cpm|voom] [--title TEXT]
# Normalization: log2(x+1), CPM, or edgeR voom transform.

args <- commandArgs(trailingOnly = TRUE)
script_dir <- dirname(sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1]))
source(file.path(script_dir, "theme.R"))
suppressPackageStartupMessages({
  library(ComplexHeatmap)
  library(circlize)
  library(grid)
})

input <- zs_arg(args, "input")
meta_path <- zs_arg(args, "meta")
outdir <- zs_arg(args, "out", ".")
top_n <- as.integer(zs_num(zs_arg(args, "top-n"), 50))
norm_method <- tolower(zs_arg(args, "norm", "log2"))
title <- zs_arg(args, "title", "Top variable genes")
if (is.null(input) || !file.exists(input)) zs_fail("missing --input")
if (!norm_method %in% c("log2", "cpm", "voom")) zs_fail(paste("invalid --norm", norm_method, "(log2|cpm|voom)"))

raw <- read.delim(input, sep = "\t", check.names = FALSE, stringsAsFactors = FALSE)
if (ncol(raw) < 3 || nrow(raw) < 3) zs_fail("matrix needs >= 2 samples and >= 3 genes")
ids <- make.unique(as.character(raw[[1]]))
m <- as.matrix(raw[, -1, drop = FALSE])
storage.mode(m) <- "numeric"
rownames(m) <- ids
m <- m[stats::complete.cases(m), , drop = FALSE]

# Normalize: log2(x+1), CPM, or voom transform
if (norm_method == "cpm") {
  # log2(CPM + 1): library-size scaled, then log-transformed
  lib_sizes <- colSums(m)
  if (any(lib_sizes <= 0)) zs_fail("--norm cpm: a sample has zero total counts")
  lm <- t(t(m) / lib_sizes * 1e6)
  lm <- log2(lm + 1)
} else if (norm_method == "voom") {
  # edgeR/limma live in the r_bio env on Tianhe (no internet to install them into zs_viz).
  # Same R version, so appending its library is safe. ZS_EXTRA_RLIB overrides the path.
  extra_lib <- Sys.getenv("ZS_EXTRA_RLIB", file.path(Sys.getenv("HOME"), "biomni-e1/mamba-root/envs/r_bio/lib/R/library"))
  if (!requireNamespace("edgeR", quietly = TRUE) && dir.exists(extra_lib)) .libPaths(c(.libPaths(), extra_lib))
  if (!requireNamespace("edgeR", quietly = TRUE)) zs_fail("--norm voom needs edgeR/limma; not found in zs_viz or ZS_EXTRA_RLIB")
  suppressPackageStartupMessages(library(edgeR))
  dge <- DGEList(counts = m)
  dge <- calcNormFactors(dge)
  design <- model.matrix(~1, data.frame(row.names = colnames(m)))
  v_obj <- voom(dge, design, plot = FALSE)
  lm <- v_obj$E
} else {
  # Default: log2(x+1)
  lm <- log2(m + 1)
}
v <- apply(lm, 1, stats::var)
keep <- order(v, decreasing = TRUE)[seq_len(min(top_n, nrow(lm)))]
lm <- lm[keep, , drop = FALSE]
z <- t(scale(t(lm)))
z[!is.finite(z)] <- 0
lim <- 2
z <- pmax(pmin(z, lim), -lim)

group <- NULL
if (!is.null(meta_path) && file.exists(meta_path)) {
  meta <- read.delim(meta_path, sep = "\t", check.names = FALSE, stringsAsFactors = FALSE)
  sc <- zs_col(meta, c("sample", "id", "sample_id"))
  gc <- zs_col(meta, c("group", "condition"))
  if (!is.na(sc) && !is.na(gc)) {
    g <- meta[[gc]][match(colnames(z), meta[[sc]])]
    if (!anyNA(g)) group <- g
  }
}

col_fun <- colorRamp2(c(-lim, 0, lim), c("#0072B2", "#FFFFFF", "#D55E00"))
gp_text <- gpar(fontsize = ZS_BASE_PT - 1, fontfamily = ZS_FAMILY)
top_ann <- NULL
if (!is.null(group)) {
  lv <- unique(group)
  cols <- setNames(ZS_PALETTE[2:9][seq_along(lv)], lv)
  top_ann <- HeatmapAnnotation(
    Group = group, col = list(Group = cols),
    annotation_name_gp = gp_text, simple_anno_size = unit(2.5, "mm"),
    annotation_legend_param = list(title_gp = gp_text, labels_gp = gp_text)
  )
}

ht <- Heatmap(
  z, name = "z-score", col = col_fun,
  top_annotation = top_ann,
  cluster_rows = TRUE, cluster_columns = TRUE,
  row_names_gp = gp_text, column_names_gp = gp_text,
  show_row_names = nrow(z) <= 60,
  column_title = title, column_title_gp = gpar(fontsize = ZS_BASE_PT + 1, fontfamily = ZS_FAMILY),
  heatmap_legend_param = list(title_gp = gp_text, labels_gp = gp_text, legend_height = unit(20, "mm")),
  use_raster = FALSE
)

w_mm <- max(89, min(180, 40 + 6 * ncol(z)))
h_mm <- max(70, min(247, 30 + 3 * nrow(z)))
dir.create(outdir, recursive = TRUE, showWarnings = FALSE)

draw_ht <- function() draw(ht, merge_legend = TRUE)
grDevices::cairo_pdf(file.path(outdir, "heatmap.pdf"), width = w_mm / 25.4, height = h_mm / 25.4)
draw_ht(); invisible(dev.off())
svglite::svglite(file.path(outdir, "heatmap.svg"), width = w_mm / 25.4, height = h_mm / 25.4)
draw_ht(); invisible(dev.off())
ragg::agg_png(file.path(outdir, "heatmap.png"), width = w_mm / 25.4, height = h_mm / 25.4, units = "in", res = 450, background = "white")
draw_ht(); invisible(dev.off())

write(toJSON(list(
  figure = "heatmap", kind = "heatmap", engine = "r",
  r_version = R.version.string,
  complexheatmap = as.character(utils::packageVersion("ComplexHeatmap")),
  font_family = ZS_FAMILY, base_pt = ZS_BASE_PT,
  width_mm = w_mm, height_mm = h_mm, png_dpi = 450,
  input = basename(input), n_genes = nrow(z), n_samples = ncol(z),
  normalization = norm_method,
  selection = sprintf("top %d genes by variance of %s, row z-score clipped to +/-%d", nrow(z), norm_method, lim),
  clustering = "ComplexHeatmap default (euclidean, complete linkage)",
  grouped = !is.null(group),
  files = c("heatmap.pdf", "heatmap.svg", "heatmap.png")
), auto_unbox = TRUE, pretty = TRUE), file.path(outdir, "heatmap.provenance.json"))

res <- data.frame(gene = rownames(z), z, check.names = FALSE)
write.table(res, file.path(outdir, "heatmap.result.tsv"), sep = "\t", quote = FALSE, row.names = FALSE)
cat("[zs-plot] wrote heatmap (heatmap)\n")
