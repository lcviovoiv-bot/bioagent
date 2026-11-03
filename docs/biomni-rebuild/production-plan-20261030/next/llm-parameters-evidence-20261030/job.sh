#!/bin/bash
#SBATCH --partition=ft_test
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=4
#SBATCH --mem=24G
#SBATCH --time=00:20:00
#SBATCH --job-name=bg-llm-6cb9d0a1
set -euo pipefail
umask 077
cd "${SLURM_SUBMIT_DIR:?}"
mkdir -p source results engines
sha256sum -c SHA256SUMS
tar -xzf source-e81d1a21.tar.gz -C source
tar -xzf overlay-0ae087a7.tar.gz -C source
tar -xzf overlay.tar.gz -C source
tar -xzf npm-offline-cache.tgz
gzip -dc libquery_engine-linux-arm64-openssl-1.1.x.so.node.gz > engines/libquery_engine-linux-arm64-openssl-1.1.x.so.node
gzip -dc schema-engine-linux-arm64-openssl-1.1.x.gz > engines/schema-engine-linux-arm64-openssl-1.1.x
chmod u+x engines/schema-engine-linux-arm64-openssl-1.1.x
/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/biomni_e1/bin/python -B run-validation.py
