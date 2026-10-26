#!/bin/bash
#SBATCH --partition=ft_test
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=4G
#SBATCH --time=00:15:00
#SBATCH --job-name=biomni-py-ci
#SBATCH --output=/vol8/home/hnyy_lc/biomni-local-ci-a9216894555c53ac4a2b3c4e7a46fbd099ae5b32986fa6b6d5aafbc92ba8d977/results/slurm-%j.out
#SBATCH --error=/vol8/home/hnyy_lc/biomni-local-ci-a9216894555c53ac4a2b3c4e7a46fbd099ae5b32986fa6b6d5aafbc92ba8d977/results/slurm-%j.err
set -euo pipefail

ROOT='/vol8/home/hnyy_lc/biomni-local-ci-a9216894555c53ac4a2b3c4e7a46fbd099ae5b32986fa6b6d5aafbc92ba8d977'
PY='/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/biomni_e1/bin/python'
export PYTHONDONTWRITEBYTECODE=1
export OPENBLAS_NUM_THREADS=1
export OMP_NUM_THREADS=1

cd "$ROOT/source"
"$PY" --version
"$PY" -B "$ROOT/tianhe-python-ci-runner.py" \
  --source-commit 'snapshot:a9216894555c53ac4a2b3c4e7a46fbd099ae5b32986fa6b6d5aafbc92ba8d977' \
  --archive-sha256 'a9216894555c53ac4a2b3c4e7a46fbd099ae5b32986fa6b6d5aafbc92ba8d977' \
  --sdk-harness "$ROOT/tianhe-sdk-ledger-e2e.py" \
  --results "$ROOT/results"
