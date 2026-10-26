#!/bin/bash
#SBATCH --partition=ft_test
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=4G
#SBATCH --time=00:15:00
#SBATCH --job-name=biomni-py-ci
#SBATCH --output=/vol8/home/hnyy_lc/biomni-local-ci-61c18b4eb64f276f55aeaa222caa9100c0a03ea12221648ea7345f4f54c30781-attempt2/results/slurm-%j.out
#SBATCH --error=/vol8/home/hnyy_lc/biomni-local-ci-61c18b4eb64f276f55aeaa222caa9100c0a03ea12221648ea7345f4f54c30781-attempt2/results/slurm-%j.err
set -euo pipefail

ROOT='/vol8/home/hnyy_lc/biomni-local-ci-61c18b4eb64f276f55aeaa222caa9100c0a03ea12221648ea7345f4f54c30781-attempt2'
PY='/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/biomni_e1/bin/python'
export PYTHONDONTWRITEBYTECODE=1
export OPENBLAS_NUM_THREADS=1
export OMP_NUM_THREADS=1

cd "$ROOT/source"
"$PY" --version
"$PY" -B "$ROOT/tianhe-python-ci-runner.py" \
  --source-commit 'snapshot:61c18b4eb64f276f55aeaa222caa9100c0a03ea12221648ea7345f4f54c30781' \
  --archive-sha256 '61c18b4eb64f276f55aeaa222caa9100c0a03ea12221648ea7345f4f54c30781' \
  --results "$ROOT/results"
