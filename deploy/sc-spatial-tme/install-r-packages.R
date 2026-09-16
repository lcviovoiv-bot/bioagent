#!/usr/bin/env Rscript
# Install R packages for sc-r or spatial-r.
#
# Usage:
#   TARGET=sc-r      Rscript install-r-packages.R
#   TARGET=spatial-r Rscript install-r-packages.R
#
# Core Phase 3 packages install first. Optional / flaky packages
# (Azimuth, scPred, RCTD/spacexr, SPOTlight) are gated and version-locked.
# Do not assume a single cold install succeeds for every optional package.

target <- Sys.getenv("TARGET", unset = "sc-r")
bioc_version <- Sys.getenv("BIOC_VERSION", unset = "3.18")  # matches R 4.3.x
ncpus <- max(1L, parallel::detectCores(logical = TRUE) - 1L)

message("TARGET=", target, " BIOC_VERSION=", bioc_version)

if (!requireNamespace("BiocManager", quietly = TRUE)) {
  install.packages("BiocManager", repos = "https://cloud.r-project.org")
}
BiocManager::install(version = bioc_version, ask = FALSE, update = FALSE)

install_cran <- function(pkgs) {
  missing <- pkgs[!vapply(pkgs, requireNamespace, logical(1), quietly = TRUE)]
  if (length(missing)) {
    install.packages(missing, Ncpus = ncpus, repos = "https://cloud.r-project.org")
  }
}

install_bioc <- function(pkgs) {
  missing <- pkgs[!vapply(pkgs, requireNamespace, logical(1), quietly = TRUE)]
  if (length(missing)) {
    BiocManager::install(missing, ask = FALSE, update = FALSE, Ncpus = ncpus)
  }
}

# --- Phase 3 core (always for sc-r) ---
if (target %in% c("sc-r", "all")) {
  message("==> Installing sc-r Phase 3 core")
  install_cran(c("Seurat", "SeuratObject", "Matrix", "ggplot2", "dplyr"))
  install_bioc(c("SingleCellExperiment", "SingleR", "celldex", "SummarizedExperiment"))

  # Optional: Azimuth / scPred — version lock; often fail without pinned deps.
  # Uncomment and pin when you have a known-good SeuratData/Azimuth train.
  # install_cran("remotes")
  # remotes::install_github("satijalab/seurat-data@v0.2.2.9001")
  # remotes::install_github("satijalab/azimuth@v0.5.0")
  # remotes::install_github("immunogenomics/scPred@v1.9.2")
  message("Azimuth / scPred skipped (optional Phase 3). See r-packages.txt.")
}

# --- spatial-r ONLY: RCTD (spacexr) + SPOTlight ---
if (target %in% c("spatial-r", "all")) {
  message("==> Installing spatial-r Phase 3 (optional deconvolution)")
  install_cran(c("Matrix", "ggplot2"))
  install_bioc(c("SingleCellExperiment", "SummarizedExperiment"))

  # SPOTlight — Bioconductor; may need NMF / nnls stack
  # BiocManager::install("SPOTlight", ask = FALSE, update = FALSE)
  message("SPOTlight skipped by default (optional). Uncomment to install.")

  # RCTD via spacexr — pin release; do not merge into sc-base
  # install_cran("remotes")
  # remotes::install_github("dmcable/spacexr@v2.2.1")
  message("RCTD/spacexr skipped by default (optional). Uncomment + pin to install.")
}

message("Done. Verify with: library(Seurat); library(SingleR)  # sc-r")
message("spatial-r packages remain optional until version-locked for your release.")
