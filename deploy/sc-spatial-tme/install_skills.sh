#!/usr/bin/env bash
# =============================================================================
# UNIQUE FI skill install entry for BioGenius scRNA → Spatial → TME deploy.
# =============================================================================
# Sparse-checkout FreedomIntelligence/OpenClaw-Medical-Skills skills/, then copy
# ONLY the selected Phase list (PHASE1..6). Never install the full ~869 tree.
#
# HARD RULES (operator freeze):
#   - This script is the ONLY install entry — do not `cp skills/*` or clone full.
#   - Always: git sparse-checkout of skills/ + copy selected dirs only.
#   - Never: full-tree copy of ~869 FI skill directories into DEST.
#
# Does NOT copy BioMaster proprietary openclaw-* wrappers.
# Alias names are remapped to real FI directory names.
#
# Usage:
#   ./install_skills.sh
#   DEST=~/.openclaw/skills ./install_skills.sh
#   PHASE=1 ./install_skills.sh          # Phase 1 subset only
#   DRY_RUN=1 ./install_skills.sh
set -euo pipefail

FI_REPO_URL="${FI_REPO_URL:-https://github.com/FreedomIntelligence/OpenClaw-Medical-Skills.git}"
FI_REF="${FI_REF:-main}"
CACHE_DIR="${CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/biogenius/openclaw-medical-skills}"
DEST="${DEST:-$HOME/openclaw-bio/skills}"
PHASE="${PHASE:-all}"   # all | 1 | 2 | 3 | 4 | 5 | 6
DRY_RUN="${DRY_RUN:-0}"

log() { printf '[install_skills] %s\n' "$*"; }
die() { printf '[install_skills] ERROR: %s\n' "$*" >&2; exit 1; }

# Alias → real FI skills/ directory name
# (deploy aliases and openclaw-fi-map short names)
resolve_skill() {
  case "$1" in
    single-annotation|openclaw-single-annotation)
      printf '%s\n' 'bio-single-cell-cell-annotation'
      ;;
    spatial-data-io|openclaw-spatial-data-io)
      printf '%s\n' 'bio-spatial-transcriptomics-spatial-data-io'
      ;;
    spatial-preprocessing|openclaw-spatial-preprocessing)
      printf '%s\n' 'bio-spatial-transcriptomics-spatial-preprocessing'
      ;;
    spatial-neighbors|openclaw-spatial-neighbors)
      printf '%s\n' 'bio-spatial-transcriptomics-spatial-neighbors'
      ;;
    spatial-statistics|openclaw-spatial-statistics)
      printf '%s\n' 'bio-spatial-transcriptomics-spatial-statistics'
      ;;
    spatial-domains|openclaw-spatial-domains)
      printf '%s\n' 'bio-spatial-transcriptomics-spatial-domains'
      ;;
    spatial-communication|openclaw-spatial-communication)
      printf '%s\n' 'bio-spatial-transcriptomics-spatial-communication'
      ;;
    spatial-visualization|openclaw-spatial-visualization)
      printf '%s\n' 'bio-spatial-transcriptomics-spatial-visualization'
      ;;
    spatial-deconvolution|openclaw-spatial-deconvolution)
      printf '%s\n' 'bio-spatial-transcriptomics-spatial-deconvolution'
      ;;
    spatial-multiomics|openclaw-spatial-multiomics)
      printf '%s\n' 'bio-spatial-transcriptomics-spatial-multiomics'
      ;;
    spatial-proteomics|openclaw-spatial-proteomics)
      printf '%s\n' 'bio-spatial-transcriptomics-spatial-proteomics'
      ;;
    openclaw-spatialagent|spatialagent)
      printf '%s\n' 'spatial-agent'
      ;;
    openclaw-stagent|stagent)
      printf '%s\n' 'spatial-transcriptomics-agent'
      ;;
    openclaw-biomni)
      printf '%s\n' 'biomni'
      ;;
    openclaw-rna-velocity-agent)
      printf '%s\n' 'rna-velocity-agent'
      ;;
    openclaw-scfoundation-model-agent)
      printf '%s\n' 'scfoundation-model-agent'
      ;;
    openclaw-tme-immune-profiling-agent)
      printf '%s\n' 'tme-immune-profiling-agent'
      ;;
    openclaw-universal-single-cell-annotator)
      printf '%s\n' 'universal-single-cell-annotator'
      ;;
    openclaw-tooluniverse-single-cell)
      printf '%s\n' 'tooluniverse-single-cell'
      ;;
    openclaw-tooluniverse-spatial-transcriptomics)
      printf '%s\n' 'tooluniverse-spatial-transcriptomics'
      ;;
    openclaw-single-cell-rna-qc)
      printf '%s\n' 'single-cell-rna-qc'
      ;;
    openclaw-single-preprocessing)
      printf '%s\n' 'single-preprocessing'
      ;;
    openclaw-single-clustering)
      printf '%s\n' 'single-clustering'
      ;;
    openclaw-single-downstream-analysis)
      printf '%s\n' 'single-downstream-analysis'
      ;;
    openclaw-single-multiomics)
      printf '%s\n' 'single-multiomics'
      ;;
    openclaw-single-to-spatial-mapping)
      printf '%s\n' 'single-to-spatial-mapping'
      ;;
    openclaw-compbioagent-explorer)
      printf '%s\n' 'compbioagent-explorer'
      ;;
    openclaw-bioinformatics-singlecell|bioinformatics-singlecell)
      printf '%s\n' 'bioinformatics-singlecell'
      ;;
    openclaw-fastq-analysis|fastq-analysis)
      printf '%s\n' 'fastq-analysis'
      ;;
    openclaw-ngs-analysis|ngs-analysis)
      printf '%s\n' 'ngs-analysis'
      ;;
    openclaw-data-visualization-biomedical|data-visualization-biomedical)
      printf '%s\n' 'data-visualization-biomedical'
      ;;
    *)
      printf '%s\n' "$1"
      ;;
  esac
}

