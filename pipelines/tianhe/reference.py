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


def _first_str(*values: object) -> str | None:
    for value in values:
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def manifest_paths(payload: dict) -> dict[str, str | None]:
    """Normalize a Tianhe species manifest into flat tool paths.

    Real manifests nest paths under ``files`` and ``indexes.<tool>.path``
    (see ``zhisheng-test/ref``). The older flat form (``star``/``gtf``/
    ``fasta``/``bwa`` as top-level keys) is still accepted for legacy builds
    and the local contract tests.
    """
    files = payload.get("files") if isinstance(payload.get("files"), dict) else {}
    indexes = payload.get("indexes") if isinstance(payload.get("indexes"), dict) else {}
    feature_counts = payload.get("featureCounts") if isinstance(payload.get("featureCounts"), dict) else {}

    def index_path(name: str) -> str | None:
        entry = indexes.get(name)
        return entry.get("path") if isinstance(entry, dict) else None

    return {
        "fasta": _first_str(payload.get("fasta"), files.get("genome_fasta"), files.get("fasta")),
        "gtf": _first_str(payload.get("gtf"), files.get("gtf"), feature_counts.get("gtf")),
        "star": _first_str(payload.get("star"), index_path("star")),
        "bwa": _first_str(payload.get("bwa"), index_path("bwa")),
        "hisat2": _first_str(payload.get("hisat2"), index_path("hisat2")),
        "salmon": _first_str(payload.get("salmon"), index_path("salmon")),
        "bowtie2": _first_str(payload.get("bowtie2"), index_path("bowtie2")),
        "bismark": _first_str(payload.get("bismark"), index_path("bismark")),
    }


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


_INDEX_SUFFIXES = (".bwt.2bit.64", ".0123", ".amb", ".ann", ".bwt", ".pac", ".sa")
_BWA_SUFFIXES = (".amb", ".ann", ".bwt", ".pac", ".sa")
_MEM2_SUFFIXES = (".0123", ".amb", ".ann", ".bwt.2bit.64", ".pac")


def open_manifest(species: str, build: str, root: Path) -> tuple[Path, dict, Path]:
    manifest = root / species / build / "manifest.json"
    if not manifest.is_file():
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
    return manifest.parent, payload, manifest


def index_kinds(prefix: Path) -> set[str]:
    kinds: set[str] = set()
    if all(Path(str(prefix) + suffix).is_file() for suffix in _BWA_SUFFIXES):
        kinds.add("bwa")
    if all(Path(str(prefix) + suffix).is_file() for suffix in _MEM2_SUFFIXES):
        kinds.add("mem2")
    return kinds


def _prefix_from_index_file(path: Path) -> Path | None:
    name = path.name
    for suffix in _INDEX_SUFFIXES:
        if name.endswith(suffix) and len(name) > len(suffix):
            return path.parent / name[: -len(suffix)]
    return None


def prefixes_for(path: Path) -> list[tuple[Path, set[str]]]:
    found: dict[Path, set[str]] = {}
    if path.is_dir():
        children = sorted(path.iterdir(), key=lambda item: item.name)
    else:
        children = []
        kinds = index_kinds(path)
        if kinds:
            return [(path, kinds)]
    for child in children:
        if not child.is_file():
            continue
        prefix = _prefix_from_index_file(child)
        if prefix is None:
            continue
        kinds = index_kinds(prefix)
        if kinds:
            found[prefix] = kinds
    return sorted(found.items(), key=lambda item: str(item[0]))


def resolve_variant_refs(species: str, build: str, root: Path) -> dict:
    """FASTA plus any BWA / BWA-MEM2 index declared for WGS/WES.

    Does not require STAR or GTF, and never falls back to the E. coli STAR tree.
    An empty prefix list is allowed: BAM calling needs only the FASTA, and the
    caller decides whether FASTQ can proceed.
    """
    species = species.strip()
    build = build.strip()
    if not species or not build:
        raise SystemExit("未指定物种或基因组版本，拒绝选择参考（不会默认使用大肠杆菌）。")
    base, payload, manifest = open_manifest(species, build, root)
    paths = manifest_paths(payload)
    fasta = resolve_rel(base, paths["fasta"])
    if fasta is None or not fasta.is_file():
        raise SystemExit(
            f"参考基因组未就绪：{species}/{build} 的 manifest 缺少 fasta。"
            "WGS/WES 呼叫需要未压缩的 FASTA。不会回退到大肠杆菌索引，也不会返回占位位点。"
        )
    if fasta.name.endswith(".gz"):
        raise SystemExit("压缩的 FASTA 未接入。请在 manifest 中提供未压缩的 fasta。")
    prefixes: list[tuple[Path, set[str]]] = []
    bwa_path = resolve_rel(base, paths["bwa"])
    if bwa_path is not None:
        prefixes = prefixes_for(bwa_path)
    if not prefixes:
        fasta_kinds = index_kinds(fasta)
        if fasta_kinds:
            prefixes = [(fasta, fasta_kinds)]
    return {
        "species": str(payload.get("species") or species),
        "build": str(payload.get("build") or build),
        "fasta": str(fasta),
        "prefixes": [{"prefix": str(prefix), "kinds": sorted(kinds)} for prefix, kinds in prefixes],
        "manifest": str(manifest),
    }


def variant_refs_for_data(data_dir: Path | None) -> dict:
    genome = load_genome_json(data_dir)
    species = os.environ.get("ZS_SPECIES", "").strip() or str(genome.get("species") or "")
    build = os.environ.get("ZS_GENOME_BUILD", "").strip() or str(genome.get("genomeBuild") or genome.get("build") or "")
    explicit = str(genome.get("refRoot") or "").strip()
    return resolve_variant_refs(species, build, ref_root(explicit or None))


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
    base, payload, manifest_path = open_manifest(species, build, root)
    paths = manifest_paths(payload)
    star = resolve_rel(base, paths["star"])
    gtf = resolve_rel(base, paths["gtf"])
    fasta = resolve_rel(base, paths["fasta"])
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
    result = {
        "species": str(payload.get("species") or species),
        "build": str(payload.get("build") or build),
        "star": str(star),
        "gtf": str(gtf),
        "manifest": str(manifest),
        "legacy": False,
    }
    if fasta is not None and fasta.is_file():
        result["fasta"] = str(fasta)
    return result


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
