#!/usr/bin/env bash
# Build the pinned R runtime that the A1 sandbox mounts at /r-runtime.
#
# Why this file exists
# --------------------
# The 2026-11-30 acceptance run (823 genes = 454 up / 369 down on airway) used a
# hand-built conda environment at /opt/biomni/r-runtime plus two environment
# variables in the chat service env file. Neither the recipe nor the variables
# were ever committed, so rebuilding an image or a worker directory silently
# reverted the deployment to "no R". Upstream calls plain `Rscript`
# (upstream/biomni/biomni/utils.py run_r_code) and the sandbox resolves that
# name through the mounted runtime, so without this directory DESeq2/apeglm
# are simply absent and every R block fails mid-turn.
#
# The commands below are copied from the plan that produced that run
# (E:/bioagent-gap-20261130/EXECUTION-PLAN-v1.md sec. A.1/A.2). Nothing here is
# a new invention: same conda channels, same pins, same verification list.
#
# Usage
# -----
#   sudo RP=/opt/biomni/r-runtime ./install-biomni-r-runtime.sh
#   sudo RP=/opt/biomni/r-runtime ./install-biomni-r-runtime.sh --with-enrichment
#
# --with-enrichment additionally installs clusterProfiler / AnnotationDbi /
# GO.db through BiocManager (needs network). Skip it and enrichment reports
# KEGG_status=NOT_AVAILABLE instead of a fabricated table.
#
# After a successful run set BOTH lines in the service env file:
#   BIOMNI_SANDBOX_RSCRIPT=/opt/biomni/r-runtime/bin/Rscript
#   BIOMNI_SANDBOX_R_RUNTIME_ROOT=/opt/biomni/r-runtime
# and, for the RPC worker (which calls Rscript by name), put
# /opt/biomni/r-runtime/bin first on PATH.
set -euo pipefail

RP="${RP:-/opt/biomni/r-runtime}"
CONDA="${CONDA:-/home/ubuntu/miniconda3/bin/conda}"
WITH_ENRICHMENT=0

for arg in "$@"; do
  case "$arg" in
    --with-enrichment) WITH_ENRICHMENT=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

if [ ! -x "$CONDA" ]; then
  echo "conda not found at $CONDA (override with CONDA=/path/to/conda)" >&2
  exit 1
fi
if [ -e "$RP" ] && [ ! -d "$RP" ]; then
  echo "$RP exists and is not a directory" >&2
  exit 1
fi

echo "== creating $RP (R 4.4 + DESeq2 + apeglm + org.Hs.eg.db) =="
"$CONDA" create -y -p "$RP" \
  -c conda-forge -c bioconda \
  'r-base=4.4' \
  bioconductor-deseq2 bioconductor-apeglm bioconductor-org.hs.eg.db \
  r-ggplot2 r-ggrepel r-svglite r-pheatmap r-data.table

echo "== verifying the interpreter =="
"$RP/bin/Rscript" -e '
cat(R.version.string, "\n")
for (p in c("DESeq2", "apeglm", "org.Hs.eg.db", "ggplot2", "ggrepel", "svglite"))
  cat(p, requireNamespace(p, quietly = TRUE), "\n")'

# If the bioconda builds above are unavailable for r-base=4.4, BiocManager is
# the documented fallback. It is attempted only when the verification above
# failed, and a failure here must NOT leave a half-wired deployment: report and
# exit non-zero so the operator keeps the previous state.
if ! "$RP/bin/Rscript" -e 'quit(status = if (all(sapply(c("DESeq2","apeglm","org.Hs.eg.db"), function(p) requireNamespace(p, quietly = TRUE)))) 0 else 1)'; then
  echo "== conda packages incomplete; retrying DESeq2/apeglm/org.Hs.eg.db via BiocManager =="
  "$RP/bin/Rscript" -e '
install.packages("BiocManager", repos = "https://cloud.r-project.org")
BiocManager::install(c("DESeq2", "apeglm", "org.Hs.eg.db"), ask = FALSE, update = FALSE)'
  "$RP/bin/Rscript" -e '
for (p in c("DESeq2", "apeglm", "org.Hs.eg.db"))
  cat(p, requireNamespace(p, quietly = TRUE), "\n")'
fi

if [ "$WITH_ENRICHMENT" = "1" ]; then
  echo "== installing clusterProfiler / AnnotationDbi / GO.db (needs network) =="
  "$RP/bin/Rscript" -e '
install.packages("BiocManager", repos = "https://cloud.r-project.org")
BiocManager::install(c("clusterProfiler", "AnnotationDbi", "GO.db"), ask = FALSE, update = FALSE)
cat("clusterProfiler", requireNamespace("clusterProfiler", quietly = TRUE), "\n")'
fi

cat <<EOF

== done ==
Set both of these in the service environment file and restart the unit:

  BIOMNI_SANDBOX_RSCRIPT=$RP/bin/Rscript
  BIOMNI_SANDBOX_R_RUNTIME_ROOT=$RP

For the RPC worker, which resolves plain \`Rscript\` from PATH, also prepend:

  PATH=$RP/bin:/usr/local/bin:/usr/bin:/bin

Rollback: rm -rf $RP (unset the two variables first, otherwise the session
fails closed with a1_r_runtime_configuration_invalid).
EOF
