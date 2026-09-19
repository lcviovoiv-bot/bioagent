#!/bin/bash
# 超算登录节点 (ln2) 前置环境检查。
# 用法:
#   chmod +x check_tianhe_env.sh
#   CONTAINER_SIF=/home/bio_platform/images/rnaseq_pipeline_v1.0.sif \
#   REF_DIR=/public/ref_genomes/mm10 \
#   R1=/data/xxx/sample_R1.fastq.gz \
#   R2=/data/xxx/sample_R2.fastq.gz \
#   ./check_tianhe_env.sh
set -uo pipefail

CONTAINER_SIF="${CONTAINER_SIF:-/home/bio_platform/images/rnaseq_pipeline_v1.0.sif}"
REF_DIR="${REF_DIR:-/public/ref_genomes/mm10}"
SCRATCH="${SCRATCH:-/scratch/zhisheng}"
R1="${R1:-}"
R2="${R2:-}"

ok=0; bad=0
note() { echo "[OK] $1"; ok=$((ok+1)); }
warn() { echo "[!!] $1"; bad=$((bad+1)); }

for bin in yhbatch yhqueue yhacct yhcancel; do
  if command -v "$bin" >/dev/null 2>&1; then note "command $bin"; else warn "missing command $bin"; fi
done

if command -v singularity >/dev/null 2>&1; then
  note "singularity $(singularity --version 2>/dev/null)"
elif command -v apptainer >/dev/null 2>&1; then
  note "apptainer $(apptainer --version 2>/dev/null)"
else
  warn "neither singularity nor apptainer found"
fi

if [ -f "$CONTAINER_SIF" ]; then
  note "SIF exists: $CONTAINER_SIF"
else
  warn "SIF missing: $CONTAINER_SIF"
fi

for ref in "$REF_DIR/hisat2_index/genome.1.ht2" "$REF_DIR/genes.gtf"; do
  if [ -e "$ref" ]; then note "ref file: $ref"; else warn "ref file missing: $ref"; fi
done

if [ -n "$R1" ]; then
  for f in "$R1" "$R2"; do
    if [ -n "$f" ]; then
      if [ -r "$f" ]; then note "FASTQ readable: $f"; else warn "FASTQ not readable: $f"; fi
    fi
  done
else
  warn "R1 not set (set R1=/path/R1.fastq.gz)"
fi

if mkdir -p "$SCRATCH/.agent-check" 2>/dev/null; then
  touch "$SCRATCH/.agent-check/t" 2>/dev/null && rm -f "$SCRATCH/.agent-check/t"
  rmdir "$SCRATCH/.agent-check" 2>/dev/null
  note "scratch writable: $SCRATCH"
else
  warn "scratch not writable: $SCRATCH (try SCRATCH=\$HOME/zhisheng)"
fi

echo "---"
if [ "$bad" -eq 0 ]; then
  echo "check result: ALL OK ($ok checks)"
  exit 0
else
  echo "check result: $bad issue(s) must be fixed, $ok ok"
  exit 1
fi
