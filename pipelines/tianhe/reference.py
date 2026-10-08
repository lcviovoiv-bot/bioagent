#!/usr/bin/env python3
"""Resolve STAR genomeDir + GTF from a Tianhe species manifest.

Layout (override the root with TIANHE_REF_ROOT / ZS_REF_ROOT):

    <root>/<species>/<build>/manifest.json

manifest.json paths are relative to that build directory unless absolute:

    {"species","build","fasta","gtf","star","hisat2","salmon","bwa"}

`star` is the STAR --genomeDir. `gtf` is the annotation passed to featureCounts.
Missing manifest, missing keys, or missing files exit non-zero. E. coli falls
back to the legacy <root>/star_index + <root>/genes.gtf only when the requested
species is ecoli and that legacy pair exists. Human and the other species never
silently use the E. coli index.
"""

from __future__ import annotations

import argparse
import json
import os
import shlex
import sys
from pathlib import Path

DEFAULT_ROOT = "/vol8/home/hnyy_lc/zhisheng-test/ref"


def ref_root(explicit: str | None) -> Path:
    raw = (
        explicit
        or os.environ.get("ZS_REF_ROOT")
        or os.environ.get("TIANHE_REF_ROOT")
        or os.environ.get("REF_DIR")
        or DEFAULT_ROOT
    )
    return Path(raw).expanduser()


def load_genome_json(data_dir: Path | None) -> dict:
    if data_dir is None:
        return {}
    path = data_dir / "code" / "genome.json"
    if not path.is_file():
        return {}
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise SystemExit(f"code/genome.json 不是合法 JSON：{exc}") from exc
    return payload if isinstance(payload, dict) else {}


def resolve_rel(base: Path, value: object) -> Path | None:
    if not isinstance(value, str) or not value.strip():
        return None
    path = Path(value.strip())
    if path.is_absolute():
        return path
    return base / path


def legacy_ecoli(root: Path) -> dict | None:
    star = root / "star_index"
    gtf = root / "genes.gtf"
    if star.is_dir() and gtf.is_file():
        return {
            "species": "ecoli",
            "build": "K-12",
            "star": str(star),
            "gtf": str(gtf),
            "legacy": True,
        }
    return None


def resolve(species: str, build: str, root: Path) -> dict:
    species = species.strip()
    build = build.strip()
    if not species or not build:
        raise SystemExit("未指定物种或基因组版本，拒绝选择参考（不会默认使用大肠杆菌）。")
    manifest = root / species / build / "manifest.json"
    if not manifest.is_file():
        if species == "ecoli":
            legacy = legacy_ecoli(root)
            if legacy:
                return legacy
        raise SystemExit(
            f"参考基因组未就绪：未找到 {species}/{build} 的 manifest.json（{manifest}）。"
            "该物种索引缺失或仍在构建，请稍后再提交。不会回退到大肠杆菌索引。"
        )
    try:
        payload = json.loads(manifest.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise SystemExit(f"manifest.json 无法解析：{manifest}：{exc}") from exc
    if not isinstance(payload, dict):
        raise SystemExit(f"manifest.json 必须是对象：{manifest}")
    base = manifest.parent
    star = resolve_rel(base, payload.get("star"))
    gtf = resolve_rel(base, payload.get("gtf"))
    missing = []
    if star is None:
        missing.append("star")
    elif not star.is_dir():
        missing.append(f"star 目录不存在（{star}）")
    if gtf is None:
        missing.append("gtf")
    elif not gtf.is_file():
        missing.append(f"gtf 文件不存在（{gtf}）")
    if missing:
        raise SystemExit(
            f"参考基因组未就绪：{species}/{build} 的 manifest 缺少或指向不存在的 {', '.join(missing)}。"
            "不会回退到大肠杆菌索引。"
        )
    return {
        "species": str(payload.get("species") or species),
        "build": str(payload.get("build") or build),
        "star": str(star),
        "gtf": str(gtf),
        "manifest": str(manifest),
        "legacy": False,
    }


def emit(result: dict, fmt: str) -> None:
    if fmt == "json":
        print(json.dumps(result, ensure_ascii=False))
        return
    for key, env in (("star", "STAR_GENOME"), ("gtf", "GTF"), ("species", "SPECIES"), ("build", "BUILD")):
        print(f"{env}={shlex.quote(str(result[key]))}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Resolve a Tianhe species reference manifest")
    parser.add_argument("--species", default=os.environ.get("ZS_SPECIES", ""))
    parser.add_argument("--build", default=os.environ.get("ZS_GENOME_BUILD", ""))
    parser.add_argument("--root", default="")
    parser.add_argument("--data-dir", default=os.environ.get("ZS_SCRATCH_DIR") or os.environ.get("DATA_DIR") or "")
    parser.add_argument("--format", choices=("shell", "json"), default="shell")
    args = parser.parse_args(argv)
    data_dir = Path(args.data_dir) if args.data_dir else None
    genome = load_genome_json(data_dir)
    species = args.species or str(genome.get("species") or "")
    build = args.build or str(genome.get("genomeBuild") or genome.get("build") or "")
    root = ref_root(args.root or str(genome.get("refRoot") or ""))
    result = resolve(species, build, root)
    emit(result, args.format)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except BrokenPipeError:
        raise SystemExit(0)
