#!/usr/bin/env python3
"""Backfill ``sha256AtVol8`` (and ``vol8VerifiedAt``) into the data-lake manifest.

Why this script exists
----------------------
``data/biomni-data-lake/manifest.json`` pins the *origin* hash of all 76 lake
objects (``sha256``, measured by ``scripts/verify-biomni-lake.py --fill`` by
streaming S3). Once a file also lands on Tianhe ``/vol8`` we want the same object
hashed **on that filesystem**, because "it copied" and "it is the same bytes on
the other cluster" are different claims.

The source of truth for the Tianhe-side hash is the transfer journal written by
``scripts/tianhe-lake-transfer.sh`` (one JSON line per file, ``outcome=verified``
only after the remote ``sha256sum`` matched the manifest). This script joins that
journal onto the manifest. It never guesses: a record whose ``bytes`` disagrees
with the manifest ``sizeBytes``, or whose hash is not 64 lowercase hex, is
rejected and reported.

Fields written (additive -- ``sha256``/``sizeBytes`` are never touched)
----------------------------------------------------------------------
``sha256AtVol8``    sha256 measured by ``sha256sum`` on ``/vol8``
``vol8VerifiedAt``  UTC timestamp of that measurement (from the journal)
``vol8Bytes``       byte count observed on ``/vol8`` (must equal ``sizeBytes``)

Usage
-----
    python scripts/backfill-lake-vol8-hashes.py --journal .tmp/tianhe-lake/journal.jsonl
    python scripts/backfill-lake-vol8-hashes.py --journal J --dry-run
    python scripts/backfill-lake-vol8-hashes.py --remote            # re-hash what is on /vol8 now
    python scripts/backfill-lake-vol8-hashes.py --journal J --require 76   # gate

Exit codes
----------
0  manifest updated (or --dry-run and there was something to update)
2  nothing to update / bad input
3  journal contained conflicting or malformed records
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import time
from pathlib import Path

HEX64 = re.compile(r"^[0-9a-f]{64}$")
REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MANIFEST = REPO_ROOT / "data" / "biomni-data-lake" / "manifest.json"
DEFAULT_JOURNAL = REPO_ROOT / ".tmp" / "tianhe-lake" / "journal.jsonl"
DEFAULT_REMOTE_ROOT = "/vol8/home/hnyy_lc/biomni-data-lake"


def load_journal(path: Path) -> tuple[dict[str, dict], list[str]]:
    """Latest ``verified`` record per id. Returns (records, problems)."""
    best: dict[str, dict] = {}
    problems: list[str] = []
    if not path.is_file():
        return best, [f"journal not found: {path}"]
    for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line:
            continue
        try:
            rec = json.loads(line)
        except json.JSONDecodeError:
            problems.append(f"{path}:{lineno} not JSON")
            continue
        if rec.get("outcome") != "verified":
            continue
        rid = rec.get("id")
        if not rid:
            problems.append(f"{path}:{lineno} verified without id")
            continue
        prev = best.get(rid)
        if prev and prev.get("at", "") > rec.get("at", ""):
            continue
        best[rid] = rec
    return best, problems


def remote_hashes(host: str, remote_root: str, ids: list[str]) -> dict[str, dict]:
    """Ask the Tianhe side for size+sha of the files that exist right now."""
    script = (
        "cd %s || exit 1; "
        "for f in %s; do "
        "if [ -f \"$f\" ]; then "
        "printf '%%s\\t%%s\\t%%s\\n' \"$f\" \"$(stat -c %%s \"$f\")\" \"$(sha256sum \"$f\" | cut -d' ' -f1)\"; "
        "fi; done"
    ) % (remote_root, " ".join(f"'{i}'" for i in ids))
    out = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", host, script],
        capture_output=True,
        text=True,
        check=False,
    )
    if out.returncode != 0:
        print(f"remote probe failed (rc={out.returncode}): {out.stderr.strip()}", file=sys.stderr)
        return {}
    rows = {}
    for line in out.stdout.splitlines():
        parts = line.split("\t")
        if len(parts) != 3:
            continue
        rows[parts[0]] = {"bytes": int(parts[1]), "sha256AtVol8": parts[2]}
    return rows


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", default=str(DEFAULT_MANIFEST))
    ap.add_argument("--journal", default=str(DEFAULT_JOURNAL))
    ap.add_argument("--remote", action="store_true", help="re-hash files that exist on /vol8 now")
    ap.add_argument("--host", default="csns-th")
    ap.add_argument("--remote-root", default=DEFAULT_REMOTE_ROOT)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--require", type=int, default=0, help="fail unless at least N rows are backfilled")
    args = ap.parse_args()

    manifest_path = Path(args.manifest)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    resources = manifest["resources"]
    by_id = {r["id"]: r for r in resources}

    records, problems = load_journal(Path(args.journal))
    source = f"journal:{args.journal}"
    if args.remote:
        observed = remote_hashes(args.host, args.remote_root, [r["id"] for r in resources])
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        for rid, row in observed.items():
            records[rid] = {"id": rid, "outcome": "verified", "bytes": row["bytes"],
                            "sha256AtVol8": row["sha256AtVol8"], "at": now}
        source = f"remote:{args.host}:{args.remote_root}"

    updated, skipped, conflicts = 0, 0, 0
    evidence = []
    for rid, rec in records.items():
        res = by_id.get(rid)
        if res is None:
            problems.append(f"{rid}: in journal but not in manifest")
            conflicts += 1
            continue
        sha = rec.get("sha256AtVol8") or ""
        nbytes = rec.get("bytes")
        if not HEX64.match(sha):
            problems.append(f"{rid}: sha256AtVol8 not 64-hex ({sha!r})")
            conflicts += 1
            continue
        if nbytes != res.get("sizeBytes"):
            problems.append(f"{rid}: journal bytes {nbytes} != manifest sizeBytes {res.get('sizeBytes')}")
            conflicts += 1
            continue
        if rec.get("sha256Expected") and rec["sha256Expected"] != res.get("sha256"):
            problems.append(f"{rid}: journal expected sha {rec['sha256Expected'][:12]}… != manifest sha {str(res.get('sha256'))[:12]}…")
            conflicts += 1
            continue
        if res.get("sha256AtVol8") == sha and res.get("vol8VerifiedAt") == rec.get("at"):
            skipped += 1
            continue
        res["sha256AtVol8"] = sha
        res["vol8VerifiedAt"] = rec.get("at") or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        res["vol8Bytes"] = nbytes
        updated += 1
        evidence.append({"id": rid, "bytes": nbytes, "sha256": res["sha256"],
                         "sha256AtVol8": sha, "verifiedAt": res["vol8VerifiedAt"], "source": source})

    filled = sum(1 for r in resources if r.get("sha256AtVol8"))
    print(f"records from {source}: {len(records)}  updated={updated} already={skipped} conflicts={conflicts}")
    print(f"manifest coverage: sha256AtVol8 {filled}/{len(resources)}")
    for p in problems[:20]:
        print(f"  ! {p}", file=sys.stderr)

    if args.dry_run:
        print("dry-run: manifest not written")
        return 0 if (updated or filled) else 2
    if not updated:
        return 2 if not problems else 3

    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                             encoding="utf-8", newline="\n")
    ev_dir = manifest_path.parent / "evidence"
    ev_dir.mkdir(parents=True, exist_ok=True)
    ev = ev_dir / f"lake-vol8-hashes-{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}.jsonl"
    ev.write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in evidence),
                  encoding="utf-8", newline="\n")
    print(f"wrote {manifest_path} (+{updated} rows) and {ev}")
    if args.require and filled < args.require:
        print(f"require {args.require}, only {filled} backfilled", file=sys.stderr)
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main())
