#!/usr/bin/env bash
# Thin wrapper: on-prem / WSL Tianhe YH probe (+ optional REAL yhbatch submit).
# Secrets via env or local .env — never commit passwords.
# WB6B: invoke the explicitly installed tsx entry — never `npx`, which may
# resolve to a different or not-yet-installed runner on the login node.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
exec node "$ROOT/node_modules/tsx/dist/cli.mjs" "$ROOT/scripts/tianhe-yh-smoke.ts" "$@"
