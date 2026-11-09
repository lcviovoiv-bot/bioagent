#!/usr/bin/env bash
# Add AnalysisPlan.species (and the sibling genome columns / Project.description /
# ScheduledTask lease columns) on an existing SQLite file. Idempotent. Never
# drops tables, never rebuilds them, and never runs
# `prisma db push --accept-data-loss`.
#
#   bash deploy/tencent-cloud/ensure-sqlite-additive.sh /opt/biogenius/app/prisma/dev.db
#   APP_DIR=/opt/biogenius/app DATABASE_URL='file:./dev.db' \
#     bash deploy/tencent-cloud/ensure-sqlite-additive.sh
#   APP_DIR=/opt/biogenius/app DATABASE_URL='file:./dev.db' \
#     bash deploy/tencent-cloud/ensure-sqlite-additive.sh --resolve
#
# Prisma resolves file: URLs relative to prisma/schema.prisma, not the process cwd.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
APP_DIR="${APP_DIR:-${REPO_ROOT}}"
SQL_FILE="${SQL_FILE:-${REPO_ROOT}/prisma/sql/20261009_analysis_plan_species.sql}"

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
  local pending_table="" pending_column="" line table column
  [ -f "${SQL_FILE}" ] || die "missing ${SQL_FILE}"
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
          # Nullable column (WP7-f ScheduledTask lease); legacy rows stay NULL.
          "ALTER TABLE \"${pending_table}\" ADD COLUMN \"${pending_column}\" TEXT;") ;;
          "ALTER TABLE \"${pending_table}\" ADD COLUMN \"${pending_column}\" DATETIME;") ;;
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
        sqlite3 "${db}" "PRAGMA busy_timeout=8000; ${line}"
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
  done < "${SQL_FILE}"

  if [ -n "${pending_table}" ]; then
    die "dangling column marker ${pending_table}.${pending_column}"
  fi
}

if [ "${1:-}" = "--resolve" ]; then
  resolve_sqlite_file
  exit 0
fi

DB_PATH="${1:-}"
if [ -z "${DB_PATH}" ]; then
  DB_PATH="$(resolve_sqlite_file)"
fi
apply_sql "${DB_PATH}"
