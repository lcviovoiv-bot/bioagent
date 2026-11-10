#!/usr/bin/env bash
# Record the release that is on disk, or keep the previous .next so a ship can roll back.
#
#   APP_DIR=/opt/biogenius/app APP_ROOT=/opt/biogenius record-release.sh snapshot|commit|restore
#
# snapshot  Move APP_DIR/.next to APP_ROOT/releases/previous-next (drop its cache)
#           and write releases/previous.json from that tree's release-provenance.json.
#           Call this before replacing .next. A rename stays on the same filesystem.
# commit    Write releases/current.json and APP_DIR/VERSION from the .next that is live.
#           VERSION is the 40-hex source git SHA. release-provenance.mjs --deployed ssh reads it.
# restore   Put previous-next back at APP_DIR/.next. Used when the new payload failed to land.
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/biogenius/app}"
APP_ROOT="${APP_ROOT:-/opt/biogenius}"
REL="${APP_ROOT}/releases"
CMD="${1:-commit}"
mkdir -p "${REL}"

write_identity() {
  local prov="$1" dest="$2" version_file="${3:-}"
  python3 - "${prov}" "${dest}" "${version_file}" <<'PY'
import datetime, json, sys
prov_path, dest, version_file = sys.argv[1:]
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
if not prov_path or not __import__("os").path.isfile(prov_path):
    doc = {"gitSha": "", "payloadDigest": "", "buildId": "", "recordedAt": now, "source": "missing-provenance"}
else:
    prov = json.load(open(prov_path, encoding="utf-8"))
    doc = {
        "gitSha": ((prov.get("source") or {}).get("gitSha") or ""),
        "payloadDigest": ((prov.get("payload") or {}).get("digest") or ""),
        "buildId": prov.get("buildId") or "",
        "recordedAt": now,
        "source": "release-provenance.json",
    }
open(dest, "w", encoding="utf-8").write(json.dumps(doc, indent=2) + "\n")
sha = doc["gitSha"]
if version_file and len(sha) == 40 and all(c in "0123456789abcdef" for c in sha):
    open(version_file, "w", encoding="utf-8").write(sha + "\n")
print(f"[release] {dest} sha={sha or 'unknown'} digest={(doc['payloadDigest'] or '')[:12]}")
PY
}

case "${CMD}" in
  snapshot)
    rm -rf "${REL}/previous-next"
    if [[ -d "${APP_DIR}/.next" ]]; then
      mv "${APP_DIR}/.next" "${REL}/previous-next"
      rm -rf "${REL}/previous-next/cache"
      write_identity "${REL}/previous-next/release-provenance.json" "${REL}/previous.json"
      echo "[release] previous payload kept at ${REL}/previous-next"
    else
      echo "[release] no existing .next to snapshot"
      printf '%s\n' '{"gitSha":"","payloadDigest":"","buildId":"","source":"no-previous-payload"}' > "${REL}/previous.json"
    fi
    ;;
  commit)
    write_identity "${APP_DIR}/.next/release-provenance.json" "${REL}/current.json" "${APP_DIR}/VERSION"
    ;;
  restore)
    if [[ ! -d "${REL}/previous-next" ]]; then
      echo "[release] no previous payload to restore" >&2
      exit 1
    fi
    rm -rf "${APP_DIR}/.next"
    mv "${REL}/previous-next" "${APP_DIR}/.next"
    if [[ -f "${REL}/previous.json" ]]; then
      cp "${REL}/previous.json" "${REL}/current.json"
      write_identity "${APP_DIR}/.next/release-provenance.json" "${REL}/current.json" "${APP_DIR}/VERSION"
    fi
    echo "[release] restored ${APP_DIR}/.next"
    ;;
  *)
    echo "usage: record-release.sh snapshot|commit|restore" >&2
    exit 2
    ;;
esac
