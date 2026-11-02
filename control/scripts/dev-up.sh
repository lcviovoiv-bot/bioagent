#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export DATABASE_URL="${DATABASE_URL:-postgres://biogenius:biogenius@127.0.0.1:5432/biogenius?sslmode=disable}"
export LISTEN_ADDR="${LISTEN_ADDR:-127.0.0.1:18080}"
# Never override an existing deployment mode. Demo remains opt-in.
export BIOAGENT_ENV="${BIOAGENT_ENV:-development}"

if ! docker ps --format '{{.Names}}' | grep -q '^biogenius-pg$'; then
  if docker ps -a --format '{{.Names}}' | grep -q '^biogenius-pg$'; then
    docker start biogenius-pg
  else
    docker run -d --name biogenius-pg \
      -e POSTGRES_USER=biogenius -e POSTGRES_PASSWORD=biogenius -e POSTGRES_DB=biogenius \
      -p 127.0.0.1:5432:5432 postgres:16-alpine
  fi
fi

for i in $(seq 1 30); do
  docker exec biogenius-pg pg_isready -U biogenius >/dev/null 2>&1 && break
  sleep 1
done

cd "$ROOT"
go build -o /tmp/biogeniusd ./cmd/biogeniusd
/tmp/biogeniusd migrate
if [[ "${BIOAGENT_ENABLE_DEMO:-0}" == "1" ]]; then
  /tmp/biogeniusd seed-demo
fi
pkill -f '/tmp/biogeniusd serve' 2>/dev/null || true
sleep 0.3
nohup /tmp/biogeniusd serve -addr "$LISTEN_ADDR" >/tmp/biogeniusd.log 2>&1 &
echo "biogeniusd up on $LISTEN_ADDR (pid $!)"
echo "curl -s http://${LISTEN_ADDR}/health"
