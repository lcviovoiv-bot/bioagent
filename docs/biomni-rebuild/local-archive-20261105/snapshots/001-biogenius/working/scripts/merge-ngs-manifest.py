#!/usr/bin/env python3
"""Merge the FASTQ-upstream index sidecars into each Tianhe reference manifest.

Each `<ref>/<species>/<build>/<kind>/.index.json` sidecar is written by
scripts/build-ngs-index.sh (one yhbatch job per kind) so concurrent jobs never
touch manifest.json. This script runs afterwards on the login node and copies
the sidecars into `indexes.bowtie2` / `indexes.bismark`, which is where
pipelines/tianhe/reference.py looks for them.

    python3 scripts/merge-ngs-manifest.py                     # whole ref tree
    python3 scripts/merge-ngs-manifest.py --only human/GRCh38  # one build

Idempotent: re-running only refreshes the entries it owns. A manifest is
rewritten through a temporary file, so a failed run leaves the original intact.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

KINDS = ("bowtie2", "bismark")
REF_ROOT_DEFAULT = os.environ.get("ZS_REF_ROOT", "/vol8/home/hnyy_lc/zhisheng-test/ref")


def index_ready(kind: str, path: str) -> bool:
    """bowtie2 records an index *prefix* (genome.1.bt2 …), Bismark records a directory."""
    if not path:
        return False
    if kind == "bowtie2":
        return any(Path(f"{path}.1.bt2{suffix}").is_file() for suffix in ("", "l"))
    if kind == "bismark":
        return (Path(path) / "Bisulfite_Genome" / "CT_conversion").is_dir()
    return Path(path).exists()


def merge_one(build_dir: Path, kinds: tuple[str, ...], dry_run: bool) -> list[str]:
    manifest = build_dir / "manifest.json"
    if not manifest.is_file():
        return [f"{build_dir}: 没有 manifest.json，跳过"]
    payload = json.loads(manifest.read_text(encoding="utf-8"))
    before = json.dumps(payload, sort_keys=True)
    indexes = payload.setdefault("indexes", {})
    sizes = payload.setdefault("sizes_bytes", {})
    changed: list[str] = []
    notes: list[str] = []
    for kind in kinds:
        sidecar = build_dir / kind / ".index.json"
        if not sidecar.is_file():
            notes.append(f"{build_dir.name}/{kind}: 没有 {kind}/.index.json（作业未完成或未提交）")
            continue
        entry = json.loads(sidecar.read_text(encoding="utf-8"))
        path = str(entry.get("path") or "")
        if not index_ready(kind, path):
            notes.append(f"{build_dir.name}/{kind}: sidecar 的索引不完整（{path}），不写入 manifest")
            continue
        record = {key: entry[key] for key in ("path", "tool", "status", "verify", "job", "seconds", "bytes") if key in entry}
        if indexes.get(kind) != record:
            indexes[kind] = record
            changed.append(kind)
        if isinstance(entry.get("bytes"), int) and sizes.get(kind) != entry["bytes"]:
            sizes[kind] = entry["bytes"]
    if json.dumps(payload, sort_keys=True) == before:
        return notes + ([] if not changed else [f"{build_dir}: 更新 {'/'.join(changed)}"])
    if dry_run:
        return notes + [f"{build_dir}: [dry-run] 将写入 {'/'.join(changed) or '无变化'}"]
    backup = manifest.with_suffix(".json.bak")
    tmp = manifest.with_suffix(".json.tmp")
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    tmp.write_text(text, encoding="utf-8")
    if not backup.exists():
        backup.write_text(manifest.read_text(encoding="utf-8"), encoding="utf-8")
    tmp.replace(manifest)
    return notes + [f"{build_dir}: 已写入 {', '.join(changed) or '无变化'}"]


def builds(root: Path, only: str) -> list[Path]:
    if only:
        target = root / only
        if not target.is_dir():
            raise SystemExit(f"{target} 不存在")
        return [target]
    found = sorted(path.parent for path in root.glob("*/*/manifest.json"))
    if not found:
        raise SystemExit(f"{root} 下没有 manifest.json")
    return found


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--ref-root", default=REF_ROOT_DEFAULT)
    parser.add_argument("--only", default="", help="species/build，例如 human/GRCh38")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv[1:])
    root = Path(args.ref_root)
    if not root.is_dir():
        raise SystemExit(f"参考根目录不存在：{root}")
    updated = 0
    for build_dir in builds(root, args.only):
        for line in merge_one(build_dir, KINDS, args.dry_run):
            if "已写入" in line:
                updated += 1
            print(line)
    print(f"完成：{updated} 个 manifest 写入新索引")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
