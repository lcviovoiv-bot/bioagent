#!/usr/bin/env Rscript
#
# Airway independent scientific baseline (versioned freeze v2).
# ---------------------------------------------------------------------------
# Dataset : Himes et al. 2014 (PLoS One) RNA-seq; Bioconductor `airway`
#           (airway 1.30.0, Bioconductor 3.22, LGPL).
# Pipeline: DESeq2 (design `~ cell + dex`, reference level `untrt`)
#           -> apeglm LFC shrinkage -> rlog transform.
# Criterion: padj < 0.05  AND  |shrunken log2FC| > 1.
# Tolerance (for later cross-check only): log2FC 1e-6, padj 1e-12.
#
# Frozen input layout (matches src/lib/agent/airway-freeze.ts):
#   counts.tsv    header: "<gene_id>,SRR1039508,SRR1039509,SRR1039512,..."
#                 (first column = Ensembl gene id, 8 sample columns, 63677 rows)
#   metadata.tsv  header: "sample,group,celltype[,geo_id]"
#                 group   in {control, treated}
#                 celltype in {N61311, N052611, N080611, N061011}
#
# Honesty guarantees:
#   * NEVER manufactures counts; missing/empty input -> exit 2.
#   * NEVER forces a significant gene count or PCA separation.
#   * Fold-change criterion always uses the apeglm-shrunken LFC.
#   * Reports up/down/significant counts from the actual data, never a preset.
#
# Exit codes: 0 = baseline produced; 2 = blocked (missing input / bad structure).
# ---------------------------------------------------------------------------

suppressPackageStartupMessages({
  library(DESeq2)
  library(apeglm)
})

# --- argument parsing -------------------------------------------------------
args <- commandArgs(trailingOnly = TRUE)
get_arg <- function(name, default = NULL) {
  idx <- match(name, args)
  if (is.na(idx) || idx == length(args)) return(default)
  return(args[[idx + 1]])
}
counts_path <- get_arg("--counts")
metadata_path <- get_arg("--metadata")
outdir <- get_arg("--outdir", default = ".")

stop_if_missing <- function(path, what) {
  if (is.null(path) || !nzchar(path)) stop(sprintf("missing %s (--%s)", what, what), call. = FALSE)
  if (!file.exists(path)) stop(sprintf("%s not found: %s", what, path), call. = FALSE)
}

stop_if_missing(counts_path, "counts")
stop_if_missing(metadata_path, "metadata")

if (!dir.exists(outdir)) dir.create(outdir, recursive = TRUE, showWarnings = FALSE)

write_tsv <- function(df, path) {
  write.table(df, file = path, sep = "\t", quote = FALSE,
              row.names = FALSE, col.names = TRUE)
}

# --- read frozen inputs -----------------------------------------------------
counts <- read.delim(counts_path, check.names = FALSE, stringsAsFactors = FALSE,
                   row.names = 1)
meta <- read.delim(metadata_path, check.names = FALSE, stringsAsFactors = FALSE)

# Structural sanity (reported; never silently repaired, never fabricated).
required_meta_cols <- c("sample", "group", "celltype")
if (!all(required_meta_cols %in% colnames(meta))) {
  stop(sprintf("metadata missing required columns: %s",
               paste(setdiff(required_meta_cols, colnames(meta)), collapse = ", ")),
       call. = FALSE)
}
if (!identical(sort(meta$sample), sort(colnames(counts)))) {
  stop("counts sample columns and metadata sample ids do not align", call. = FALSE)
}

# Locked sample identities (airway-freeze.ts AIRWAY_SAMPLES).
locked_runs <- c("SRR1039508", "SRR1039509", "SRR1039512", "SRR1039513",
                 "SRR1039516", "SRR1039517", "SRR1039520", "SRR1039521")
if (!setequal(meta$sample, locked_runs)) {
  stop("metadata samples do not match the 8 locked airway runs", call. = FALSE)
}

# Reorder counts columns to metadata sample order, then build colData.
counts <- counts[, meta$sample, drop = FALSE]
group <- tolower(as.character(meta$group))
if (!all(group %in% c("control", "treated"))) {
  stop("metadata group must be control/treated", call. = FALSE)
}
dex <- factor(ifelse(group == "treated", "trt", "untrt"),
              levels = c("untrt", "trt"))
cell <- factor(as.character(meta$celltype))

col_data <- data.frame(cell = cell, dex = dex, row.names = meta$sample)

# Counts must be a numeric matrix of non-negative integers.
cts <- as.matrix(counts)
if (any(!is.finite(cts)) || any(cts < 0) || any(cts != floor(cts))) {
  stop("counts matrix contains negative / decimal / non-finite values", call. = FALSE)
}
storage.mode(cts) <- "integer"

# --- DESeq2 pipeline --------------------------------------------------------
dds <- DESeqDataSetFromMatrix(countData = cts,
                              colData = col_data,
                              design = ~ cell + dex)
# Reference level is already "untrt" via factor levels above; assert it.
stopifnot(identical(levels(colData(dds)$dex), c("untrt", "trt")))

dds <- DESeq(dds)

# Wald results + apeglm shrinkage of the trt_vs_untrt coefficient.
res <- results(dds, contrast = c("dex", "trt", "untrt"), alpha = 0.05)
res_lfc <- lfcShrink(dds, coef = "dex_trt_vs_untrt", type = "apeglm")

# Combined table: shrunken LFC/lfcSE from apeglm; baseMean/stat/pvalue/padj
# from the Wald results. Fold-change criterion uses the shrunken LFC.
out <- data.frame(
  gene_id = rownames(res),
  baseMean = res$baseMean,
  log2FoldChange = res_lfc$log2FoldChange,
  lfcSE = res_lfc$lfcSE,
  stat = res$stat,
  pvalue = res$pvalue,
  padj = res$padj,
  stringsAsFactors = FALSE,
  check.names = FALSE
)

is_sig <- !is.na(out$padj) & !is.na(out$log2FoldChange) &
  (out$padj < 0.05) & (abs(out$log2FoldChange) > 1)
sig <- out[is_sig, , drop = FALSE]
n_up <- sum(sig$log2FoldChange > 0)
n_down <- sum(sig$log2FoldChange < 0)

# rlog transform for QC (n=8 -> rlog per skill convention). Not an acceptance
# gate: we do NOT assert PCA group separation.
rld <- rlog(dds, blind = FALSE)

write_tsv(out, file.path(outdir, "airway_baseline_results.tsv"))
write_tsv(sig, file.path(outdir, "airway_baseline_significant.tsv"))

n_sig <- nrow(sig)
n_padj_na <- sum(is.na(out$padj))
summary_lines <- c(
  "tool=airway-baseline",
  "status=ok",
  "design=~ cell + dex",
  "reference_level=untrt",
  "contrast=trt_vs_untrt",
  "shrinkage=apeglm",
  "transform=rlog",
  sprintf("n_genes=%d", nrow(out)),
  sprintf("n_samples=%d", ncol(cts)),
  sprintf("n_significant=%d", n_sig),
  sprintf("n_up=%d", n_up),
  sprintf("n_down=%d", n_down),
  sprintf("n_padj_na=%d", n_padj_na),
  "criterion=padj < 0.05 AND abs(shrunken log2FC) > 1"
)
writeLines(summary_lines, file.path(outdir, "airway_baseline_summary.tsv"))

cat("baseline ok:", nrow(out), "genes,", ncol(cts), "samples,",
    n_sig, "significant (", n_up, "up /", n_down, "down)\n")

# Record the exact runtime alongside this independent result.
capture.output(sessionInfo(), file = file.path(outdir, 'baseline-session-info.txt'))
