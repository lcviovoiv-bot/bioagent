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
npx tsx prisma/seed.ts
cp -f prisma/dev.db node_modules/.prisma/client/dev.db
python3 - <<'PY'
import sqlite3
c = sqlite3.connect("prisma/dev.db")
n = c.execute("select count(*) from User").fetchone()[0]
print("seed-ok", n)
assert n > 0
PY
next build
