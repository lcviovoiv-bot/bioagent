#!/usr/bin/env Rscript
# Future-only diagnostic wrapper. Do not run without a separately authorized
# paired ARM/x86 plan. It sources the unchanged frozen baseline in an isolated
# environment, then adds stage sidecars in the fresh --outdir.
args <- commandArgs(trailingOnly = TRUE)
get_arg <- function(name, default = NULL) {
  idx <- match(name, args)
  if (is.na(idx) || idx == length(args)) return(default)
  args[[idx + 1L]]
}
baseline <- Sys.getenv("BIOMNI_BASELINE_SCRIPT", unset = "")
outdir <- get_arg("--outdir", default = "")
if (!nzchar(baseline) || !file.exists(baseline)) stop("missing verified BIOMNI_BASELINE_SCRIPT")
if (!nzchar(outdir) || !dir.exists(outdir)) stop("--outdir must be a fresh existing directory")
if (length(list.files(outdir, all.files = TRUE, no.. = TRUE))) stop("--outdir must be empty; refusing to overwrite")

# The unchanged script reads the same --counts/--metadata/--outdir arguments
# from commandArgs(trailingOnly=TRUE) and leaves dds/res/res_lfc in this env.
e <- new.env(parent = globalenv())
sys.source(baseline, envir = e, keep.source = FALSE)
stopifnot(exists("dds", envir = e, inherits = FALSE),
          exists("res", envir = e, inherits = FALSE),
          exists("res_lfc", envir = e, inherits = FALSE))

# Higher print precision affects only sidecar serialization; baseline outputs
# have already been written with the frozen script's unmodified defaults.
options(digits = 17)
write_sidecar <- function(x, name) {
  write.table(x, file = file.path(outdir, name), sep = "\t", quote = FALSE,
              row.names = FALSE, col.names = TRUE, na = "NA")
}

sf <- BiocGenerics::sizeFactors(e$dds)
write_sidecar(data.frame(sample = names(sf), sizeFactor = unname(sf),
                         stringsAsFactors = FALSE), "diagnostic-size-factors.tsv")

mc <- as.data.frame(S4Vectors::mcols(e$dds))
disp_cols <- intersect(c("dispGeneEst", "dispFit", "dispMAP", "dispersion",
                          "dispIter", "dispOutlier"), names(mc))
dispersion <- data.frame(gene_id = rownames(e$dds),
                         finalDispersion = DESeq2::dispersions(e$dds),
                         check.names = FALSE)
if (length(disp_cols)) dispersion <- cbind(dispersion, mc[, disp_cols, drop = FALSE])
write_sidecar(dispersion, "diagnostic-dispersions.tsv")
coef_mat <- stats::coef(e$dds)
coef_se_mat <- stats::coef(e$dds, SE = TRUE)
stopifnot(is.matrix(coef_mat), is.matrix(coef_se_mat),
          identical(dim(coef_mat), dim(coef_se_mat)),
          identical(rownames(coef_mat), rownames(e$dds)),
          identical(rownames(coef_se_mat), rownames(e$dds)),
          identical(colnames(coef_mat), colnames(coef_se_mat)))
coef_cols <- colnames(coef_mat)
coefficients <- data.frame(gene_id = rownames(coef_mat), coef_mat,
                           check.names = FALSE)
colnames(coefficients) <- c("gene_id", paste0("coef.", coef_cols))
coef_standard_errors <- data.frame(gene_id = rownames(coef_se_mat), coef_se_mat,
                                   check.names = FALSE)
colnames(coef_standard_errors) <- c("gene_id", paste0("se.", coef_cols))
write_sidecar(coefficients, "diagnostic-wald-coefficients.tsv")
write_sidecar(coef_standard_errors, "diagnostic-wald-coefficient-se.tsv")
raw <- data.frame(gene_id = rownames(e$res), baseMean = e$res$baseMean,
                  log2FoldChange = e$res$log2FoldChange, lfcSE = e$res$lfcSE,
                  stat = e$res$stat, pvalue = e$res$pvalue, padj = e$res$padj,
                  check.names = FALSE)
write_sidecar(raw, "diagnostic-wald-results.tsv")
writeLines(capture.output(str(S4Vectors::metadata(e$res))),
           file.path(outdir, "diagnostic-wald-result-metadata.txt"))
shrunken <- data.frame(gene_id = rownames(e$res_lfc),
                       log2FoldChange = e$res_lfc$log2FoldChange,
                       lfcSE = e$res_lfc$lfcSE, check.names = FALSE)
write_sidecar(shrunken, "diagnostic-apeglm-results.tsv")
writeLines(capture.output(str(DESeq2::priorInfo(e$res_lfc))),
           file.path(outdir, "diagnostic-apeglm-prior-info.txt"))
writeLines(capture.output(sessionInfo()), file.path(outdir, "diagnostic-session-info.txt"))
writeLines(c(paste0("baseline_script=", normalizePath(baseline)),
             paste0("rows=", nrow(raw)),
             paste0("resultsNames=", paste(DESeq2::resultsNames(e$dds), collapse = ",")),
             paste0("dispersion_columns=", paste(disp_cols, collapse = ",")),
             paste0("coefficient_columns=", paste(coef_cols, collapse = ","))),
           file.path(outdir, "diagnostic-stage-index.txt"))
cat("stage diagnostic sidecars written; frozen baseline execution completed\n")



