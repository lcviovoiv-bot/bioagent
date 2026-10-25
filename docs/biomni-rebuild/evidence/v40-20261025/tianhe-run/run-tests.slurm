#!/bin/bash
#SBATCH --job-name=v40_python_tests
#SBATCH --partition=ft_test
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --time=00:10:00
#SBATCH --output=slurm-%j.log
set -u
cd "$SLURM_SUBMIT_DIR" || exit 90
mkdir -p results tmp
export TMPDIR="$PWD/tmp"
export PYTHONDONTWRITEBYTECODE=1
export PATH="$HOME/biomni-e1/mamba-root/envs/r_bio/bin:$PATH"
PY="$HOME/biomni-e1/mamba-root/envs/biomni_e1/bin/python"
status=0
run_check() {
 name="$1"; shift
 timeout 180 "$@" >"results/$name.log" 2>&1
 rc=$?
 echo "$name=$rc" | tee -a results/exit-codes.txt
 if [ "$rc" -ne 0 ]; then status=1; fi
}
echo "hostname=$(hostname) job=$SLURM_JOB_ID"
run_check a1_limits "$PY" -B -m unittest discover -s tests -p test_a1_execution_limits.py -v
run_check rpc "$PY" -B -m unittest discover -s services/biomni-worker -p test_rpc.py -v
run_check airway_harness "$PY" -B -m unittest discover -s tests -p test_airway_scientific_acceptance.py -v
run_check airway_input_probe "$PY" -B scripts/biomni-audit/airway-scientific-acceptance.py --counts "$HOME/t22-smoke/airway-data/counts.csv" --metadata "$HOME/t22-smoke/airway-data/metadata.csv" --out results/airway-input-probe.json
sha256sum manifest.json results/*.log results/*.json > results/hashes.sha256
exit "$status"
