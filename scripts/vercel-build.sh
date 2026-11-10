#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export DATABASE_URL="${DATABASE_URL:-file:${ROOT}/prisma/dev.db}"
# Prefer absolute file URL so CLI + Client agree during build/seed.
case "$DATABASE_URL" in
  file:./dev.db|file:dev.db) DATABASE_URL="file:${ROOT}/prisma/dev.db" ;;
esac
export DATABASE_URL

prisma generate
rm -f prisma/dev.db node_modules/.prisma/client/dev.db
prisma db push --skip-generate
# Demo rows are for local dev only. A production build (Vercel sets
# NODE_ENV=production) must ship an empty user table.
if [ "${NODE_ENV:-}" = "production" ] || [ "${APP_ENV:-}" = "production" ] || [ "${BIOGENIUS_ENV:-}" = "production" ] || [ "${BIOAGENT_ENV:-}" = "production" ]; then
  echo "skip demo seed: production"
else
  npx tsx prisma/seed.ts
fi
cp -f prisma/dev.db node_modules/.prisma/client/dev.db
python3 - <<'PY'
import os, sqlite3
c = sqlite3.connect("prisma/dev.db")
n = c.execute("select count(*) from User").fetchone()[0]
production = any(os.environ.get(key) == "production" for key in ("NODE_ENV", "APP_ENV", "BIOGENIUS_ENV", "BIOAGENT_ENV"))
print("users", n, "production", production)
if production:
    assert n == 0, "production build database must not contain seeded users"
else:
    assert n > 0
PY
next build
