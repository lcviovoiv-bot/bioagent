#!/usr/bin/env bash
#SBATCH --job-name=pr420-auth-fulltest
#SBATCH --partition=ft_test
#SBATCH --nodelist=cn6169
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=2
#SBATCH --mem=8G
#SBATCH --time=00:20:00
#SBATCH --no-requeue
#SBATCH --output=/vol8/home/hnyy_lc/pr420-auth-c663eb4b-verify-20261102/auth-fulltest-%j.out
#SBATCH --error=/vol8/home/hnyy_lc/pr420-auth-c663eb4b-verify-20261102/auth-fulltest-%j.err
set -Eeuo pipefail
umask 077
export LC_ALL=C LANG=C LANGUAGE=C
ROOT=/vol8/home/hnyy_lc/pr420-auth-c663eb4b-verify-20261102
SRC="$ROOT/source/control"
DEPS=/vol8/home/hnyy_lc/control-payment-v2-verify-20261102
GO=/vol8/home/hnyy_lc/opt/go/bin/go
PG="$DEPS/pgsql-env"
MANIFEST="$ROOT/candidate-control-gitblob-manifest.json"
VERIFIER="$ROOT/verify-c663-control.py"
EXPECTED_MANIFEST_SHA256=a9fa91b6b21d0b84ee16608c6463f2b665dc20b47ba03f430b2af70fe974b5db
EXPECTED_VERIFIER_SHA256=09bbe393d7b5fdfb432c2a8d8dd93eedbe32db91173bcae98fd067d56de23fda
JOB="${SLURM_JOB_ID:?SLURM_JOB_ID is required}"
PGDATA="$ROOT/pgdata-fulltest-$JOB"
PGSOCK="$ROOT/socket-fulltest-$JOB"
PGLOG="$ROOT/postgres-fulltest-$JOB.log"
PASSFILE="$ROOT/fulltest-pass-$JOB"
JSON_LOG="$ROOT/go-test-fulltest-$JOB.jsonl"
GO_STDERR_LOG="$ROOT/go-test-fulltest-$JOB.stderr.log"
SUMMARY_LOG="$ROOT/go-test-summary-fulltest-$JOB.txt"
GOMODCACHE="$ROOT/gomodcache-fulltest-$JOB"
GOCACHE="$ROOT/gocache-fulltest-$JOB"
PORT=$((30000 + JOB % 20000))
cleanup_unknown=0

cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  set +e
  if [[ -d "$PGDATA" ]]; then
    if "$PG/bin/pg_ctl" -D "$PGDATA" status >/dev/null 2>&1; then
      printf 'PG_STOP_ATTEMPTED=yes\n'
      "$PG/bin/pg_ctl" -D "$PGDATA" -m fast -w -t 60 stop
      stop_rc=$?
      printf 'PG_STOP_EXIT=%s\n' "$stop_rc"
      [[ $stop_rc -eq 0 ]] || cleanup_unknown=1
    fi
    state=$("$PG/bin/pg_controldata" "$PGDATA" 2>/dev/null | sed -n 's/^Database cluster state:[[:space:]]*//p')
    printf 'PG_CLUSTER_STATE=%s\n' "${state:-unknown}"
    if [[ "$state" == 'shut down' ]]; then
      [[ ! -e "$PGDATA/postmaster.pid" ]] && printf 'POSTMASTER_PID_ABSENT=yes\n' || { printf 'POSTMASTER_PID_ABSENT=no\n'; cleanup_unknown=1; }
    else
      printf 'POSTMASTER_PID_ABSENT=%s\n' "$([[ ! -e "$PGDATA/postmaster.pid" ]] && echo yes || echo no)"
      cleanup_unknown=1
    fi
  else
    printf 'PGDATA_NOT_CREATED=yes\n'
  fi
  if [[ -e "$PASSFILE" ]]; then
    rm -f -- "$PASSFILE"
  fi
  if [[ ! -e "$PASSFILE" ]]; then
    printf 'TEMP_PASSWORD_FILE_REMOVED=yes\n'
  else
    printf 'TEMP_PASSWORD_FILE_REMOVED=no\n'
    cleanup_unknown=1
  fi
  unset DBPASS AUTH_DSN WB4R_DSN PGPASSWORD
  if [[ $cleanup_unknown -eq 0 ]]; then
    printf 'PG_CLEANUP=confirmed\n'
  else
    printf 'PG_CLEANUP=unknown\n'
    [[ $rc -ne 0 ]] || rc=90
  fi
  if [[ -f "$JSON_LOG" ]]; then
    sha256sum "$JSON_LOG" | sed 's/^/RAW_JSON_/'
  if [[ -f "$GO_STDERR_LOG" ]]; then
    sha256sum "$GO_STDERR_LOG" | sed 's/^/GO_STDERR_/'
  fi
  fi
  exit "$rc"
}

