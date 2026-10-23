#!/usr/bin/env python3
"""Bounded, read-only dependency version inventory for routed BioAgent tools.

Purpose
-------
Answer "what Python distributions do the routed (Tianhe-side) BioAgent tools
depend on, and which of those are installed here?" *without* importing any
heavy scientific package, without touching the network, and without probing a
GPU.

Contract
--------
* Standard library only: :mod:`importlib.metadata`.
* The allowlist below is the ONLY set of distribution names that is queried.
  Anything not listed is never looked up. Nothing is installed, downloaded, or
  executed. No scientific module is imported.
* A distribution that is not installed is reported as ``null`` (unknown here),
  never guessed and never auto-installed.

This deliberately is *not* proof that a tool runs end-to-end: an installed
version string cannot prove the tool executes, and a missing version only means
"absent from this environment", not "broken everywhere". Run it against a real
Tianhe environment to get that environment's inventory.
"""

from __future__ import annotations

import importlib.metadata
import json
import sys
from typing import Dict, Optional

# ---------------------------------------------------------------------------
# Explicit, bounded allowlist. Keys are routed tool names (must match the
# vendored registry), values are the Python distribution names those tools need
# on the Tianhe side. Keep this in sync manually; do not derive it by importing
# the tool modules (which would pull in torch/scvi/etc.).
# ---------------------------------------------------------------------------
DEPENDENCY_ALLOWLIST: Dict[str, list[str]] = {
    "create_scvi_embeddings_scRNA": ["scvi-tools", "scanpy", "anndata"],
    "annotate_celltype_scRNA": ["scanpy", "anndata", "celltypist"],
    "perform_chipseq_peak_calling_with_macs2": ["macs2"],
    "generate_gene_embeddings_with_ESM_models": ["fair-esm", "torch"],
    "run_python_repl": [],
    "design_knockout_sgrna": [],
}


def installed_version(distribution: str) -> Optional[str]:
    """Return the installed version string, or ``None`` if not installed.

    Uses ``importlib.metadata.version`` which reads package metadata only; it
    never imports the target package.
    """
    try:
        return importlib.metadata.version(distribution)
    except importlib.metadata.PackageNotFoundError:
        return None


def inventory(allowlist: Optional[Dict[str, list[str]]] = None) -> Dict[str, dict]:
    """Probe only the given allowlist and return a bounded version inventory."""
    table = allowlist if allowlist is not None else DEPENDENCY_ALLOWLIST
    result: Dict[str, dict] = {}
    for tool in sorted(table):
        distributions = table[tool]
        versions = {dist: installed_version(dist) for dist in distributions}
        result[tool] = {
            "pythonDependencies": versions,
            # Complete is true only when every declared dependency is present.
            "complete": bool(distributions) and all(v is not None for v in versions.values()),
            "bounded": True,
        }
    return result


def main(argv: list[str] | None = None) -> int:
    args = argv if argv is not None else sys.argv[1:]
    if args and args[0] == "--list":
        for tool in sorted(DEPENDENCY_ALLOWLIST):
            print(tool)
        return 0

    selected: Optional[str] = None
    if args and args[0] == "--tool":
        if len(args) < 2:
            print("usage: tool-dependency-inventory.py [--list | --tool NAME]", file=sys.stderr)
            return 2
        selected = args[1]

    allowlist = (
        {selected: DEPENDENCY_ALLOWLIST[selected]}
        if selected is not None and selected in DEPENDENCY_ALLOWLIST
        else (DEPENDENCY_ALLOWLIST if selected is None else {})
    )

    print(json.dumps(inventory(allowlist), ensure_ascii=False, sort_keys=True, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
