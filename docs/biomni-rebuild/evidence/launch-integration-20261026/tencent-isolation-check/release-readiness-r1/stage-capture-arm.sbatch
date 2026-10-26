#!/usr/bin/env bash
#SBATCH --job-name=airway-stage-arm
#SBATCH --partition=ft_test
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=4G
#SBATCH --time=00:15:00
#SBATCH --output=/vol8/home/hnyy_lc/airway-stage-capture-arm-82421cab7fb3700c632d/slurm-%j.out
#SBATCH --error=/vol8/home/hnyy_lc/airway-stage-capture-arm-82421cab7fb3700c632d/slurm-%j.err
set -euo pipefail
RUN_ROOT='/vol8/home/hnyy_lc/airway-stage-capture-arm-82421cab7fb3700c632d'
export RUN_ROOT
SOURCE_ROOT='/vol8/home/hnyy_lc/v48-airway-provenance-20261026'
RROOT='/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/r_bio'
SCRIPT="$SOURCE_ROOT/airway-baseline-v2.R"
COUNTS="$SOURCE_ROOT/export-contract/counts.tsv"
META="$SOURCE_ROOT/export-contract/metadata.tsv"
ARM_BASELINE="$SOURCE_ROOT/baseline-v2/airway_baseline_results.tsv"
WRAPPER="$RUN_ROOT/stage-capture-wrapper.R"
OUT="$RUN_ROOT/result"
mkdir -m 700 "$OUT"
verify_sha() {
  local expected="$1" path="$2" actual
  actual=$(sha256sum "$path" | awk '{print $1}')
  if [[ "$actual" != "$expected" ]]; then
    printf 'sha256 mismatch: %s expected=%s actual=%s\n' "$path" "$expected" "$actual" >&2
    exit 20
  fi
}
verify_sha 49555a5882d27bde961c9e42ef6ffadc10828501a30c066c77ec72d617d054cc "$SCRIPT"
verify_sha 407b9f8dfe619580b3b0bbaa0464aad7943e10deff4bae0e57c8a42f63ba5bb6 "$COUNTS"
verify_sha c6fa1a18ae2a9686754775b4fcb0f0029f74f4fed2252bb15536515dbc123ecd "$META"
verify_sha 4a4a3abb98ad227470131a3c627b6d284556cc6671d74fc382d87b1dc1af3b27 "$ARM_BASELINE"
verify_sha ecd564ce3b6fd5edf96fa22c18a4ec5847477d397878dc2e3813915de3b25bb7 "$WRAPPER"
test -x "$RROOT/bin/Rscript"
locale -a | grep -ixE 'C\.UTF-8|C\.utf8' >/dev/null
export R_HOME="$RROOT/lib/R"
export LC_ALL=C.UTF-8 LANG=C.UTF-8 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1
export BIOMNI_BASELINE_SCRIPT="$SCRIPT"
export WRAPPER_PATH="$WRAPPER"
locale > "$RUN_ROOT/effective-locale.txt"
printf 'LC_ALL=%s\nLANG=%s\nOMP_NUM_THREADS=%s\nOPENBLAS_NUM_THREADS=%s\nMKL_NUM_THREADS=%s\nR_HOME=%s\nBIOMNI_BASELINE_SCRIPT_SHA256=%s\nWRAPPER_SHA256=%s\n' \
  "$LC_ALL" "$LANG" "$OMP_NUM_THREADS" "$OPENBLAS_NUM_THREADS" "$MKL_NUM_THREADS" "$R_HOME" \
  49555a5882d27bde961c9e42ef6ffadc10828501a30c066c77ec72d617d054cc \
  ecd564ce3b6fd5edf96fa22c18a4ec5847477d397878dc2e3813915de3b25bb7 > "$RUN_ROOT/requested-env.txt"
