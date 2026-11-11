#!/usr/bin/env bash
# Write release identifiers for the payloads currently on disk.
set -euo pipefail

APP_ROOT="${APP_ROOT:-/opt/biogenius}"
APP_DIR="${APP_DIR:-${APP_ROOT}/app}"
REL="${APP_ROOT}/releases"
[[ "${1:-commit}" == "commit" ]] || { echo "usage: record-release.sh commit" >&2; exit 2; }
mkdir -p "${REL}"

python3 - "${APP_DIR}" "${REL}" <<'PY'
import datetime
import json
import os
import re
import sys
import tempfile
from pathlib import Path

app, releases = map(Path, sys.argv[1:])
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def identity(directory):
    path = directory / "release-provenance.json"
    if not path.is_file():
        return dict(gitSha="", payloadDigest="", buildId="", recordedAt=now, source="missing-provenance")
    prov = json.loads(path.read_text(encoding="utf-8"))
    sha = prov.get("source", {}).get("gitSha", "")
    digest = prov.get("payload", {}).get("digest", "")
    if not re.fullmatch(r"[0-9a-f]{40}", sha) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError(f"invalid release identity: {path}")
    return dict(gitSha=sha, payloadDigest=digest, buildId=prov.get("buildId", ""),
                recordedAt=now, source=path.name)


def atomic_write(path, text):
    descriptor, temporary = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            stream.write(text + "\n")
        os.chmod(temporary, 0o644)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


current = identity(app / ".next")
previous_bundle = releases / "previous-release" / ".next"
previous = identity(previous_bundle if previous_bundle.is_dir() else releases / "previous-next")
atomic_write(releases / "current.json", json.dumps(current, indent=2))
atomic_write(releases / "previous.json", json.dumps(previous, indent=2))
if current["gitSha"]:
    atomic_write(app / "VERSION", current["gitSha"])
else:
    (app / "VERSION").unlink(missing_ok=True)
print(f"[release] sha={current['gitSha'] or 'unknown'} digest={current['payloadDigest'][:12]}")
PY
