#!/usr/bin/env bash
# Re-record BioAgent oracle receipts **inside** a pinned oracle image.
#
# Why this script exists
# ----------------------
# The v2 receipts (data/biomni-tools/tool-oracle-receipts.json) were recorded in a
# runner-host venv, not in the worker image: `environment.image` was a tag,
# `imageDigest` was null, and no case carried `outputSha256`. That makes every
# `validated` claim unverifiable — nobody can recompute the bytes. This wrapper
# runs the same recorder *inside* the image and stamps the image digest into
# every case/receipt, so `validatedVerifiable` becomes a recomputable number.
#
# Usage (from the repo root):
#
#   scripts/record-oracle-receipts-container.sh \
#     --image sha256:eff6cc572e897c369c98bbdc760dc208a873110c18a596baff77d0fea185efce \
#     --label baseline-20261205 \
#     --out data/biomni-tools/tool-oracle-receipts.json
#
# Small sample first (any test_oracle_*.py basename):
#
#   scripts/record-oracle-receipts-container.sh --image sha256:eff6cc... \
#     --tests test_oracle_biochemistry.py --out /tmp/sample.json
#
# Exit code is 0 even when individual cases fail (the recorder's `failed` count is
# the honest number); a missing/empty output file is a hard failure.
set -euo pipefail

IMAGE=""
LABEL=""
TARGET=""
OUT=""
TESTS=""
CPUSET=""
NICE_LEVEL="15"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --image) IMAGE="$2"; shift 2 ;;
    --label) LABEL="$2"; shift 2 ;;
    --target) TARGET="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --tests) TESTS="$2"; shift 2 ;;
    --cpuset) CPUSET="$2"; shift 2 ;;
    --nice) NICE_LEVEL="$2"; shift 2 ;;
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

[[ -n "$IMAGE" ]] || { echo "--image is required" >&2; exit 2; }
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${TARGET:-$REPO_ROOT}"
TARGET="$(cd "$TARGET" && pwd)"
OUT="${OUT:-$TARGET/data/biomni-tools/tool-oracle-receipts.json}"

# Require a digest, not a tag: a tag can point at a different build tomorrow, and
# then the recorded outputSha256 is not reproducible. Accept a digest-only id
# (sha256:...) or resolve an image reference through the local docker daemon.
FALLBACK=0
if [[ "$IMAGE" == sha256:* ]]; then
  DIGEST="$IMAGE"
elif docker image inspect "$IMAGE" >/dev/null 2>&1; then
  REPO_DIGEST="$(docker image inspect --format '{{index .RepoDigests 0}}' "$IMAGE" 2>/dev/null || true)"
  if [[ "$REPO_DIGEST" == *@sha256:* ]]; then
    DIGEST="sha256:${REPO_DIGEST##*@sha256:}"
  else
    # No registry digest (image built/loaded locally). The config id is still a
    # content address, but it is not portable across daemons, so stamp it as a
    # fallback instead of silently pretending the image identity is reproducible.
    DIGEST="sha256:$(docker image inspect --format '{{.Id}}' "$IMAGE" | sed 's/^sha256://')"
    FALLBACK=1
  fi
else
  echo "image not found locally: $IMAGE" >&2
  exit 2
fi

# The output must live under the mounted target so it survives the container.
OUT_ABS="$(cd "$(dirname "$OUT")" 2>/dev/null && pwd || true)"
[[ -n "$OUT_ABS" ]] || { echo "output directory does not exist: $(dirname "$OUT")" >&2; exit 2; }
OUT_ABS="$OUT_ABS/$(basename "$OUT")"
case "$OUT_ABS" in
  "$TARGET"/*) ;;
  *) echo "output must be inside --target ($TARGET): $OUT_ABS" >&2; exit 2 ;;
esac
REL_OUT="${OUT_ABS#"$TARGET"/}"

ARGS=(python3 -B services/biomni-worker/record_oracle_receipts.py
      --output "/work/$REL_OUT"
      --image "${LABEL:-$IMAGE}"
      --image-digest "$DIGEST")
if [[ -n "$TESTS" ]]; then
  # shellcheck disable=SC2206
  ARGS+=(--tests $TESTS)
fi

DOCKER=(docker run --rm --network none
        --user "$(id -u):$(id -g)" -e HOME=/tmp
        --tmpfs /tmp:rw,exec,size=4g,mode=1777
        -v "$TARGET":/work -w /work
        -e B2_WORKER_IMAGE="${LABEL:-$IMAGE}"
        -e B2_WORKER_IMAGE_DIGEST="$DIGEST"
        -e B2_IMAGE_ID_FALLBACK="$FALLBACK")

RUNNER=()
if [[ -n "$CPUSET" ]]; then RUNNER=(taskset -c "$CPUSET"); fi
if command -v ionice >/dev/null 2>&1; then RUNNER=(ionice -c3 "${RUNNER[@]}"); fi

echo "image:  ${LABEL:-$IMAGE}"
echo "digest: $DIGEST"
if [[ "$FALLBACK" == "1" ]]; then echo "WARNING: no RepoDigest; using local image id (imageIdFallback=true)"; fi
echo "target: $TARGET"
echo "output: $OUT_ABS"
echo "tests:  ${TESTS:-<all test_oracle_*.py>}"

set +e
nice -n "$NICE_LEVEL" "${RUNNER[@]}" "${DOCKER[@]}" "$DIGEST" "${ARGS[@]}"
rc=$?
set -e

if [[ ! -s "$OUT_ABS" ]]; then
  echo "recorder produced no output (exit $rc)" >&2
  exit 1
fi
echo "recorder exit: $rc (non-zero only means some cases failed; see summary.failed)"