export GOMAXPROCS=2 GOTOOLCHAIN=local GOENV=off GOFLAGS=-mod=readonly
export GOPROXY="file://$DEPS/goproxy-cache/download" GOSUMDB=off
export GOMODCACHE GOCACHE
unset DATABASE_URL LISTEN_ADDR PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGOPTIONS PGSSLMODE PGSERVICE PGSERVICEFILE

printf '%s  %s\n' "$EXPECTED_MANIFEST_SHA256" "$MANIFEST" | sha256sum -c -
printf '%s  %s\n' "$EXPECTED_VERIFIER_SHA256" "$VERIFIER" | sha256sum -c -
python3 "$VERIFIER" "$MANIFEST" "$ROOT" "$ROOT/source"
[[ ! -e "$PGDATA" && ! -e "$PGSOCK" && ! -e "$PGLOG" && ! -e "$PASSFILE" && ! -e "$JSON_LOG" && ! -e "$GO_STDERR_LOG" && ! -e "$SUMMARY_LOG" && ! -e "$GOMODCACHE" && ! -e "$GOCACHE" ]] || { echo 'UNIQUE_JOB_PATH_ALREADY_EXISTS'; exit 30; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -m 700 "$PGSOCK" "$GOMODCACHE" "$GOCACHE"
"$GO" version
printf 'HOST=%s GO_TEST_PACKAGES=./internal/auth,./internal/db,./internal/demopolicy,./internal/billing\n' "$(hostname)"
printf 'RESOURCE_LIMIT=cpus-per-task:2 memory:8G time:20min no-requeue\n'
printf 'PRIVATE_PGDATA=%s PRIVATE_CACHE=gocache-fulltest-%s,gomodcache-fulltest-%s PORT=%s\n' "$PGDATA" "$JOB" "$JOB" "$PORT"

DBPASS=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
[[ ${#DBPASS} -eq 48 ]] || { echo 'RANDOM_PASSWORD_GENERATION_FAILED'; exit 31; }
printf '%s\n' "$DBPASS" > "$PASSFILE"
chmod 600 "$PASSFILE"
PGUSER_NAME=pr420_test
AUTH_DB="pr420_auth_$JOB"
WB4R_DB="bioagent_wb4r_$JOB"
"$PG/bin/initdb" -D "$PGDATA" --username="$PGUSER_NAME" --pwfile="$PASSFILE" --auth-local=trust --auth-host=scram-sha-256 --locale=C --encoding=UTF8
"$PG/bin/pg_ctl" -D "$PGDATA" -l "$PGLOG" -o "-h 127.0.0.1 -p $PORT -k $PGSOCK" -w -t 45 start
export PGPASSWORD="$DBPASS"
"$PG/bin/createdb" --host=127.0.0.1 --port="$PORT" --username="$PGUSER_NAME" --owner="$PGUSER_NAME" "$AUTH_DB"
"$PG/bin/createdb" --host=127.0.0.1 --port="$PORT" --username="$PGUSER_NAME" --owner="$PGUSER_NAME" "$WB4R_DB"
AUTH_DSN="postgres://$PGUSER_NAME:$DBPASS@127.0.0.1:$PORT/$AUTH_DB?sslmode=disable"
WB4R_DSN="postgres://$PGUSER_NAME:$DBPASS@127.0.0.1:$PORT/$WB4R_DB?sslmode=disable"
export BIOGENIUS_GO_TEST_DATABASE_URL="$AUTH_DSN"
export WB4R_TEST_DATABASE_URL="$WB4R_DSN"
# The Go packages receive only the two explicit loopback throwaway DSNs above.
export PGPASSWORD="$DBPASS"
AUTH_TARGET=$("$PG/bin/psql" -h 127.0.0.1 -p "$PORT" -U "$PGUSER_NAME" -d "$AUTH_DB" -XAtqc "SELECT current_database() || '|' || host(inet_server_addr())")
WB4R_TARGET=$("$PG/bin/psql" -h 127.0.0.1 -p "$PORT" -U "$PGUSER_NAME" -d "$WB4R_DB" -XAtqc "SELECT current_database() || '|' || host(inet_server_addr())")
unset PGPASSWORD DBPASS
printf 'AUTH_TEST_TARGET=%s\nWB4R_TEST_TARGET=%s\n' "$AUTH_TARGET" "$WB4R_TARGET"
[[ "$AUTH_TARGET" == "$AUTH_DB|127.0.0.1" && "$WB4R_TARGET" == "$WB4R_DB|127.0.0.1" ]] || { echo 'DATABASE_TARGET_GUARD_FAILED'; exit 32; }

set +e
(
  cd "$SRC"
  "$GO" test -json -count=1 -p=1 -mod=readonly ./internal/auth ./internal/db ./internal/demopolicy ./internal/billing
) 2> "$GO_STDERR_LOG" | tee "$JSON_LOG"
pipeline_status=("${PIPESTATUS[@]}")
set -e
GO_TEST_EXIT=${pipeline_status[0]:-99}
TEE_EXIT=${pipeline_status[1]:-99}
printf 'GO_TEST_EXIT=%s\nTEE_EXIT=%s\n' "$GO_TEST_EXIT" "$TEE_EXIT"

set +e
python3 - "$JSON_LOG" <<'PY' | tee "$SUMMARY_LOG"
import json, pathlib, sys
path = pathlib.Path(sys.argv[1])
counts = {k: 0 for k in ('pass', 'fail', 'skip')}
case_counts = {}
packages = {}
no_test_files = set()
malformed = 0
for raw in path.read_text(encoding='utf-8', errors='replace').splitlines():
    try:
        event = json.loads(raw)
    except Exception:
        malformed += 1
        continue
    package = event.get('Package', '')
    action = event.get('Action', '')
    test_name = event.get('Test', '')
    if package and action in ('pass', 'fail', 'skip') and not test_name:
        summary = packages.setdefault(package, {})
        summary[action] = summary.get(action, 0) + 1
    if test_name and action in counts:
        counts[action] += 1
        per_package = case_counts.setdefault(package, {k: 0 for k in counts})
        per_package[action] += 1
    if action == 'output' and 'no test files' in event.get('Output', '').lower():
        no_test_files.add(package or '<unknown>')
required_suffixes = ('/internal/auth', '/internal/demopolicy', '/internal/billing')
gates = {}
for suffix in required_suffixes:
    matches = sorted({p for p in set(case_counts) | set(packages) if p.endswith(suffix)})
    if len(matches) != 1:
        gates[suffix] = 'FAIL:package_count={}'.format(len(matches))
        continue
    package = matches[0]
    passed = case_counts.get(package, {}).get('pass', 0)
    failed = case_counts.get(package, {}).get('fail', 0)
    skipped = case_counts.get(package, {}).get('skip', 0)
    terminal_pass = packages.get(package, {}).get('pass', 0)
    gates[suffix] = 'PASS:cases_pass={},cases_fail={},cases_skip={},package_pass={}'.format(passed, failed, skipped, terminal_pass) if passed > 0 and failed == 0 and skipped == 0 and terminal_pass > 0 else 'FAIL:cases_pass={},cases_fail={},cases_skip={},package_pass={}'.format(passed, failed, skipped, terminal_pass)
db_no_tests = any(p.endswith('/internal/db') for p in no_test_files)
requirements_ok = all(v.startswith('PASS:') for v in gates.values()) and db_no_tests and counts['fail'] == 0 and counts['skip'] == 0 and malformed == 0
print('TEST_CASE_PASS={}'.format(counts['pass']))
print('TEST_CASE_FAIL={}'.format(counts['fail']))
print('TEST_CASE_SKIP={}'.format(counts['skip']))
print('TEST_CASE_TOTAL={}'.format(sum(counts.values())))
print('PACKAGE_CASE_SUMMARIES={}'.format(json.dumps(case_counts, sort_keys=True)))
print('PACKAGE_SUMMARIES={}'.format(json.dumps(packages, sort_keys=True)))
print('PACKAGE_NO_TEST_FILES_COUNT={}'.format(len(no_test_files)))
print('PACKAGE_NO_TEST_FILES={}'.format(','.join(sorted(no_test_files))))
print('DB_NO_TEST_FILES_GATE={}'.format('PASS' if db_no_tests else 'FAIL'))
print('REQUIRED_PACKAGE_GATES={}'.format(json.dumps(gates, sort_keys=True)))
print('JSON_PARSE_ERRORS={}'.format(malformed))
print('TEST_ACCEPTANCE={}'.format('PASS' if requirements_ok else 'FAIL'))
if not requirements_ok:
    sys.exit(2)
PY
PARSER_EXIT=$?
set -e
printf 'TEST_SUMMARY_PARSER_EXIT=%s\n' "$PARSER_EXIT"
if [[ $GO_TEST_EXIT -eq 0 && $TEE_EXIT -eq 0 && $PARSER_EXIT -eq 0 ]]; then
  printf 'AUTH_DB_DEMOPOLICY_BILLING_RESULT=PASS\n'
else
  printf 'AUTH_DB_DEMOPOLICY_BILLING_RESULT=FAIL\n'
fi
[[ $GO_TEST_EXIT -eq 0 && $TEE_EXIT -eq 0 && $PARSER_EXIT -eq 0 ]] || exit 1