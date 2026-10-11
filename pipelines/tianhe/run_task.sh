#!/bin/bash
# Tianhe entrypoint for Phase-1 analyses.
# Prod (2 vCPU / ~2 GB, no R, no scientific Python) only stages in/ and code/
# and collects out/. This script is what yhbatch runs on an aarch64 node.
#
# Synced by scripts/sync-tianhe-pipelines.sh to
#   $TIANHE_PIPELINE_ROOT/pipelines/tianhe/run_task.sh
# Do not hand-edit the copy on ln2.
#
# Args match the FASTQ script: $1 job $2 user $3 cpus $4 mem $5 wall $6 queue
# $7 scratch $8 ignored $9 ref root $10 species $11 build. Species also comes
# from the environment and from $SCRATCH/code/genome.json (yhbatch does not
# always export env). $7 must be the directory TianheYhAdapter staged; the
# default below matches tianheScratchDir (/scratch/zhisheng), not the ref tree.
set -euo pipefail

ZS_USER_ID="${ZS_USER_ID:-${2:-}}"
ZS_JOB_ID="${ZS_JOB_ID:-${1:-}}"
ZS_CPUS="${ZS_CPUS:-${3:-4}}"
ZS_MEM_MB="${ZS_MEM_MB:-${4:-8192}}"
ZS_TIME_HMS="${ZS_TIME_HMS:-${5:-01:00:00}}"
ZS_QUEUE="${ZS_QUEUE:-${6:-ft_test}}"
TASK_ID="${ZS_JOB_ID:?job id}"
TENANT_ID="${ZS_USER_ID:?user id}"
# analysis.py reads these from its environment. Left unexported they were only
# shell variables, so bwa -t / samtools -@ always saw the default of 1 thread.
export ZS_CPUS ZS_MEM_MB ZS_TIME_HMS ZS_QUEUE ZS_USER_ID ZS_JOB_ID

DATA_DIR="${ZS_SCRATCH_DIR:-${7:-${ZS_SCRATCH_ROOT:-/scratch/zhisheng}/${TENANT_ID}/${TASK_ID}}}"
export ZS_SCRATCH_DIR="$DATA_DIR"
export ZS_REF_ROOT="${ZS_REF_ROOT:-${9:-${TIANHE_REF_ROOT:-/vol8/home/hnyy_lc/zhisheng-test/ref}}}"
export ZS_SPECIES="${ZS_SPECIES:-${10:-}}"
export ZS_GENOME_BUILD="${ZS_GENOME_BUILD:-${11:-}}"

# yhbatch runs a private copy of this file (/tmp/slurmd/job<ID>/slurm_script), so
# BASH_SOURCE no longer points at the install directory that holds env.sh and
# analysis.py. Prefer an explicit override, then a directory that has both
# siblings, then the production install path.
SCRIPT_DIR=""
for candidate in \
  "${TIANHE_PIPELINE_DIR:-}" \
  "$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)" \
  "${TIANHE_PIPELINE_ROOT:-/vol8/home/hnyy_lc/biogenius-agent}/pipelines/tianhe"; do
  if [[ -n "$candidate" && -f "$candidate/env.sh" && -f "$candidate/analysis.py" ]]; then
    SCRIPT_DIR="$candidate"
    break
  fi
done
if [[ -z "$SCRIPT_DIR" ]]; then
  echo "ERROR: cannot locate env.sh/analysis.py (set TIANHE_PIPELINE_DIR)" >&2
  exit 3
fi
OUT_DIR="$DATA_DIR/out"
mkdir -p "$DATA_DIR/in" "$OUT_DIR" "$DATA_DIR/work" "$DATA_DIR/code"
touch "$OUT_DIR/task.log"
exec > >(tee -a "$OUT_DIR/task.log") 2>&1

echo "=== [$(date)] 天河分析 ${TASK_ID} tenant=${TENANT_ID} queue=${ZS_QUEUE} cpus=${ZS_CPUS} ==="
echo "node=$(hostname) arch=$(uname -m) scratch=$DATA_DIR"
# wgs-v1 / wes-v1 read these when the input is FASTQ or BAM. A called VCF
# never invokes them. analysis.py exits non-zero if a required binary or the
# species FASTA/BWA index is missing; it does not write a success REPORT.
#   BWA / BWA_MEM     bwa (classic BWA-MEM). PATH if unset.
#   BWA_MEM2          bwa-mem2. Used when the binary and a MEM2 index both exist.
#   SAMTOOLS          default also checks the center samtools 1.18 prefix.
#   GATK              gatk wrapper (HaplotypeCaller, Mutect2, CreateSequenceDictionary).
#   BCFTOOLS          germline mpileup|call only when GATK is absent and unnamed.
#   ZS_WGS_DRY_RUN=1  write out/stages.tsv and exit 2. No REPORT.md.
#   ZS_VARIANT_MODE   somatic | tumor-normal selects Mutect2 when names do not.
# shellcheck disable=SC1091
source "$SCRIPT_DIR/env.sh"
# conda activate.d hooks (openjdk, gcc, ...) read unset variables, which `set -u` turns into a hard failure.
set +u
tianhe_activate_envs
set -u
LOCAL_LIBS="${TIANHE_LOCAL_LIBS:-/vol8/home/hnyy_lc/zhisheng-test/libs}"
if [[ -d "$LOCAL_LIBS" ]]; then
  export LD_LIBRARY_PATH="${LOCAL_LIBS}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi

if [[ -f "$DATA_DIR/code/genome.json" ]]; then
  echo "--- genome.json ---"
  cat "$DATA_DIR/code/genome.json"
fi

python3 "$SCRIPT_DIR/analysis.py" --data-dir "$DATA_DIR"
echo "=== [$(date)] done ${TASK_ID} ==="
