#!/usr/bin/env bash
# Install a packaged worker release tree on the production host and point the two
# source-tree units at it.
#
#   sudo bash install-worker-release.sh --tar /tmp/worker-<sha>.tgz --sha <40-hex> [--no-switch]
#
# Invariants this script enforces:
#   * code comes from /opt/biogenius/worker-releases/<sha> (immutable, root-owned);
#   * mutable runtime state (data, blobs, .data, prisma, node_modules) is symlinked
#     back into /opt/biogenius/app, so there is exactly one copy of the state;
#   * the previous release directory is kept, and switching back is a symlink change;
#   * the smoke test runs against a throwaway database, never the production one.
set -euo pipefail

APP=/opt/biogenius/app
ROOT=/opt/biogenius/worker-releases
LINK=/opt/biogenius/worker
TAR=""
SHA=""
SWITCH=1

while [ $# -gt 0 ]; do
  case "$1" in
    --tar) TAR="$2"; shift 2 ;;
    --sha) SHA="$2"; shift 2 ;;
    --no-switch) SWITCH=0; shift ;;
    *) echo "unknown argument: $1"; exit 2 ;;
  esac
done

[ -n "$TAR" ] && [ -f "$TAR" ] || { echo "--tar <file> required"; exit 2; }
[ -n "$SHA" ] || { echo "--sha <40-hex> required"; exit 2; }
case "$SHA" in (*[!0-9a-f]*|"") echo "--sha must be 40 lowercase hex chars"; exit 2 ;; esac
[ ${#SHA} -eq 40 ] || { echo "--sha must be 40 chars"; exit 2; }

DEST="$ROOT/$SHA"
echo "== install $DEST =="
mkdir -p "$ROOT"
rm -rf "$DEST"
mkdir -p "$DEST"
tar xzf "$TAR" -C "$DEST"
chown -R root:root "$DEST"
chmod -R a+rX "$DEST"

manifest_sha=$(python3 -c "import json,sys;print(json.load(open('$DEST/manifest.json'))['sourceSha'])")
[ "$manifest_sha" = "$SHA" ] || { echo "manifest sourceSha $manifest_sha != $SHA"; exit 1; }

echo "== link runtime state back into app =="
for link in node_modules data blobs .data prisma; do
  if [ -e "$APP/$link" ]; then ln -sfn "$APP/$link" "$DEST/$link"; else echo "  note: $APP/$link absent, skipped"; fi
done

echo "== smoke against a throwaway database =="
rm -f /tmp/worker-smoke.db
out=$(cd "$DEST" && sudo -u biogenius env DATABASE_URL='file:/tmp/worker-smoke.db' NODE_ENV=production \
  timeout 12 /usr/bin/node "$APP/node_modules/tsx/dist/cli.mjs" "$DEST/scripts/agent-run-worker.ts" 2>&1 | head -25 || true)
rm -f /tmp/worker-smoke.db
if ! printf '%s' "$out" | grep -q 'agent-worker] started'; then
  echo "$out"
  echo "SMOKE_FAIL — not switching"
  exit 1
fi
echo "SMOKE_OK"

if [ "$SWITCH" = "1" ]; then
  TS=$(date +%Y%m%d-%H%M%S)
  BK="/opt/biogenius/backups/units-$TS"
  mkdir -p "$BK"
  cp -a /etc/systemd/system/biogenius-agent-worker.service "$BK/" 2>/dev/null || true
  cp -a /etc/systemd/system/biogenius-broker.service "$BK/" 2>/dev/null || true

  ln -sfn "$DEST" "$LINK"
  systemctl daemon-reload
  systemctl restart biogenius-broker
  sleep 3
  systemctl restart biogenius-agent-worker
  sleep 8

  echo "== state =="
  echo "active=$(systemctl is-active biogenius biogenius-gateway biogenius-broker biogenius-agent-worker | paste -sd' ')"
  for u in biogenius-agent-worker biogenius-broker; do
    pid=$(systemctl show "$u" -p MainPID --value)
    echo "$u cwd=$(readlink "/proc/$pid/cwd" 2>/dev/null)"
  done
  journalctl -u biogenius-agent-worker --since '2 minutes ago' --no-pager | tail -3
  echo "unit_backup=$BK"
  echo "previous_releases:"
  find "$ROOT" -maxdepth 1 -mindepth 1 -type d -printf '  %f\n'
fi
