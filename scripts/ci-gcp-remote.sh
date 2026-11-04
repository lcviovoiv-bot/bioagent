#!/usr/bin/env bash
# Remote half of `scripts/ci-gcp.ps1`.
#
# Runs on the GCP build host (Ubuntu, Node 22). The Windows orchestrator copies
# this file plus a source tarball into /opt/build/ci-state and calls:
#
#   ci-gcp-remote.sh sync    --archive <tar.gz> [--root DIR] [--state DIR]
#   ci-gcp-remote.sh run     --gate curated|full --out DIR [options]
#   ci-gcp-remote.sh run-one --file tests/x.test.ts --out DIR --timeout SEC
#
# Every test file is executed in its own process so failures can be attributed
# to a file (Node's TAP reporter only names the top-level suite otherwise).
#
# Exit codes: 0 = pass, 1 = gate failure, 2 = infrastructure failure.
set -uo pipefail

ROOT=/opt/build/bg-src
STATE=/opt/build/ci-state
SELF=$(readlink -f "${BASH_SOURCE[0]}")

log() { printf '[ci-gcp-remote %s] %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }
die() { log "ERROR: $1"; exit "${2:-2}"; }

usage() {
  cat >&2 <<'EOF'
usage: ci-gcp-remote.sh <command> [options]

  sync    --archive <tar.gz> [--root DIR] [--state DIR]
  run     --gate curated|full --out DIR [--jobs N] [--timeout SEC]
          [--npm auto|skip|force] [--suites-file FILE] [--with-build]
          [--run-id ID] [--root DIR] [--state DIR]
  run-one --file tests/x.test.ts --out DIR [--timeout SEC] [--root DIR]

Exit codes: 0 pass, 1 gate failure, 2 infrastructure failure.
EOF
  exit 0
}

# Print the value of a Node TAP summary line ("# tests 42" -> 42), else 0.
tap_num() {
  local file=$1 key=$2 value
  value=$(awk -v k="$key" '$1=="#" && $2==k {print $3; exit}' "$file" 2>/dev/null)
  printf '%s\n' "${value:-0}"
}

# ---------------------------------------------------------------------------
# sync: unpack an uploaded tarball into the build tree.
# ---------------------------------------------------------------------------
cmd_sync() {
  local archive='' stage=''
  while [ $# -gt 0 ]; do
    case "$1" in
      --archive) archive=${2:-}; shift 2 ;;
      --root)    ROOT=${2:-};    shift 2 ;;
      --state)   STATE=${2:-};   shift 2 ;;
      -h|--help) usage ;;
      *) die "sync: unknown option: $1"
    esac
  done
  [ -n "$archive" ] || die 'sync: --archive is required'
  [ -f "$archive" ] || die "sync: archive not found: $archive"
  command -v rsync >/dev/null 2>&1 || die 'sync: rsync is required on the build host'
  command -v tar >/dev/null 2>&1 || die 'sync: tar is required on the build host'

  mkdir -p "$ROOT" "$STATE" || die "sync: cannot create $ROOT / $STATE"
  stage=$(mktemp -d "$STATE/.unpack.XXXXXX") || die 'sync: mktemp failed'
  if ! tar -xzf "$archive" -C "$stage"; then
    rm -rf "$stage"
    die "sync: cannot extract $archive"
  fi
  [ -d "$stage/tests" ] || { rm -rf "$stage"; die 'sync: archive is missing tests/'; }

  # --delete prunes files removed locally, while the excludes keep host-local
  # state (installed deps, build cache, object blobs, .env) untouched.
  if ! rsync -a --delete \
      --exclude 'node_modules' \
      --exclude '.next' \
      --exclude 'blobs' \
      --exclude 'outputs' \
      --exclude 'next-env.d.ts' \
      --exclude 'tsconfig.tsbuildinfo' \
      --exclude '.env' \
      "$stage"/ "$ROOT"/; then
    rm -rf "$stage"
    die 'sync: rsync failed'
  fi
  rm -rf "$stage"
  log "synced into $ROOT ($(find "$ROOT" -type f | wc -l) files)"
}