# Selected skill list from sc-spatial-tme-deploy.md (logical names / aliases OK)
# Phase 1 = must-have sc + NGS + viz + spatial IO chain — still a small subset of ~869.
PHASE1_SKILLS=(
  bioinformatics-singlecell
  single-cell-rna-qc
  single-preprocessing
  single-clustering
  fastq-analysis
  ngs-analysis
  data-visualization-biomedical
  bio-spatial-transcriptomics-spatial-data-io
  bio-spatial-transcriptomics-spatial-preprocessing
  bio-spatial-transcriptomics-spatial-neighbors
  bio-spatial-transcriptomics-spatial-statistics
  bio-spatial-transcriptomics-spatial-visualization
)

PHASE2_SKILLS=(
  single-annotation
  single-downstream-analysis
  rna-velocity-agent
  single-multiomics
  single-to-spatial-mapping
  bio-spatial-transcriptomics-spatial-domains
  bio-spatial-transcriptomics-spatial-communication
  bio-spatial-transcriptomics-spatial-deconvolution
  bio-spatial-transcriptomics-spatial-multiomics
  bio-spatial-transcriptomics-spatial-proteomics
  cellagent-annotation
)

PHASE4_SKILLS=(
  scfoundation-model-agent
  universal-single-cell-annotator
)

PHASE5_SKILLS=(
  biomni
  compbioagent-explorer
  spatial-agent
  spatial-transcriptomics-agent
  tooluniverse-single-cell
  tooluniverse-spatial-transcriptomics
)

PHASE6_SKILLS=(
  tme-immune-profiling-agent
)

