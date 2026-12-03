#!/bin/bash
# Start the Biomni HPC agent on a Changsha Tianhe login node.
# This script is meant to be run on the HPC side, not on the cloud server.
set -euo pipefail

# --- cloud endpoint (change to the public URL of your Biomni deployment) ---
export BIOMNI_CLOUD_URL="${BIOMNI_CLOUD_URL:-https://biomni.example.com}"

# --- agent identity (must match BIOMNI_AGENT_ID / BIOMNI_AGENT_TOKEN in cloud .env) ---
export BIOMNI_AGENT_ID="${BIOMNI_AGENT_ID:-tianhe-main}"
export BIOMNI_AGENT_TOKEN="${BIOMNI_AGENT_TOKEN:?set agent token}"

# --- capabilities ---
export BIOMNI_AGENT_PIPELINES="${BIOMNI_AGENT_PIPELINES:-bulk-rnaseq-fastq-v1}"
export BIOMNI_ALLOWED_QUEUES="${BIOMNI_ALLOWED_QUEUES:-ft_test,mt_test}"

# --- resource caps ---
export BIOMNI_MAX_CPUS="${BIOMNI_MAX_CPUS:-8}"
export BIOMNI_MAX_MEM_MB="${BIOMNI_MAX_MEM_MB:-20000}"
export BIOMNI_MAX_TIME_SEC="${BIOMNI_MAX_TIME_SEC:-86400}"
export BIOMNI_AGENT_MAX_JOBS="${BIOMNI_AGENT_MAX_JOBS:-1}"
export BIOMNI_AGENT_POLL_SECONDS="${BIOMNI_AGENT_POLL_SECONDS:-10}"

# --- paths ---
export BIOMNI_SCRATCH_ROOT="${BIOMNI_SCRATCH_ROOT:-/scratch/zhisheng}"
export BIOMNI_ALLOWED_INPUT_ROOTS="${BIOMNI_ALLOWED_INPUT_ROOTS:-/data,/scratch}"
export BIOMNI_SCRIPT_BULK_RNASEQ_FASTQ_V1="${BIOMNI_SCRIPT_BULK_RNASEQ_FASTQ_V1:-/opt/biomni/pipelines/submit_rna_seq.yhbatch.sh}"
# Heavy SKUs that share run_task.sh (stage 1 matrices, plus chipseq / atac / mirna / methylation tables).
# Claimed only when added to BIOMNI_AGENT_PIPELINES. Human WGS/WES stay off this map.
export BIOMNI_SCRIPT_RUN_TASK="${BIOMNI_SCRIPT_RUN_TASK:-${TIANHE_PIPELINE_ROOT:-/vol8/home/hnyy_lc/biomni-agent}/pipelines/tianhe/run_task.sh}"

# --- scheduler commands (Tianhe uses yhbatch/yhqueue/yhacct) ---
export BIOMNI_YHBATCH="${BIOMNI_YHBATCH:-yhbatch}"
export BIOMNI_YHQUEUE="${BIOMNI_YHQUEUE:-yhqueue}"
export BIOMNI_YHACCT="${BIOMNI_YHACCT:-yhacct}"

# --- dry-run toggle (set to 1 for cloud/agent handshake testing without real yhbatch) ---
export BIOMNI_AGENT_DRY_RUN="${BIOMNI_AGENT_DRY_RUN:-0}"

# --- result delivery (must match cloud BIOMNI_AGENT_DIRECT_UPLOAD_MAX_BYTES) ---
export BIOMNI_AGENT_DIRECT_UPLOAD_MAX_BYTES="${BIOMNI_AGENT_DIRECT_UPLOAD_MAX_BYTES:-8388608}"
if [[ -n "${BIOMNI_SHARED_ARTIFACT_ROOT:-}" ]]; then
  export BIOMNI_SHARED_ARTIFACT_ROOT
fi
if [[ -n "${BIOMNI_AGENT_STATE_DIR:-}" ]]; then
  export BIOMNI_AGENT_STATE_DIR
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec python3 "${SCRIPT_DIR}/biomni_hpc_agent.py"