# ---------------------------------------------------------------------------
# run-one: execute a single test file and record a TSV row of its TAP counts.
# Always exits 0: test failures are data, not a runner failure.
# ---------------------------------------------------------------------------
cmd_run_one() {
  local file='' out='' timeout_s=900
  while [ $# -gt 0 ]; do
    case "$1" in
      --file)    file=${2:-};    shift 2 ;;
      --out)     out=${2:-};     shift 2 ;;
      --timeout) timeout_s=${2:-900}; shift 2 ;;
      --root)    ROOT=${2:-};    shift 2 ;;
      *) die "run-one: unknown option: $1" 2 ;;
    esac
  done
  [ -n "$file" ] || die 'run-one: --file is required' 2
  [ -n "$out" ] || die 'run-one: --out is required' 2
  cd "$ROOT" || die "run-one: no source tree at $ROOT" 2

  local name tap logf rc start end dur t p f s status tmp
  name=$(basename "$file" .test.ts)
  tap="$out/tap/$name.tap"
  logf="$out/logs/$name.log"
  mkdir -p "$out/tap" "$out/logs" "$out/results" || exit 0

  start=$(date +%s%3N)
  timeout "$timeout_s" env NODE_ENV=test BIOGENIUS_TEST_MODE=1 \
    ./node_modules/.bin/tsx --import ./scripts/test-env.ts --test \
    --test-concurrency=1 --test-reporter=tap \
    --test-reporter-destination="$tap" "$file" >"$logf" 2>&1
  rc=$?
  end=$(date +%s%3N)
  dur=$((end - start))

  t=0 p=0 f=0 s=0
  if [ -s "$tap" ]; then
    t=$(tap_num "$tap" tests)
    p=$(tap_num "$tap" pass)
    f=$(tap_num "$tap" fail)
    s=$(tap_num "$tap" skipped)
  fi

  if [ "$rc" -eq 124 ]; then
    status=timeout
    [ "$f" -gt 0 ] || f=1
  elif [ "$f" -gt 0 ]; then
    status=fail
  elif [ "$rc" -ne 0 ]; then
    # Non-zero without TAP failures means the file never produced results
    # (loader crash, unhandled rejection before the runner reported, ...).
    status=error
    f=1
  else
    status=pass
  fi

  tmp="$out/results/$name.tsv.tmp"
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    "$file" "$t" "$p" "$f" "$s" "$dur" "$rc" "$status" > "$tmp"
  mv "$tmp" "$out/results/$name.tsv"
  log "$status $file (tests=$t pass=$p fail=$f ${dur}ms)"
  exit 0
}

