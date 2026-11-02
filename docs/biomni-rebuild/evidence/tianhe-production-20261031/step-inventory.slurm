#!/bin/bash
#SBATCH --job-name=a1-real-step-inventory
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=256M
#SBATCH --time=00:02:00
#SBATCH --output=a1-real-step-%j.log
set -eu
umask 077
srun --mpi=none --ntasks=1 "$HOME/biomni-e1/mamba-root/envs/biomni_e1/bin/python" -B "$HOME/a1-prod-20261031/step-inventory.py"
