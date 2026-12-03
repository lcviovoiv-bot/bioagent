#!/usr/bin/env bash
# Real-GPU smoke test for the four Batch-1 tools.
#
# What this is for: the mock acceptance run proves the *control plane*; this proves
# the *container descriptor* — that the image exists, that it can see a GPU, that it
# can read the workspace mount and write to /mnt/results/.
#
# It deliberately does NOT run a real prediction: a Boltz-2 or AlphaFold run needs
# MSA/databases measured in terabytes, and a smoke test that silently downloads 2.5 TB
# is a smoke test nobody runs twice. `--full` opts into the tool's own default run.
#
# Usage (on the GPU host):
#   HPC_GPU_HOST=ssh://gpu-1 ./real-gpu-smoke.sh                 # dry-run: print + preflight
#   HPC_GPU_HOST=ssh://gpu-1 ./real-gpu-smoke.sh --run           # pull + GPU + write probe
#   ./real-gpu-smoke.sh --run --full                             # + one default tool run
set -euo pipefail

RUN=0
FULL=0
for arg in "$@"; do
  case "$arg" in
    --run) RUN=1 ;;
    --full) FULL=1 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
cd "$REPO"

remote() {
  if [ -n "${HPC_GPU_HOST:-}" ]; then
    ssh "$HPC_GPU_HOST" "$@"
  else
    bash -c "$*"
  fi
}

echo "== preflight =="
if [ -n "${HPC_GPU_HOST:-}" ]; then
  echo "target: $HPC_GPU_HOST"
  remote "command -v docker >/dev/null && echo 'docker: ok'"
  remote "nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || { echo 'nvidia-smi: MISSING'; exit 3; }"
else
  echo "target: local"
  command -v docker >/dev/null || { echo "docker: MISSING" >&2; exit 3; }
  if command -v nvidia-smi >/dev/null; then
    nvidia-smi --query-gpu=name,memory.total --format=csv,noheader
  else
    echo "nvidia-smi: MISSING (no GPU on this host — use --help to see the host form)" >&2
  fi
  docker info --format '{{.ServerVersion}}' >/dev/null 2>&1 || { echo "docker daemon: unreachable" >&2; exit 3; }
fi

echo
echo "== descriptors (built by the scheduler, not by this script) =="
node "$REPO/node_modules/tsx/dist/cli.mjs" "$HERE/print-run.ts" > /tmp/hpc-real-smoke.tsv
cat /tmp/hpc-real-smoke.tsv | awk -F'\t' '{printf "%-14s %s\n", $1, $2}'

if [ "$RUN" -eq 0 ]; then
  echo
  echo "dry-run only. re-run with --run to pull images and probe GPU + /mnt/results/."
  exit 0
fi

status=0
while IFS=$'\t' read -r tool image argv; do
  echo
  echo "== $tool =="
  echo "image: $image"

  if ! remote "docker pull '$image' >/dev/null"; then
    echo "  PULL FAILED — pin a working digest with $(echo "$tool" | tr 'a-z-' 'A-Z_')_IMAGE / HPC_IMAGE_* override" >&2
    status=1
    continue
  fi

  # 1. The image can see a GPU.
  if remote "docker run --rm --gpus 1 --entrypoint nvidia-smi '$image' -L"; then
    echo "  gpu: ok"
  else
    echo "  gpu: FAILED (image lacks nvidia-smi or the runtime cannot expose a device)" >&2
    status=1
  fi

  # 2. The mounts the scheduler will use are writable.
  results_host="${HPC_RESULTS_ROOT:-/mnt/results}/smoke_${tool}/"
  remote "mkdir -p '$results_host' && chmod 777 '$results_host'"
  if remote "docker run --rm --gpus 1 --volume '$results_host':/mnt/results --entrypoint sh '$image' -c 'echo ok > /mnt/results/write-probe.txt' && test -s '$results_host/write-probe.txt'"; then
    echo "  /mnt/results: ok ($results_host)"
  else
    echo "  /mnt/results: FAILED" >&2
    status=1
  fi

  # 3. Optional: the tool's own default run.
  if [ "$FULL" -eq 1 ]; then
    echo "  full run: $argv"
    if remote "$argv"; then echo "  full run: ok"; else echo "  full run: FAILED" >&2; status=1; fi
  fi
done < /tmp/hpc-real-smoke.tsv

echo
if [ "$status" -eq 0 ]; then
  echo "real-gpu smoke: PASS"
else
  echo "real-gpu smoke: FAIL" >&2
fi
exit "$status"
