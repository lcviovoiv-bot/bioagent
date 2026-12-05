#!/usr/bin/env bash
# =============================================================================
# Phase 2 required post-install for sc-base: CellTypist model download.
# =============================================================================
# celltypist is pinned in environment-sc-base.yml, but models are NOT baked
# into the image. Annotation reference layer (sc-annotation-v1) needs this step.
#
# Honest constraints:
#   - Requires network egress to the CellTypist model CDN.
#   - Does NOT download Biomni NC data lakes (~15.05 GB) or any other bulk datasets.
#   - Safe to re-run; CellTypist skips already-present models.
#
# Usage (from deploy/sc-spatial-tme/):
#   ./post-install-sc-base.sh
#   COMPOSE_SERVICE=sc-base ./post-install-sc-base.sh
#   # Without Docker (conda/micromamba env already active):
#   LOCAL=1 ./post-install-sc-base.sh
#
# Optional compose note:
#   After `docker compose up -d sc-base`, operators MUST run this script once
#   before Phase 2 annotation jobs. See README.md and openclaw/README.md.
set -euo pipefail

COMPOSE_SERVICE="${COMPOSE_SERVICE:-sc-base}"
LOCAL="${LOCAL:-0}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

log() { printf '[post-install-sc-base] %s\n' "$*"; }
die() { printf '[post-install-sc-base] ERROR: %s\n' "$*" >&2; exit 1; }

download_models() {
  python - <<'PY'
import celltypist
print("[post-install-sc-base] downloading CellTypist models (network required)…")
celltypist.models.download_models(force_update=False)
print("[post-install-sc-base] CellTypist models ready.")
PY
}

main() {
  log "Phase2 required: CellTypist download_models (not README-only)."
  log "Will NOT pull Biomni data lakes or unrelated bulk downloads."

  if [[ "$LOCAL" == "1" ]]; then
    command -v python >/dev/null || die "python required when LOCAL=1"
    download_models
    return
  fi

  command -v docker >/dev/null || die "docker required (or set LOCAL=1)"
  cd "$SCRIPT_DIR"

  if ! docker compose images "$COMPOSE_SERVICE" 2>/dev/null | grep -q "$COMPOSE_SERVICE"; then
    log "Image for $COMPOSE_SERVICE may be missing — attempting compose run anyway."
  fi

  log "Running inside compose service: $COMPOSE_SERVICE"
  docker compose run --rm "$COMPOSE_SERVICE" python -c \
    "import celltypist; print('[post-install-sc-base] downloading CellTypist models…'); celltypist.models.download_models(force_update=False); print('[post-install-sc-base] CellTypist models ready.')"

  log "Done. Models land under CELLTYPIST_FOLDER (/data/celltypist-models by default)."
  log "Offline hosts: pre-download on a networked machine, copy into SCRATCH_HOST/celltypist-models."
}

main "$@"
