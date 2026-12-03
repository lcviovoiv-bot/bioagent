#!/usr/bin/env bash
# Add AnalysisPlan.species (and the sibling genome columns / Project.description /
# ScheduledTask lease columns) on an existing SQLite file. Idempotent. Never
# drops tables, never rebuilds them, and never runs
# `prisma db push --accept-data-loss`.
#
#   bash deploy/tencent-cloud/ensure-sqlite-additive.sh /opt/biomni/app/prisma/dev.db
#   APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
#     bash deploy/tencent-cloud/ensure-sqlite-additive.sh
#   APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
#     bash deploy/tencent-cloud/ensure-sqlite-additive.sh --resolve
#
# Prisma resolves file: URLs relative to prisma/schema.prisma, not the process cwd.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
APP_DIR="${APP_DIR:-${REPO_ROOT}}"
# Empty means "use the reviewed default set" (legacy file + every *_additive.sql).
SQL_FILE_OVERRIDE="${SQL_FILE:-}"

log() { printf '[sqlite-additive] %s\n' "$*"; }
die() { printf '[sqlite-additive] %s\n' "$*" >&2; exit 1; }

resolve_sqlite_file() {
  local url="${DATABASE_URL:-file:./dev.db}"
  local noquery="${url%%\?*}"
  local rest
  case "${noquery}" in
    file:*) rest="${noquery#file:}" ;;
    *) die "DATABASE_URL is not a sqlite file URL: ${url}" ;;
  esac
  [ -n "${rest}" ] || die "DATABASE_URL has an empty sqlite path: ${url}"
  if [[ "${rest}" == /* ]]; then
    while [[ "${rest}" == //* ]]; do
      rest="${rest#/}"
    done
    printf '%s\n' "${rest}"
    return 0
  fi
  rest="${rest#./}"
  printf '%s\n' "${APP_DIR}/prisma/${rest}"
}

ident() {
  case "$1" in
    [A-Za-z_]*) ;;
    *) die "unsafe sqlite identifier: $1" ;;
  esac
  case "$1" in
    *[!A-Za-z0-9_]*) die "unsafe sqlite identifier: $1" ;;
  esac
  printf '%s\n' "$1"
}

apply_sql() {
  local db="$1"
  local sql_file="$2"
  local pending_table="" pending_column="" line table column
  [ -f "${sql_file}" ] || die "missing ${sql_file}"
  [ -f "${db}" ] || die "database not found: ${db}"
  command -v sqlite3 >/dev/null 2>&1 || die "sqlite3 is not installed (apt install -y sqlite3)"

  while IFS= read -r line || [ -n "${line}" ]; do
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    [ -n "${line}" ] || continue
    case "${line}" in
      "-- column "*)
        local spec="${line#-- column }"
        pending_table="$(ident "${spec%%.*}")"
        pending_column="$(ident "${spec#*.}")"
        ;;
      --*) ;;
      "ALTER TABLE "*)
        [ -n "${pending_table}" ] && [ -n "${pending_column}" ] || die "ALTER without a -- column Table.column marker: ${line}"
        case "${line}" in
          # Non-null text column with a constant default (legacy rows read '').
          "ALTER TABLE \"${pending_table}\" ADD COLUMN \"${pending_column}\" TEXT NOT NULL DEFAULT '';") ;;
          # Non-null text column with an explicit literal default ('exact', '{}', '[]'…).
          "ALTER TABLE \"${pending_table}\" ADD COLUMN \"${pending_column}\" TEXT NOT NULL DEFAULT '"*"';") ;;
          # Nullable column (WP7-f ScheduledTask lease); legacy rows stay NULL.
          "ALTER TABLE \"${pending_table}\" ADD COLUMN \"${pending_column}\" TEXT;") ;;
          "ALTER TABLE \"${pending_table}\" ADD COLUMN \"${pending_column}\" DATETIME;") ;;
          # Boolean columns (Prisma maps them to BOOLEAN/INTEGER affinity on SQLite).
          "ALTER TABLE \"${pending_table}\" ADD COLUMN \"${pending_column}\" BOOLEAN NOT NULL DEFAULT 0;") ;;
          "ALTER TABLE \"${pending_table}\" ADD COLUMN \"${pending_column}\" BOOLEAN NOT NULL DEFAULT 1;") ;;
          # Integer counters (Biomni Swarm's Conversation.descendantCount).
          # Only the constant default 0 is accepted: a counter starts empty.
          "ALTER TABLE \"${pending_table}\" ADD COLUMN \"${pending_column}\" INTEGER NOT NULL DEFAULT 0;") ;;
          *) die "refusing non-additive SQL: ${line}" ;;
        esac
        table="${pending_table}"
        column="${pending_column}"
        pending_table=""
        pending_column=""
        local exists count_before count_after
        exists="$(sqlite3 "${db}" "SELECT 1 FROM sqlite_master WHERE type='table' AND name='${table}' LIMIT 1;")"
        if [ "${exists}" != "1" ]; then
          log "skip ${table}.${column} (no table)"
          continue
        fi
        exists="$(sqlite3 "${db}" "SELECT 1 FROM pragma_table_info('${table}') WHERE name='${column}' LIMIT 1;")"
        if [ "${exists}" = "1" ]; then
          log "ok ${table}.${column}"
          continue
        fi
        count_before="$(sqlite3 "${db}" "SELECT COUNT(*) FROM \"${table}\";")"
        # `PRAGMA busy_timeout` echoes the value it set; keep the log readable.
        # Errors still surface on stderr, so a real failure is not swallowed.
        sqlite3 "${db}" "PRAGMA busy_timeout=8000; ${line}" >/dev/null
        count_after="$(sqlite3 "${db}" "SELECT COUNT(*) FROM \"${table}\";")"
        if [ "${count_before}" != "${count_after}" ]; then
          die "${table}.${column} changed row count ${count_before} -> ${count_after}"
        fi
        log "added ${table}.${column} rows=${count_after}"
        ;;
      *)
        die "refusing non-additive SQL: ${line}"
        ;;
    esac
  done < "${sql_file}"

  if [ -n "${pending_table}" ]; then
    die "dangling column marker ${pending_table}.${pending_column}"
  fi
}

if [ "${1:-}" = "--resolve" ]; then
  resolve_sqlite_file
  exit 0
fi

# Reviewed CREATE TABLE/INDEX artifacts. Only `CREATE ... IF NOT EXISTS` is
# accepted, so re-running never rebuilds or drops a table. This is what makes a
# brand-new table land on hosts that run with BIOMNI_SKIP_DB_PUSH=1 (where
# `prisma db push` is intentionally skipped because A1/Runtime tables are
# SQL-owned).
apply_create_sql() {
  local db="$1"
  local sql_file="$2"
  local stmt="" line
  [ -f "${sql_file}" ] || die "missing ${sql_file}"
  [ -f "${db}" ] || die "database not found: ${db}"
  command -v sqlite3 >/dev/null 2>&1 || die "sqlite3 is not installed (apt install -y sqlite3)"

  apply_stmt() {
    local sql="$1"
    case "${sql}" in
      "CREATE TABLE IF NOT EXISTS "*) ;;
      "CREATE UNIQUE INDEX IF NOT EXISTS "*) ;;
      "CREATE INDEX IF NOT EXISTS "*) ;;
      *) die "refusing non-additive DDL: ${sql:0:120}" ;;
    esac
    sqlite3 "${db}" "PRAGMA busy_timeout=8000; ${sql};" >/dev/null
  }

  while IFS= read -r line || [ -n "${line}" ]; do
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    [ -n "${line}" ] || continue
    case "${line}" in
      --*) continue ;;
    esac
    stmt="${stmt:+${stmt} }${line}"
    case "${stmt}" in
      *";") apply_stmt "${stmt%;}" ; stmt="" ;;
    esac
  done < "${sql_file}"
  [ -z "${stmt}" ] || die "unterminated DDL statement in ${sql_file}: ${stmt:0:120}"
  log "applied create artifacts: $(basename "${sql_file}")"
}

# Column migrations: the reviewed legacy file plus every `*_additive.sql` under
# prisma/sql (sorted, so order is reproducible). SQL_FILE still overrides.
column_files=()
if [ -n "${SQL_FILE_OVERRIDE}" ]; then
  column_files+=("${SQL_FILE_OVERRIDE}")
else
  column_files+=("${REPO_ROOT}/prisma/sql/20261009_analysis_plan_species.sql")
  while IFS= read -r f; do
    [ -n "${f}" ] || continue
    column_files+=("${f}")
  done < <(find "${REPO_ROOT}/prisma/sql" -maxdepth 1 -name '*_additive.sql' 2>/dev/null | sort)
fi

create_files=()
while IFS= read -r f; do
  [ -n "${f}" ] || continue
  create_files+=("${f}")
done < <(find "${REPO_ROOT}/prisma/sql" -maxdepth 1 -name '*_create.sql' 2>/dev/null | sort)

DB_PATH="${1:-}"
if [ -z "${DB_PATH}" ]; then
  DB_PATH="$(resolve_sqlite_file)"
fi
for f in "${column_files[@]}"; do
  [ -f "${f}" ] || die "missing ${f}"
  apply_sql "${DB_PATH}" "${f}"
done
for f in "${create_files[@]}"; do
  apply_create_sql "${DB_PATH}" "${f}"
done
