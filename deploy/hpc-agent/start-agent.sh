#!/bin/bash
# Start the BioGenius HPC agent on a Changsha Tianhe login node.
# This script is meant to be run on the HPC side, not on the cloud server.
set -euo pipefail

# --- cloud endpoint (change to the public URL of your BioGenius deployment) ---
export BIOGENIUS_CLOUD_URL="${BIOGENIUS_CLOUD_URL:-https://biogenius.example.com}"

# --- agent identity (must match BIOGENIUS_AGENT_ID / BIOGENIUS_AGENT_TOKEN in cloud .env) ---
export BIOGENIUS_AGENT_ID="${BIOGENIUS_AGENT_ID:-tianhe-main}"
export BIOGENIUS_AGENT_TOKEN="${BIOGENIUS_AGENT_TOKEN:?set agent token}"

# --- capabilities ---
export BIOGENIUS_AGENT_PIPELINES="${BIOGENIUS_AGENT_PIPELINES:-bulk-rnaseq-fastq-v1}"
export BIOGENIUS_ALLOWED_QUEUES="${BIOGENIUS_ALLOWED_QUEUES:-ft_test,mt_test}"

# --- resource caps ---
export BIOGENIUS_MAX_CPUS="${BIOGENIUS_MAX_CPUS:-8}"
export BIOGENIUS_MAX_MEM_MB="${BIOGENIUS_MAX_MEM_MB:-20000}"
export BIOGENIUS_MAX_TIME_SEC="${BIOGENIUS_MAX_TIME_SEC:-86400}"
export BIOGENIUS_AGENT_MAX_JOBS="${BIOGENIUS_AGENT_MAX_JOBS:-1}"
export BIOGENIUS_AGENT_POLL_SECONDS="${BIOGENIUS_AGENT_POLL_SECONDS:-10}"

# --- paths ---
export BIOGENIUS_SCRATCH_ROOT="${BIOGENIUS_SCRATCH_ROOT:-/scratch/zhisheng}"
export BIOGENIUS_ALLOWED_INPUT_ROOTS="${BIOGENIUS_ALLOWED_INPUT_ROOTS:-/data,/scratch}"
export BIOGENIUS_SCRIPT_BULK_RNASEQ_FASTQ_V1="${BIOGENIUS_SCRIPT_BULK_RNASEQ_FASTQ_V1:-/opt/biogenius/pipelines/submit_rna_seq.yhbatch.sh}"
# Heavy SKUs that share run_task.sh (stage 1 matrices, plus chipseq / atac / mirna / methylation tables).
# Claimed only when added to BIOGENIUS_AGENT_PIPELINES. Human WGS/WES stay off this map.
export BIOGENIUS_SCRIPT_RUN_TASK="${BIOGENIUS_SCRIPT_RUN_TASK:-${TIANHE_PIPELINE_ROOT:-/vol8/home/hnyy_lc/biogenius-agent}/pipelines/tianhe/run_task.sh}"

# --- scheduler commands (Tianhe uses yhbatch/yhqueue/yhacct) ---
export BIOGENIUS_YHBATCH="${BIOGENIUS_YHBATCH:-yhbatch}"
export BIOGENIUS_YHQUEUE="${BIOGENIUS_YHQUEUE:-yhqueue}"
export BIOGENIUS_YHACCT="${BIOGENIUS_YHACCT:-yhacct}"

# --- dry-run toggle (set to 1 for cloud/agent handshake testing without real yhbatch) ---
export BIOGENIUS_AGENT_DRY_RUN="${BIOGENIUS_AGENT_DRY_RUN:-0}"

# --- result delivery (must match cloud BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES) ---
export BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES="${BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES:-8388608}"
if [[ -n "${BIOGENIUS_SHARED_ARTIFACT_ROOT:-}" ]]; then
  export BIOGENIUS_SHARED_ARTIFACT_ROOT
fi
if [[ -n "${BIOGENIUS_AGENT_STATE_DIR:-}" ]]; then
  export BIOGENIUS_AGENT_STATE_DIR
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec python3 "${SCRIPT_DIR}/biogenius_hpc_agent.py"