select_skills() {
  case "$PHASE" in
    1) printf '%s\n' "${PHASE1_SKILLS[@]}" ;;
    2) printf '%s\n' "${PHASE1_SKILLS[@]}" "${PHASE2_SKILLS[@]}" ;;
    3)
      # Phase 3 is R packages (Seurat/RCTD), not FI skills — still keep through Phase 2
      printf '%s\n' "${PHASE1_SKILLS[@]}" "${PHASE2_SKILLS[@]}"
      ;;
    4) printf '%s\n' "${PHASE1_SKILLS[@]}" "${PHASE2_SKILLS[@]}" "${PHASE4_SKILLS[@]}" ;;
    5) printf '%s\n' "${PHASE1_SKILLS[@]}" "${PHASE2_SKILLS[@]}" "${PHASE4_SKILLS[@]}" "${PHASE5_SKILLS[@]}" ;;
    6|all)
      printf '%s\n' \
        "${PHASE1_SKILLS[@]}" \
        "${PHASE2_SKILLS[@]}" \
        "${PHASE4_SKILLS[@]}" \
        "${PHASE5_SKILLS[@]}" \
        "${PHASE6_SKILLS[@]}"
      ;;
    *)
      die "Unknown PHASE=$PHASE (use 1..6 or all)"
      ;;
  esac
}

sparse_checkout() {
  if [[ -d "$CACHE_DIR/.git" ]]; then
    log "Updating sparse cache at $CACHE_DIR (ref=$FI_REF)"
    git -C "$CACHE_DIR" fetch --depth 1 origin "$FI_REF"
    git -C "$CACHE_DIR" checkout -q FETCH_HEAD
  else
    log "Sparse-cloning $FI_REPO_URL → $CACHE_DIR"
    mkdir -p "$(dirname "$CACHE_DIR")"
    git clone --filter=blob:none --sparse --depth 1 --branch "$FI_REF" \
      "$FI_REPO_URL" "$CACHE_DIR"
  fi
  git -C "$CACHE_DIR" sparse-checkout set skills
}

copy_selected() {
  mkdir -p "$DEST"
  local logical real src
  local copied=0 missing=0

  while IFS= read -r logical; do
    [[ -z "$logical" ]] && continue
    real="$(resolve_skill "$logical")"
    # Guard: never accept a glob / whole-tree path as a "skill"
    if [[ "$real" == *"*"* || "$real" == "." || "$real" == ".." ]]; then
      die "Refusing unsafe skill name '$real' (selected dirs only; never full 869)"
    fi
    src="$CACHE_DIR/skills/$real"
    if [[ ! -d "$src" ]]; then
      log "MISSING: $logical → skills/$real (not in FI tree at $FI_REF)"
      missing=$((missing + 1))
      continue
    fi
    if [[ "$DRY_RUN" == "1" ]]; then
      log "DRY_RUN would copy: $real → $DEST/$real"
    else
      rm -rf "$DEST/$real"
      cp -a "$src" "$DEST/$real"
      log "Copied: $real"
    fi
    copied=$((copied + 1))
  done < <(select_skills | awk 'NF && !seen[$0]++')

  log "Done. copied=$copied missing=$missing DEST=$DEST PHASE=$PHASE"
  log "Policy: sparse + selected only — never cp skills/* / full ~869 tree."
  if [[ "$missing" -gt 0 ]]; then
    log "Some skills were missing — check FI ref / aliases (openclaw-fi-map)."
  fi
}

main() {
  command -v git >/dev/null || die "git required"
  log "FI_REPO_URL=$FI_REPO_URL FI_REF=$FI_REF"
  log "DEST=$DEST PHASE=$PHASE"
  log "Install policy: unique entry=$0 ; sparse + selected only ; never full ~869"
  sparse_checkout
  copy_selected
  log "Mount this directory into compose as OPENCLAW_SKILLS_HOST=$DEST"
  log "Alternate OpenClaw path: DEST=\$HOME/.openclaw/skills $0"
  if [[ "$PHASE" == "all" || "$PHASE" == "6" ]]; then
    log "NOTE: tme-immune-profiling-agent is Phase 6 — install last by design."
  fi
  if [[ "$PHASE" == "all" || "$PHASE" == "2" || "$PHASE" == "1" ]]; then
    log "Phase2 required next: ./post-install-sc-base.sh (CellTypist download_models; needs network)."
  fi
}

main "$@"
