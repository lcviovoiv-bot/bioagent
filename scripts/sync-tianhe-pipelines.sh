#!/bin/bash
# Copy runner scripts from this repo onto Tianhe. Do not edit the copies on ln2.
#
# Uses the EasyConnect SOCKS proxy the production host already runs
# (127.0.0.1:1080). Override HPC_GATEWAY_HOST, HPC_GATEWAY_USER, HPC_SSH_KEY,
# HPC_SSH_PROXY, and TIANHE_PIPELINE_ROOT when the account layout differs.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
HOST="${HPC_GATEWAY_USER:-hnyy_lc}@${HPC_GATEWAY_HOST:-25.8.100.22}"
KEY="${HPC_SSH_KEY:-${HPC_GATEWAY_KEY:-$HOME/.ssh/id_ed25519_ln2}}"
PROXY="${HPC_SSH_PROXY:-nc -X 5 -x 127.0.0.1:1080 %h %p}"
DEST="${TIANHE_PIPELINE_ROOT:-/vol8/home/hnyy_lc/biogenius-agent}/pipelines"
SSH=(ssh -i "$KEY" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new
  -o ServerAliveInterval=15 -o ServerAliveCountMax=40 -o ConnectTimeout=20
  -o "ProxyCommand=${PROXY}")
RSH="ssh -i ${KEY} -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=15 -o ServerAliveCountMax=40 -o ConnectTimeout=20 -o ProxyCommand='${PROXY}'"

echo "sync pipelines -> ${HOST}:${DEST}"
"${SSH[@]}" "$HOST" "mkdir -p $(printf '%q' "$DEST/tianhe/genesets") $(printf '%q' "$DEST/tianhe/protocols")"
rsync -a --chmod=Fu=rwx -e "$RSH" \
  "$ROOT/pipelines/submit_rna_seq.star.sh" \
  "$HOST:$DEST/submit_rna_seq.star.sh"
rsync -a --chmod=Du=rwx,Fu=rwx -e "$RSH" \
  "$ROOT/pipelines/tianhe/reference.py" \
  "$ROOT/pipelines/tianhe/analysis.py" \
  "$ROOT/pipelines/tianhe/host_offload.py" \
  "$ROOT/pipelines/tianhe/gpu_infer.py" \
  "$ROOT/pipelines/tianhe/run_task.sh" \
  "$ROOT/pipelines/tianhe/env.sh" \
  "$HOST:$DEST/tianhe/"
rsync -a -e "$RSH" \
  "$ROOT/data/genesets/" \
  "$HOST:$DEST/tianhe/genesets/"
rsync -a -e "$RSH" \
  "$ROOT/data/protocols/index.tsv" \
  "$HOST:$DEST/tianhe/protocols/index.tsv"
# Figure engine: R/Python templates, render.py dispatcher and the QA gate.
rsync -a --delete --exclude '__pycache__' --chmod=Du=rwx,Fu=rwx -e "$RSH" \
  "$ROOT/pipelines/tianhe/plots/" \
  "$HOST:$DEST/tianhe/plots/"
echo "yhbatch entry: ${TIANHE_PIPELINE_ROOT:-/vol8/home/hnyy_lc/biogenius-agent}/pipelines/tianhe/run_task.sh"
echo "FASTQ entry: ${DEST}/submit_rna_seq.star.sh"
