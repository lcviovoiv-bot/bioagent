#!/usr/bin/env bash
# Deploy a prebuilt .next tarball with retention + disk guard.
# Usage: deploy-next-release.sh <version> <build-id> <sha256> <tgz> [release-dir]
set -euo pipefail

VERSION="${1:?version}"
BID="${2:?build id}"
EXPECT="${3:?sha256}"
TGZ="${4:?tarball}"
APP="${APP_DIR:-/opt/biogenius/app}"
RELEASES="${RELEASE_DIR:-/opt/biogenius/releases}"
KEEP="${KEEP_RELEASES:-2}"
BASE_KEEP="${BASE_RELEASE:-pre-0.2.5-20261105-172024}"

[ -f "$TGZ" ] || { echo "ABORT_TGZ_MISSING:$TGZ"; exit 1; }
ACTUAL="$(sha256sum "$TGZ" | awk '{print $1}')"
[ "$ACTUAL" = "$EXPECT" ] || { echo "ABORT_HASH:$ACTUAL"; exit 1; }

# Refuse to deploy with less than 1 GiB free; otherwise the next upload or
# rsync can fill / and take the site down.
AVAIL_KB="$(df -Pk / | awk 'NR==2 {print $4}')"
[ "${AVAIL_KB:-0}" -ge 1048576 ] || { echo "ABORT_DISK:$AVAIL_KB"; exit 1; }

mkdir -p "$RELEASES"
ts="$(date +%Y%m%d-%H%M%S)"
cp -a "$APP/.next" "$RELEASES/pre-${VERSION}-${ts}"

# Retention: keep the newest N "pre-<version>-*", plus the baseline.
mapfile -t PRE < <(ls -1dt "$RELEASES"/pre-*-* 2>/dev/null | grep -v "/${BASE_KEEP}$" || true)
for old in "${PRE[@]:$KEEP}"; do
  [ -n "$old" ] && rm -rf "$old"
done

rm -rf ~/next-ship && mkdir -p ~/next-ship
tar xzf "$TGZ" -C ~/next-ship
rsync -a --delete --exclude '/cache/' ~/next-ship/ "$APP/.next/"
chown -R biogenius:biogenius "$APP/.next"

# Optional schema sync + client generation. A .next built against a newer
# schema fails at runtime if the deployed Prisma client is stale.
if [ -n "${SCHEMA_FILE:-}" ]; then
  cp "$SCHEMA_FILE" "$APP/prisma/schema.prisma"
fi
if [ "${PRISMA_GENERATE:-1}" = "1" ]; then
  (cd "$APP" && npx prisma generate >/tmp/prisma-generate.log 2>&1) || {
    echo "ABORT_PRISMA_GENERATE"; tail -20 /tmp/prisma-generate.log; exit 1;
  }
fi
echo "$VERSION" > "$APP/VERSION"
LANDED="$(cat "$APP/.next/BUILD_ID")"
[ "$LANDED" = "$BID" ] || { echo "ABORT_BID:$LANDED"; exit 1; }

systemctl restart biogenius
sleep 10
echo "bid=$LANDED version=$(cat "$APP/VERSION") active=$(systemctl is-active biogenius)"
for u in / /workbench /workbench/apps/target-atlas; do
  printf '%s ' "$u"
  curl -s -o /dev/null -w '%{http_code}\n' --max-time 20 "http://127.0.0.1:3000$u"
done
