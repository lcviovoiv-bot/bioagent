#!/usr/bin/env python3
"""Write (or verify) the upstream biomni content inventory.

The integration requirement is "do not skip anything from biomni". The executable
half of that promise lives in ``upstream_bridge.py`` (all 227 functions can be
called); this script produces the *content* half:

* ``data/biomni-tools/upstream-assets.json`` — the full manifest of every file in
  the vendored snapshot with size + sha256 + kind, plus the description coverage,
  the protocol corpus totals, the schema DB list and the runtime exclusions with
  their reasons.

Usage::

    python scripts/biomni-upstream-assets.py           # write + print summary
    python scripts/biomni-upstream-assets.py --check   # verify only, exit 2 on drift

``--check`` is meant for CI: it re-reads the tree, rebuilds the document and
compares it to the committed JSON without touching the working copy.

Standard library only; the heavy lifting is in
``services/biomni-worker/upstream_assets.py``.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
WORKER = ROOT / "services" / "biomni-worker"
OUTPUT = ROOT / "data" / "biomni-tools" / "upstream-assets.json"

sys.path.insert(0, str(WORKER))

import upstream_assets  # noqa: E402  (path must be set up first)


def label(path: pathlib.Path) -> str:
    """Repo-relative label for messages, falling back to the full path."""
    try:
        return path.relative_to(ROOT).as_posix()
    except ValueError:
        return path.as_posix()


def build() -> dict:
    """Return the document written to ``data/biomni-tools/upstream-assets.json``."""
    report = upstream_assets.coverage_report()
    report["files"] = upstream_assets.content_manifest()
    return report


def render(document: dict) -> str:
    """Deterministic JSON: sorted keys, UTF-8, two-space indent, trailing newline."""
    return json.dumps(document, ensure_ascii=False, indent=2, sort_keys=True) + "\n"


def summarise(document: dict) -> str:
    """Human-readable summary; the missing/orphan lists are truncated to 20 lines."""
    counts = document["counts"]
    lines = [
        f"snapshot files      : {counts['snapshotFiles']} ({counts['snapshotBytes']} bytes)",
        f"tool modules        : {counts['toolModules']} ({counts['toolFunctions']} functions)",
        f"description modules : {counts['descriptionModules']} ({counts['descriptionEntries']} entries)",
        f"coverage            : {counts['covered']} covered / "
        f"{counts['missing']} missing / {counts['orphans']} orphans",
        f"protocols           : {document['protocols']['total']} "
        f"(addgene {document['protocols']['addgene']}, "
        f"thermofisher {document['protocols']['thermofisher']})",
        f"schema databases    : {document['schemaDb']['count']}",
        f"runtime (excluded)  : {counts['runtimeFiles']} files",
        "kinds               : "
        + ", ".join(
            f"{kind}={bucket['files']}" for kind, bucket in document["kinds"].items()
        ),
        "missing descriptions: "
        + (", ".join(document["descriptions"]["missing"][:20]) or "<none>"),
        "orphan descriptions : "
        + (", ".join(document["descriptions"]["orphans"][:20]) or "<none>"),
    ]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--check",
        action="store_true",
        help="do not write; compare the committed JSON with the current tree (exit 2 on drift)",
    )
    args = parser.parse_args(argv)

    try:
        document = build()
    except upstream_assets.AssetUnavailable as exc:
        print(f"upstream assets unavailable: {exc}", file=sys.stderr)
        return 2

    payload = render(document)

    if args.check:
        if not OUTPUT.exists():
            print(f"missing inventory: {label(OUTPUT)}", file=sys.stderr)
            return 2
        committed_text = OUTPUT.read_text(encoding="utf-8").replace("\r\n", "\n")
        try:
            committed = json.loads(committed_text)
        except json.JSONDecodeError as exc:
            print(f"unreadable inventory {label(OUTPUT)}: {exc}", file=sys.stderr)
            return 2
        if committed != json.loads(payload):
            print(
                f"inventory drift: {label(OUTPUT)} does not match the upstream tree.\n"
                "Re-run `python scripts/biomni-upstream-assets.py` and commit the result.",
                file=sys.stderr,
            )
            return 2
        print(f"inventory up to date: {label(OUTPUT)}")
        return 0

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(payload)
    print(summarise(document))
    print(f"wrote {label(OUTPUT)} ({len(payload)} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
