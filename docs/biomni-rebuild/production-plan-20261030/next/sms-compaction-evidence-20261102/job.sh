#!/bin/bash
#SBATCH --partition=ft_test
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=4
#SBATCH --mem=24G
#SBATCH --time=00:40:00
#SBATCH --job-name=sms-comp-1102
set -euo pipefail
umask 077
ROOT=/vol8/home/hnyy_lc/sms-compaction-verify-20261102-r1
BASE=/vol8/home/hnyy_lc/llm-phase2-20261030-a6eec6e3-run2
cd "$ROOT"
(cd "$BASE" && sha256sum -c SHA256SUMS)
sha256sum -c INPUT-SHA256SUMS
mkdir -p source results engines
tar -xf "$BASE/source-3cd76d22.tar" -C source
tar -xf "$BASE/overlay-a6eec6e3.tar" -C source
tar -xf overlay-pr401-pr402.tar -C source
python3 verify-composition.py
tar -xzf "$BASE/npm-offline-cache.tgz"
gzip -dc "$BASE/libquery_engine-linux-arm64-openssl-1.1.x.so.node.gz" > engines/libquery_engine-linux-arm64-openssl-1.1.x.so.node
gzip -dc "$BASE/schema-engine-linux-arm64-openssl-1.1.x.gz" > engines/schema-engine-linux-arm64-openssl-1.1.x
chmod u+x engines/schema-engine-linux-arm64-openssl-1.1.x
/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/biomni_e1/bin/python -B run-validation.py