sha256sum "$SCRIPT" "$COUNTS" "$META" "$ARM_BASELINE" "$WRAPPER" > "$RUN_ROOT/input-source-sha256.before.txt"
"$RROOT/bin/Rscript" --vanilla -e 'stopifnot(as.character(getRversion()) == "4.5.3", as.character(packageVersion("DESeq2")) == "1.50.2", as.character(packageVersion("apeglm")) == "1.32.0"); invisible(parse(file=Sys.getenv("WRAPPER_PATH"))); writeLines(capture.output(sessionInfo()), file.path(Sys.getenv("RUN_ROOT"), "preflight-session-info.txt"))' > "$RUN_ROOT/wrapper-static-parse.log" 2>&1
"$RROOT/bin/Rscript" --vanilla "$WRAPPER" --counts "$COUNTS" --metadata "$META" --outdir "$OUT" > "$RUN_ROOT/stage-analysis.log" 2>&1
verify_sha 49555a5882d27bde961c9e42ef6ffadc10828501a30c066c77ec72d617d054cc "$SCRIPT"
verify_sha 407b9f8dfe619580b3b0bbaa0464aad7943e10deff4bae0e57c8a42f63ba5bb6 "$COUNTS"
verify_sha c6fa1a18ae2a9686754775b4fcb0f0029f74f4fed2252bb15536515dbc123ecd "$META"
verify_sha 4a4a3abb98ad227470131a3c627b6d284556cc6671d74fc382d87b1dc1af3b27 "$ARM_BASELINE"
verify_sha ecd564ce3b6fd5edf96fa22c18a4ec5847477d397878dc2e3813915de3b25bb7 "$WRAPPER"
test -s "$OUT/airway_baseline_results.tsv"
test -s "$OUT/diagnostic-size-factors.tsv"
test -s "$OUT/diagnostic-dispersions.tsv"
test -s "$OUT/diagnostic-wald-coefficients.tsv"
test -s "$OUT/diagnostic-wald-coefficient-se.tsv"
test -s "$OUT/diagnostic-wald-results.tsv"
test -s "$OUT/diagnostic-apeglm-results.tsv"
grep -q '^rows=63677$' "$OUT/diagnostic-stage-index.txt"
grep -q '^coefficient_columns=.' "$OUT/diagnostic-stage-index.txt"
printf 'slurm_job_id=%s\nslurm_partition=%s\nslurm_cpus_per_task=%s\nslurm_mem_per_node=%s\nslurm_nodes=%s\n' \
  "$SLURM_JOB_ID" "${SLURM_JOB_PARTITION:-unknown}" "${SLURM_CPUS_PER_TASK:-unknown}" "${SLURM_MEM_PER_NODE:-unknown}" "${SLURM_JOB_NODELIST:-unknown}" > "$RUN_ROOT/job-allocation.txt"
sha256sum "$OUT"/* | sort -k2 > "$RUN_ROOT/output-sha256.txt"
python3 - "$RUN_ROOT" "$SOURCE_ROOT" "$OUT" <<'PY' > "$RUN_ROOT/stage-receipt.json"
import hashlib, json, pathlib, sys
run, source, out = map(pathlib.Path, sys.argv[1:])
def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()
files = {
    'baselineScript': source / 'airway-baseline-v2.R',
    'counts': source / 'export-contract/counts.tsv',
    'metadata': source / 'export-contract/metadata.tsv',
    'originalArmResults': source / 'baseline-v2/airway_baseline_results.tsv',
    'stageWrapper': run / 'stage-capture-wrapper.R',
}
outputs = {p.name: sha(p) for p in sorted(out.iterdir()) if p.is_file()}
receipt = {
  'scope': 'ARM stage capture using unchanged frozen airway baseline; no model calls',
  'experimentId': '82421cab7fb3700c632d',
  'slurmJobId': __import__('os').environ.get('SLURM_JOB_ID'),
  'sourceSha256': {name: sha(path) for name, path in files.items()},
  'outputSha256': outputs,
  'allocation': {k: __import__('os').environ.get(k) for k in ['SLURM_JOB_PARTITION','SLURM_CPUS_PER_TASK','SLURM_MEM_PER_NODE','SLURM_JOB_NODELIST']},
  'environment': (run / 'requested-env.txt').read_text(),
  'locale': (run / 'effective-locale.txt').read_text(),
  'runtimeSessionInfo': (out / 'diagnostic-session-info.txt').read_text(),
  'stageIndex': (out / 'diagnostic-stage-index.txt').read_text(),
  'thresholdsChanged': False,
  'modelCalled': False,
  'status': 'passed',
}
print(json.dumps(receipt, indent=2))
PY
printf 'stage_capture_status=passed\nslurm_job_id=%s\n' "$SLURM_JOB_ID"

