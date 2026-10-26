# Fixed canonical extraction only; no DE fitting, model calls or downloads.
args <- commandArgs(trailingOnly = TRUE)
stopifnot(length(args) == 2L, file.exists(args[[1]]), dir.exists(args[[2]]))
Sys.setenv(OMP_NUM_THREADS = "1", OPENBLAS_NUM_THREADS = "1")
suppressPackageStartupMessages(library(SummarizedExperiment))
loaded <- new.env(parent = emptyenv())
load(args[[1]], envir = loaded)
stopifnot(identical(ls(loaded), "airway"))
object <- loaded$airway
stopifnot(identical(dim(object), c(63677L, 8L)))
counts <- assay(object, "counts")
stopifnot(all(is.finite(counts)), all(counts >= 0), all(counts == floor(counts)),
          !anyDuplicated(rownames(counts)), !anyDuplicated(colnames(counts)))
meta <- data.frame(sample = colnames(object), group = as.character(colData(object)$dex),
                   celltype = as.character(colData(object)$cell), stringsAsFactors = FALSE)
stopifnot(identical(meta$sample, colnames(counts)), nrow(meta) == 8L,
          all(table(meta$celltype, meta$group) == 1L), length(unique(meta$celltype)) == 4L,
          setequal(unique(meta$group), c("untrt", "trt")))
# Preserve the platform's frozen metadata vocabulary; the scientific contrast
# remains dex trt versus untrt, with this explicit reversible mapping.
meta$group <- ifelse(meta$group == "trt", "treated", "control")
write.table(data.frame(gene_id = rownames(counts), counts, check.names = FALSE),
            file.path(args[[2]], "counts.tsv"), sep = "\t", quote = FALSE, row.names = FALSE,
            col.names = TRUE, eol = "\n", na = "NA")
write.table(meta, file.path(args[[2]], "metadata.tsv"), sep = "\t", quote = FALSE,
            row.names = FALSE, col.names = TRUE, eol = "\n", na = "NA")
capture.output(sessionInfo(), file = file.path(args[[2]], "extraction-session-info.txt"))
writeLines(c(paste0("R\t", getRversion()),
             paste0("SummarizedExperiment\t", packageVersion("SummarizedExperiment")),
             "datasetRelease\tBioconductor-3.22-airway-1.30.0", "genes\t63677", "samples\t8",
             "pairs\t4", "groupMapping\tuntrt=control;trt=treated",
             "analysis\tcanonical-extraction-only-no-DE"),
           file.path(args[[2]], "extraction-summary.tsv"))
