"""Compare the repo's Biomni OSS snapshot with upstream HEAD (0.0.8).

Usage:
    python verify_upstream.py <snapshot_dir> <upstream_dir>

Text files are normalized to LF before hashing; binary files are hashed raw.
"""
import hashlib
import os
import sys


def digest(path: str) -> str:
    raw = open(path, "rb").read()
    if b"\x00" in raw[:2000]:
        return hashlib.sha256(raw).hexdigest()
    return hashlib.sha256(raw.replace(b"\r\n", b"\n")).hexdigest()


def index(root: str) -> dict:
    out = {}
    for dirpath, dirnames, filenames in os.walk(root):
        if ".git" in dirpath.split(os.sep):
            continue
        for name in filenames:
            p = os.path.join(dirpath, name)
            out[os.path.relpath(p, root)] = p
    return out


def main() -> int:
    snap, up = sys.argv[1], sys.argv[2]
    a, b = index(snap), index(up)
    only_a = sorted(set(a) - set(b))
    only_b = sorted(set(b) - set(a))
    diff = [k for k in set(a) & set(b) if digest(a[k]) != digest(b[k])]
    print(f"snapshot files: {len(a)}  upstream files: {len(b)}")
    print(f"only in snapshot: {len(only_a)}  only in upstream: {len(only_b)}  content diff: {len(diff)}")
    for k in diff[:20]:
        print("  diff:", k, os.path.getsize(a[k]), "vs", os.path.getsize(b[k]))
    return 0 if not (only_a or only_b or diff) else 1


if __name__ == "__main__":
    raise SystemExit(main())