# ---------------------------------------------------------------------------
# run: npm ci if the lockfile stamp moved, then run the selected gate.
# ---------------------------------------------------------------------------
cmd_run() {
  local gate='' out='' jobs=2 timeout_s=900 npm_mode='auto'
  local suites_file='' with_build=0 run_id='' started elapsed
  while [ $# -gt 0 ]; do
    case "$1" in
      --gate)        gate=${2:-};        shift 2 ;;
      --out)         out=${2:-};         shift 2 ;;
      --jobs)        jobs=${2:-2};       shift 2 ;;
      --timeout)     timeout_s=${2:-900}; shift 2 ;;
      --npm)         npm_mode=${2:-auto}; shift 2 ;;
      --suites-file) suites_file=${2:-}; shift 2 ;;
      --with-build)  with_build=1;       shift ;;
      --run-id)      run_id=${2:-};      shift 2 ;;
      --root)        ROOT=${2:-};        shift 2 ;;
      --state)       STATE=${2:-};       shift 2 ;;
      *) die "run: unknown option: $1"
    esac
  done
  [ -n "$out" ] || die 'run: --out is required'
  case "$gate" in curated|full) ;; *) die "run: --gate must be 'curated' or 'full' (got '$gate')" ;; esac
  case "$npm_mode" in auto|skip|force) ;; *) die "run: --npm must be auto|skip|force" ;; esac
  run_id=${run_id:-$(basename "$out")}

  cd "$ROOT" || die "run: no source tree at $ROOT"
  mkdir -p "$out/tap" "$out/logs" "$out/results" "$out/fail-taps" "$out/fail-logs" \
    || die "run: cannot create $out"

  local lock_sha stamp do_npm=0 npm_state=skipped
  lock_sha=$(sha256sum package-lock.json 2>/dev/null | cut -d' ' -f1)
  stamp=$(cat "$STATE/package-lock.sha256" 2>/dev/null || true)

  case "$npm_mode" in
    force) do_npm=1 ;;
    skip)  do_npm=0; [ -x node_modules/.bin/tsx ] || die 'run: --npm skip but node_modules/.bin/tsx is missing' ;;
    auto)
      if [ -x node_modules/.bin/tsx ] && [ -n "$lock_sha" ] && [ "$stamp" = "$lock_sha" ]; then
        do_npm=0
      else
        do_npm=1
      fi
      ;;
  esac

  if [ "$do_npm" -eq 1 ]; then
    log "npm ci (lock ${lock_sha:0:12}, previous stamp ${stamp:0:12})"
    if ! timeout 1800 npm ci --no-audit --no-fund >"$out/logs/npm-ci.log" 2>&1; then
      {
        printf 'run_id=%s\n' "$run_id"
        printf 'gate=%s\n' "$gate"
        printf 'status=infra-error\n'
        printf 'reason=npm-ci-failed\n'
      } > "$out/summary.txt"
      printf 'npm ci failed; see logs/npm-ci.log\n' > "$out/failures.txt"
      : > "$out/missing.txt"
      tar -czf "$out/results.tar.gz" -C "$out" summary.txt failures.txt missing.txt logs 2>/dev/null
      log 'npm ci FAILED'
      exit 2
    fi
    mkdir -p "$STATE"
    printf '%s\n' "$lock_sha" > "$STATE/package-lock.sha256"
    npm_state=ran
  fi

  local build_state=skipped
  if [ "$with_build" -eq 1 ]; then
    log 'next build (BIOGENIUS_RELEASE_WEBPACK=1)'
    if ! timeout 1800 env BIOGENIUS_RELEASE_WEBPACK=1 npm run build >"$out/logs/build.log" 2>&1; then
      {
        printf 'run_id=%s\n' "$run_id"
        printf 'gate=%s\n' "$gate"
        printf 'status=fail\n'
        printf 'reason=build-failed\n'
        printf 'npm_ci=%s\n' "$npm_state"
      } > "$out/summary.txt"
      printf 'next build failed; see logs/build.log\n' > "$out/failures.txt"
      : > "$out/missing.txt"
      tar -czf "$out/results.tar.gz" -C "$out" summary.txt failures.txt missing.txt logs 2>/dev/null
      log 'next build FAILED'
      exit 1
    fi
    build_state=pass
  fi

  # ---- select test files -------------------------------------------------
  local -a files=() missing=()
  if [ "$gate" = curated ]; then
    [ -n "$suites_file" ] || die 'run: curated gate needs --suites-file'
    [ -f "$suites_file" ] || die "run: suites file not found: $suites_file"
    local slug
    while IFS= read -r slug || [ -n "$slug" ]; do
      slug=${slug%$'\r'}
      slug=$(printf '%s' "$slug" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
      case "$slug" in ''|'#'*) continue ;; esac
      if [ -f "tests/$slug.test.ts" ]; then
        files+=("tests/$slug.test.ts")
      else
        missing+=("tests/$slug.test.ts")
      fi
    done < "$suites_file"
  else
    local f
    while IFS= read -r f; do
      [ -n "$f" ] && files+=("$f")
    done < <(find tests -maxdepth 1 -type f -name '*.test.ts' | LC_ALL=C sort)
  fi

  : > "$out/missing.txt"
  local m
  for m in "${missing[@]:-}"; do
    [ -n "$m" ] && printf '%s\n' "$m" >> "$out/missing.txt"
  done

  if [ "${#files[@]}" -eq 0 ]; then
    {
      printf 'run_id=%s\n' "$run_id"
      printf 'gate=%s\n' "$gate"
      printf 'status=fail\n'
      printf 'reason=no-test-files\n'
      printf 'files_missing=%s\n' "${#missing[@]}"
      printf 'npm_ci=%s\n' "$npm_state"
      printf 'build=%s\n' "$build_state"
    } > "$out/summary.txt"
    printf 'no test files matched the gate selection\n' > "$out/failures.txt"
    tar -czf "$out/results.tar.gz" -C "$out" summary.txt failures.txt missing.txt logs 2>/dev/null
    log 'no test files matched; failing the gate'
    exit 1
  fi

  printf '%s\n' "${files[@]}" > "$out/files.txt"
  log "gate=$gate files=${#files[@]} missing=${#missing[@]} jobs=$jobs timeout=${timeout_s}s"

  # ---- run ---------------------------------------------------------------
  started=$(date +%s)
  xargs -a "$out/files.txt" -d '\n' -P "$jobs" -I@ \
    bash "$SELF" run-one --root "$ROOT" --file @ --out "$out" --timeout "$timeout_s"
  local xargs_rc=$?
  elapsed=$(( $(date +%s) - started ))
  [ "$xargs_rc" -eq 0 ] || log "warning: xargs exited $xargs_rc"

  # ---- aggregate ---------------------------------------------------------
  shopt -s nullglob
  local results=("$out/results"/*.tsv)
  shopt -u nullglob

  local test_total=0 pass_total=0 fail_total=0 skip_total=0 dur_total=0
  local fail_count=0

  {
    printf 'file\ttests\tpass\tfail\tskipped\tduration_ms\trc\tstatus\n'
  } > "$out/results.tsv"
  : > "$out/failures.txt"

  if [ "${#results[@]}" -gt 0 ]; then
    local file t p fa sk dur rc status row name tap names
    while IFS= read -r row; do
      IFS=$'\t' read -r file t p fa sk dur rc status <<< "$row"
      printf '%s\n' "$row" >> "$out/results.tsv"
      test_total=$((test_total + t))
      pass_total=$((pass_total + p))
      fail_total=$((fail_total + fa))
      skip_total=$((skip_total + sk))
      dur_total=$((dur_total + dur))
      if [ "$status" != pass ]; then
        fail_count=$((fail_count + 1))
        name=$(basename "$file" .test.ts)
        tap="$out/tap/$name.tap"
        names=''
        if [ -s "$tap" ]; then
          names=$(grep -E '^[[:space:]]*not ok [0-9]+ - ' "$tap" 2>/dev/null \
            | sed -E 's/^[[:space:]]*not ok [0-9]+ - //' \
            | head -5 | paste -sd ';' - | sed 's/;/; /g')
        fi
        printf '%s\t%s/%s/%s\trc=%s\t%s\t%s\n' \
          "$file" "$t" "$p" "$fa" "$rc" "$status" "$names" >> "$out/failures.txt"
        [ -f "$tap" ] && cp "$tap" "$out/fail-taps/" 2>/dev/null
        [ -f "$out/logs/$name.log" ] && cp "$out/logs/$name.log" "$out/fail-logs/" 2>/dev/null
      fi
    done < <(LC_ALL=C sort -k1,1 "$out/results/"*.tsv 2>/dev/null)
  fi

  local status=pass
  if [ "$fail_count" -gt 0 ] || [ "$fail_total" -gt 0 ]; then status=fail; fi

  {
    printf 'run_id=%s\n' "$run_id"
    printf 'gate=%s\n' "$gate"
    printf 'status=%s\n' "$status"
    printf 'root=%s\n' "$ROOT"
    printf 'node=%s\n' "$(node -v 2>/dev/null)"
    printf 'npm=%s\n' "$(npm -v 2>/dev/null)"
    printf 'npm_ci=%s\n' "$npm_state"
    printf 'build=%s\n' "$build_state"
    printf 'jobs=%s\n' "$jobs"
    printf 'files_selected=%s\n' "${#files[@]}"
    printf 'files_run=%s\n' "${#results[@]}"
    printf 'files_missing=%s\n' "${#missing[@]}"
    printf 'tests=%s\n' "$test_total"
    printf 'pass=%s\n' "$pass_total"
    printf 'fail=%s\n' "$fail_total"
    printf 'skipped=%s\n' "$skip_total"
    printf 'suite_duration_ms=%s\n' "$dur_total"
    printf 'wall_seconds=%s\n' "$elapsed"
  } > "$out/summary.txt"

  {
    printf 'host=%s\n' "$(hostname)"
    printf 'kernel=%s\n' "$(uname -r)"
    printf 'cpus=%s\n' "$(nproc)"
    printf 'generated_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf 'source=%s\n' "$ROOT"
  } > "$out/meta.txt"

  tar -czf "$out/results.tar.gz" -C "$out" \
    summary.txt failures.txt missing.txt meta.txt results.tsv \
    fail-taps fail-logs 2>/dev/null

  log "SUMMARY status=$status tests=$test_total pass=$pass_total fail=$fail_total wall=${elapsed}s"
  if [ "$status" = pass ]; then exit 0; else exit 1; fi
}

# ---------------------------------------------------------------------------
main() {
  [ $# -gt 0 ] || usage
  local cmd=$1
  shift
  case "$cmd" in
    sync)    cmd_sync "$@" ;;
    run)     cmd_run "$@" ;;
    run-one) cmd_run_one "$@" ;;
    -h|--help|help) usage ;;
    *) die "unknown command: $cmd" ;;
  esac
}

main "$@"
