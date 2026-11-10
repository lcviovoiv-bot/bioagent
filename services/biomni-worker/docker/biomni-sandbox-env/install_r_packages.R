#!/usr/bin/env Rscript

# Upstream snap-stanford/Biomni biomni_env/install_r_packages.R
# (fetched 2026-11-10 from https://github.com/snap-stanford/Biomni).
# This was an addition: PR #596's biomni-sandbox-env did not cover R /
# Bioconductor. Operators should run this with sudo so packages land in
# the system site-library (visible inside the A1 sandbox via the /usr bind).

options(repos = c(CRAN = "https://cran.rstudio.com/"))

install_if_missing <- function(package_name, bioconductor = FALSE) {
  if (!require(package_name, character.only = TRUE, quietly = TRUE)) {
    cat(sprintf("Installing package: %s\n", package_name))

    if (bioconductor) {
      if (!require("BiocManager", quietly = TRUE)) {
        install.packages("BiocManager", dependencies = TRUE)
      }
      BiocManager::install(package_name, update = FALSE, ask = FALSE, dependencies = TRUE)
    } else {
      install.packages(package_name, dependencies = TRUE)
    }

    if (require(package_name, character.only = TRUE, quietly = TRUE)) {
      cat(sprintf("Successfully installed %s\n", package_name))
    } else {
      cat(sprintf("FAILED to install %s\n", package_name))
    }
  } else {
    cat(sprintf("Package %s is already installed\n", package_name))
  }
}

cat("Installing BiocManager...\n")
if (!require("BiocManager", quietly = TRUE)) {
  install.packages("BiocManager", dependencies = TRUE)
}

BiocManager::install(version = BiocManager::version(), update = TRUE, ask = FALSE)

# System Matrix from r-base 4.1.2 is 1.4-0; several CRAN deps (MatrixModels)
# now require >= 1.6.0. require() would skip an upgrade, so force it here.
if (!requireNamespace("Matrix", quietly = TRUE) || packageVersion("Matrix") < "1.6.0") {
  cat("Upgrading Matrix to >= 1.6.0\n")
  install.packages("Matrix")
}

cat("\nInstalling CRAN packages...\n")
cran_packages <- c(
  "ggplot2",
  "lme4",
  "dplyr",
  "tidyr",
  "readr",
  "stringr",
  "Matrix",
  "Rcpp",
  "devtools",
  "remotes",
  "harmony"
)

bioc_packages <- c(
  "DESeq2",
  "dada2",
  "xcms",
  "flowCore",
  "edgeR",
  "limma"
)

for (pkg in cran_packages) {
  install_if_missing(pkg)
}

cat("\nInstalling DESeq2 and dependencies...\n")
if (!require("DESeq2", quietly = TRUE)) {
  BiocManager::install("DESeq2", dependencies = TRUE, update = FALSE, ask = FALSE)
}

cat("\nInstalling WGCNA and dependencies...\n")
if (!require("WGCNA", quietly = TRUE)) {
  wgcna_deps <- c("dynamicTreeCut", "fastcluster", "matrixStats", "Hmisc", "foreach", "doParallel")
  for (dep in wgcna_deps) {
    install_if_missing(dep)
  }

  bioc_deps <- c("impute", "preprocessCore", "GO.db", "AnnotationDbi")
  for (dep in bioc_deps) {
    if (!require(dep, character.only = TRUE, quietly = TRUE)) {
      BiocManager::install(dep, update = FALSE, ask = FALSE)
    }
  }

  install.packages("WGCNA", dependencies = TRUE)
}

cat("\nInstalling clusterProfiler and dependencies...\n")
if (!require("clusterProfiler", quietly = TRUE)) {
  BiocManager::install("clusterProfiler", dependencies = TRUE, update = FALSE, ask = FALSE)
}

remaining_bioc <- setdiff(bioc_packages, c("DESeq2", "clusterProfiler"))
for (pkg in remaining_bioc) {
  install_if_missing(pkg, bioconductor = TRUE)
}

cat("\nVerifying installations...\n")
all_packages <- c(cran_packages, bioc_packages, "WGCNA", "clusterProfiler")
for (pkg in unique(all_packages)) {
  if (require(pkg, character.only = TRUE, quietly = TRUE)) {
    cat(sprintf("OK %s\n", pkg))
  } else {
    cat(sprintf("MISSING %s\n", pkg))
  }
}

cat("\nPackage installation completed!\n")
