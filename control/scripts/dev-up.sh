#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export DATABASE_URL="${DATABASE_URL:-postgres://biomni:biomni@127.0.0.1:5432/biomni?sslmode=disable}"
export LISTEN_ADDR="${LISTEN_ADDR:-127.0.0.1:18080}"
# Never override an existing deployment mode. Demo remains opt-in.
export BIOAGENT_ENV="${BIOAGENT_ENV:-development}"

if ! docker ps --format '{{.Names}}' | grep -q '^biomni-pg$'; then
  if docker ps -a --format '{{.Names}}' | grep -q '^biomni-pg$'; then
    docker start biomni-pg
  else
    docker run -d --name biomni-pg \
      -e POSTGRES_USER=biomni -e POSTGRES_PASSWORD=biomni -e POSTGRES_DB=biomni \
      -p 127.0.0.1:5432:5432 postgres:16-alpine
  fi
fi

for i in $(seq 1 30); do
  docker exec biomni-pg pg_isready -U biomni >/dev/null 2>&1 && break
  sleep 1
done

cd "$ROOT"
go build -o /tmp/biomnid ./cmd/biomnid
/tmp/biomnid migrate
if [[ "${BIOAGENT_ENABLE_DEMO:-0}" == "1" ]]; then
  /tmp/biomnid seed-demo
fi
pkill -f '/tmp/biomnid serve' 2>/dev/null || true
sleep 0.3
nohup /tmp/biomnid serve -addr "$LISTEN_ADDR" >/tmp/biomnid.log 2>&1 &
echo "biomnid up on $LISTEN_ADDR (pid $!)"
echo "curl -s http://${LISTEN_ADDR}/health"
