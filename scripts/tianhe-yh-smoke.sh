#!/usr/bin/env bash
# Thin wrapper: on-prem / WSL Tianhe YH probe (+ optional dry yhbatch).
# Secrets via env or local .env — never commit passwords.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
exec npx tsx scripts/tianhe-yh-smoke.ts "$@"
