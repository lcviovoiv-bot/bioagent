#!/usr/bin/env python3
"""Isolation proof harness for the organization authorization matrix test.

WB3 / WB-COMBINATION-10R — reproduce and prove the DATABASE_URL inheritance
isolation for `tests/organization-authorization-matrix.test.ts`.

The matrix test must create its own temp DB *and* switch to it before the
Prisma singleton (and any production singleton) is imported. This harness is the
*external* side of that contract:

  1. It creates a synthetic sentinel SQLite DB ``A`` with a marker table.
  2. It records A's exact bytes and directory listing.
  3. It runs the matrix test as a subprocess with ``DATABASE_URL=A`` inherited,
     exactly as a CI runner or parent harness would.
  4. It asserts A's bytes and directory are unchanged (the test must never touch
     A) and that the matrix test itself passed.

The harness must NOT pre-create or pre-set the matrix test's own DB ``B`` —
doing so would mask the very defect it is meant to prove. The matrix test is
responsible for switching to B before importing Prisma.

Exit codes: 0 = isolation proven (A untouched + matrix passed); 1 = defect
reproduced (matrix failed under inherited URL, or A was mutated).
"""
from __future__ import annotations

import argparse
import hashlib
import os
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

# The matrix test file, relative to the repo root.
MATRIX_TEST = "tests/organization-authorization-matrix.test.ts"


def _repo_root() -> Path:
    # This script lives at <repo>/scripts/check-organization-matrix-isolation.py.
    return Path(__file__).resolve().parents[1]


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _dir_snapshot(directory: Path) -> dict[str, str]:
    """Map of filename -> sha256 for every file under *directory*."""
    return {
        str(p.relative_to(directory)): _sha256(p)
        for p in sorted(directory.rglob("*"))
        if p.is_file()
    }


def _create_sentinel(directory: Path) -> Path:
    path = directory / "sentinel.db"
    conn = sqlite3.connect(str(path))
    conn.execute("CREATE TABLE sentinel_marker (id INTEGER PRIMARY KEY, note TEXT)")
    conn.execute("INSERT INTO sentinel_marker VALUES (1, 'original-sentinel-A')")
    conn.commit()
    conn.close()
    return path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--node", default=None,
        help="Node executable (defaults to the one on PATH).",
    )
    parser.add_argument(
        "--tsx", default=None,
        help="tsx binary path (defaults to <repo>/node_modules/.bin/tsx).",
    )
    parser.add_argument(
        "--keep", action="store_true",
        help="Keep the sentinel directory on failure for inspection.",
    )
    args = parser.parse_args()

    root = _repo_root()
    matrix = root / MATRIX_TEST
    if not matrix.exists():
        print(f"matrix test not found: {matrix}", file=sys.stderr)
        return 1

    sentinel_dir = Path(tempfile.mkdtemp(prefix="wb3-matrix-isolation-"))
    sentinel = _create_sentinel(sentinel_dir)
    sentinel_url = f"file:{str(sentinel).replace(os.sep, '/')}"

    before_hash = _sha256(sentinel)
    before_dir = _dir_snapshot(sentinel_dir)

    node = args.node or os.environ.get("NODE") or "node"
    # tsx's ESM CLI entry, run through node for cross-platform reliability
    # (node_modules/.bin/tsx is a shell shim / .cmd on Windows).
    tsx_cli = args.tsx or str(root / "node_modules" / "tsx" / "dist" / "cli.mjs")

    env = dict(os.environ)
    env["DATABASE_URL"] = sentinel_url
    env["NODE_ENV"] = "test"
    env["BIOGENIUS_TEST_MODE"] = "1"

    print(f"sentinel: {sentinel}")
    print(f"DATABASE_URL (inherited): {sentinel_url}")
    print(f"running matrix test under inherited DATABASE_URL ...")

    proc = subprocess.run(
        [
            node, tsx_cli,
            "--import", "./scripts/test-env.ts",
            "--test", "--test-concurrency=1",
            MATRIX_TEST,
        ],
        env=env,
        cwd=str(root),
    )

    after_hash = _sha256(sentinel)
    after_dir = _dir_snapshot(sentinel_dir)

    # 1. The sentinel DB bytes must be unchanged (the test never wrote to A).
    bytes_unchanged = after_hash == before_hash
    # 2. No new files may appear in the sentinel directory (no journal/wal leak).
    dir_unchanged = after_dir == before_dir

    print(f"matrix test exit: {proc.returncode}")
    print(f"sentinel bytes unchanged: {bytes_unchanged}")
    print(f"sentinel dir unchanged: {dir_unchanged}")

    if not args.keep and bytes_unchanged and dir_unchanged:
        import shutil
        shutil.rmtree(sentinel_dir, ignore_errors=True)

    if proc.returncode != 0:
        print("DEFECT REPRODUCED: matrix test failed under inherited DATABASE_URL", file=sys.stderr)
        return 1
    if not bytes_unchanged or not dir_unchanged:
        print("DEFECT: matrix test mutated the inherited sentinel DB/dir", file=sys.stderr)
        return 1

    print("ISOLATION PROVEN: sentinel A untouched, matrix test passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
