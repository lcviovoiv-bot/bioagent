#!/usr/bin/env bash
#SBATCH --partition=ft_test
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=2
#SBATCH --mem=4G
#SBATCH --time=00:20:00
#SBATCH --no-requeue
#SBATCH --output=cny-refund-%j.log

# Prepared for a single explicitly coordinated test job. No submission here.
set -Eeuo pipefail
if [[ ${CNY_REFUND_WORKER:-0} != 1 ]]; then
  CNY_REFUND_ENTRY_MONO=$(python3 -I -c 'import time; print(time.monotonic())')
  export CNY_REFUND_ENTRY_MONO
fi
umask 077
export LC_ALL=C
job=${SLURM_JOB_ID:-}
[[ "$job" =~ ^[0-9]+$ ]] || { echo 'invalid job id' >&2; exit 2; }
[[ ${SLURM_RESTART_COUNT:-0} == 0 ]] || { echo 'requeued execution refused' >&2; exit 2; }
[[ $(uname -m) == aarch64 ]] || { echo 'expected aarch64 compute node' >&2; exit 2; }
[[ $(id -u) != 0 ]] || { echo 'postgres requires unprivileged user' >&2; exit 2; }
root=$(realpath -e -- "${SLURM_SUBMIT_DIR:?}")
[[ "$root" = /* && "$root" != / ]] || exit 2
cd -- "$root"
expected=${CNY_REFUND_MANIFEST_SHA256:-}
[[ "$expected" =~ ^[0-9a-f]{64}$ ]] || { echo 'expected manifest SHA required' >&2; exit 2; }
[[ $(sha256sum SOURCES.sha256 | cut -d' ' -f1) == "$expected" ]] || { echo 'source manifest mismatch' >&2; exit 2; }
# Exactly the independently reviewed files; do not let a manifest address other paths.
python3 -I - <<'PY'
import pathlib,re,sys
expected={'go.mod','go.sum','schema/cny_refund_candidate.sql','refundcore/refund.go','refundcore/refund_test.go','refundcore/postgres_integration_test.go','scripts/tianhe-refund-go-pg.sbatch','scripts/refund-supervisor.py'}
seen=set()
for line in pathlib.Path('SOURCES.sha256').read_text(encoding='ascii').splitlines():
    m=re.fullmatch(r'([0-9a-f]{64})  ([A-Za-z0-9_./-]+)',line)
    if not m or m.group(2) not in expected or m.group(2) in seen: sys.exit(2)
    p=pathlib.Path(m.group(2))
    if p.is_symlink() or not p.is_file() or pathlib.Path.cwd() not in p.resolve().parents: sys.exit(2)
    seen.add(m.group(2))
if seen!=expected: sys.exit(2)
PY
sha256sum --check --strict --quiet SOURCES.sha256
if [[ ${CNY_REFUND_WORKER:-0} != 1 ]]; then
  exec python3 -I "$root/scripts/refund-supervisor.py" "$root/scripts/tianhe-refund-go-pg.sbatch" "$job"
fi
go_bin=$(realpath -e -- "${CNY_REFUND_GO_BIN:?}")
pg_bin=$(realpath -e -- "${CNY_REFUND_PG_BIN:?}")
modcache=$(realpath -e -- "${CNY_REFUND_GOMODCACHE:?}")
[[ -x "$go_bin" && -d "$pg_bin" && -d "$modcache" ]] || exit 2
for tool in initdb pg_ctl postgres createdb psql; do [[ -x "$pg_bin/$tool" ]] || exit 2; done
for spec in "GO:$go_bin" "INITDB:$pg_bin/initdb" "PGCTL:$pg_bin/pg_ctl" "POSTGRES:$pg_bin/postgres" "CREATEDB:$pg_bin/createdb" "PSQL:$pg_bin/psql"; do
  name=${spec%%:*}; file=${spec#*:}; var="CNY_REFUND_${name}_SHA256"; value=${!var:-}
  [[ "$value" =~ ^[0-9a-f]{64}$ && $(sha256sum "$file" | cut -d' ' -f1) == "$value" ]] || { echo "tool digest mismatch: $name" >&2; exit 2; }
done
tmp_root=$(realpath -e -- "${SLURM_TMPDIR:-/tmp}")
[[ "$tmp_root" = /* && "$tmp_root" != / ]] || exit 2
work=$(mktemp -d "$tmp_root/cny-refund-${job}.XXXXXXXX")
[[ ! -L "$work" && $(realpath -e -- "$work") == "$work" && $(dirname -- "$work") == "$tmp_root" && $(stat -c %u "$work") == $(id -u) ]] || exit 2
pgdata="$work/pgdata"
started=0
start_attempted=0
postmaster_pid=''
test_status=not_run
cleanup() {
  rc=$?
  trap - EXIT TERM INT
  clean=true
  if [[ "$start_attempted" == 1 && "$started" == 0 ]]; then
    # A failed/interrupted start may still have launched a server. Try to stop
    # it, but retain the directory and report cleanup as unverified.
    if env -i PATH="$pg_bin:/usr/bin:/bin" HOME="$work/home" LC_ALL=C "$pg_bin/pg_ctl" -D "$pgdata" status >/dev/null 2>&1; then env -i PATH="$pg_bin:/usr/bin:/bin" HOME="$work/home" LC_ALL=C "$pg_bin/pg_ctl" -D "$pgdata" -m fast -t 30 -w stop >/dev/null 2>&1 || true; fi
    clean=false
  elif [[ "$started" == 1 ]]; then
    env -i PATH="$pg_bin:/usr/bin:/bin" HOME="$work/home" LC_ALL=C "$pg_bin/pg_ctl" -D "$pgdata" -m fast -t 30 -w stop >/dev/null 2>&1 || clean=false
    if env -i PATH="$pg_bin:/usr/bin:/bin" HOME="$work/home" LC_ALL=C "$pg_bin/pg_ctl" -D "$pgdata" status >/dev/null 2>&1; then clean=false; fi
    if [[ ! "$postmaster_pid" =~ ^[0-9]+$ ]]; then clean=false
    elif kill -0 "$postmaster_pid" 2>/dev/null; then
      # A stopped postmaster can remain a zombie until the subreaper collects it.
      python3 -I - "$postmaster_pid" <<'PYSTATE' || clean=false
import os,pathlib,sys,time
pid=int(sys.argv[1]); deadline=time.monotonic()+10
while True:
    try:
        os.kill(pid,0)
    except ProcessLookupError:sys.exit(0)
    except OSError:sys.exit(1)
    try:
        stat=pathlib.Path('/proc',str(pid),'stat').read_text()
        if stat[stat.rfind(')')+2:].split()[0]=='Z':sys.exit(0)
    except (OSError,IndexError):
        # Recheck disappearance instead of assuming a transient read proves it.
        try:os.kill(pid,0)
        except ProcessLookupError:sys.exit(0)
        except OSError:pass
        sys.exit(1)
    if time.monotonic()>=deadline:sys.exit(1)
    time.sleep(.1)
PYSTATE
    fi
  fi
  [[ ! -e "$pgdata/postmaster.pid" ]] || clean=false
  if [[ -n "${port:-}" && -S "$work/socket/.s.PGSQL.$port" ]]; then clean=false; fi
  if [[ "$clean" == true ]]; then
    if [[ ! -L "$work" && -d "$work" && $(realpath -e -- "$work") == "$work" && $(dirname -- "$work") == "$tmp_root" && $(basename -- "$work") == cny-refund-"$job".* && $(stat -c %u "$work") == $(id -u) ]]; then
      rm -rf -- "$work" || clean=false
      [[ ! -e "$work" ]] || clean=false
    else clean=false; fi
  fi
  result="$root/cny-refund-result-${job}.json"
  if [[ -e "$result" || -L "$result" ]]; then clean=false; else
    (set -C; printf '{"jobId":"%s","test":"%s","cleanup":%s,"exit":%d}\n' "$job" "$test_status" "$clean" "$rc" > "$result") || clean=false
  fi
  if [[ "$clean" != true || "$rc" != 0 || "$test_status" != passed ]]; then exit 1; fi
  exit 0
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
mkdir -- "$work/home" "$work/tmp" "$work/gocache" "$work/socket" "$work/source"
# Compile only copied reviewed files, never the potentially mutable submit
# directory or an inherited parent go.work.
mkdir -- "$work/source/schema" "$work/source/refundcore" "$work/source/scripts"
for file in go.mod go.sum schema/cny_refund_candidate.sql refundcore/refund.go refundcore/refund_test.go refundcore/postgres_integration_test.go scripts/tianhe-refund-go-pg.sbatch scripts/refund-supervisor.py; do
  cp -- "$root/$file" "$work/source/$file"
done
cp -- "$root/SOURCES.sha256" "$work/source/SOURCES.sha256"
[[ $(sha256sum "$work/source/SOURCES.sha256" | cut -d' ' -f1) == "$expected" ]] || exit 2
(cd "$work/source" && sha256sum --check --strict --quiet SOURCES.sha256)
cd -- "$work/source"
testuser=$(id -un)
[[ "$testuser" =~ ^[A-Za-z0-9_-]+$ ]] || exit 2
port=$(python3 -I -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
[[ "$port" =~ ^[0-9]+$ && "$port" -ge 1024 && "$port" -le 65535 ]] || exit 2
password=$(python3 -I -c 'import secrets; print(secrets.token_hex(32))')
[[ "$password" =~ ^[0-9a-f]{64}$ ]] || exit 2
printf '%s\n' "$password" > "$work/pg-password"
timeout --signal=TERM --kill-after=10s 90s env -i PATH="$pg_bin:/usr/bin:/bin" HOME="$work/home" LC_ALL=C "$pg_bin/initdb" -D "$pgdata" -U "$testuser" --auth-host=scram-sha-256 --auth-local=trust --pwfile="$work/pg-password" --encoding=UTF8 --no-instructions >/dev/null
start_attempted=1
env -i PATH="$pg_bin:/usr/bin:/bin" HOME="$work/home" LC_ALL=C "$pg_bin/pg_ctl" -D "$pgdata" -l "$work/postgres.log" -o "-h 127.0.0.1 -p $port -k $work/socket" -t 60 -w start >/dev/null
started=1
postmaster_pid=$(head -n 1 "$pgdata/postmaster.pid")
[[ "$postmaster_pid" =~ ^[0-9]+$ ]] || exit 2
db="codex_refund_it_${job}"
actual=$(timeout 15s env -i PATH=/usr/bin:/bin HOME="$work/home" PGHOST=127.0.0.1 PGPORT="$port" PGUSER="$testuser" PGPASSWORD="$password" PGDATABASE=postgres PGCONNECT_TIMEOUT=5 PGSSLMODE=disable "$pg_bin/psql" -X -qAt -v ON_ERROR_STOP=1 -c 'SHOW data_directory')
[[ $(realpath -e -- "$actual") == "$pgdata" ]] || { echo 'unexpected PostgreSQL data directory' >&2; exit 2; }
timeout 30s env -i PATH=/usr/bin:/bin HOME="$work/home" PGHOST=127.0.0.1 PGPORT="$port" PGUSER="$testuser" PGPASSWORD="$password" PGDATABASE=postgres PGCONNECT_TIMEOUT=5 PGSSLMODE=disable "$pg_bin/createdb" "$db"
echo "source_manifest=$expected"
echo "go_binary_sha256=$CNY_REFUND_GO_SHA256"
echo "postgres_binary_sha256=$CNY_REFUND_POSTGRES_SHA256"
"$go_bin" version
"$pg_bin/postgres" --version
timeout --signal=TERM --kill-after=10s 120s env -i PATH="$(dirname -- "$go_bin"):/usr/bin:/bin" HOME="$work/home" TMPDIR="$work/tmp" GOCACHE="$work/gocache" GOMODCACHE="$modcache" GOWORK=off GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off GOMAXPROCS=2 "$go_bin" mod verify
timeout --signal=TERM --kill-after=10s 14m env -i PATH="$(dirname -- "$go_bin"):/usr/bin:/bin" HOME="$work/home" TMPDIR="$work/tmp" GOCACHE="$work/gocache" GOMODCACHE="$modcache" GOWORK=off GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off GOMAXPROCS=2 PGCONNECT_TIMEOUT=5 PGSSLMODE=disable CNY_REFUND_PG_ACK=DISPOSABLE_LOOPBACK_ONLY CNY_REFUND_PG_URL="postgresql://${testuser}:${password}@127.0.0.1:${port}/${db}" "$go_bin" test -mod=readonly -tags=cny_refund_postgres -p 1 -count=1 -timeout=12m ./refundcore
test_status=passed
