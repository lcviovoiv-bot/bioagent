#!/usr/bin/env python
"""Measure the biomni-oracle image's environment identity and its import surface.

Why this file exists
--------------------
`data/biomni-tools/tool-oracle-receipts.json` claims "146 receipts were produced in
python 3.12.16 on Linux / image `gcp-build/py3.12-oracle-v2`", but that image was only
ever referenced by tag and has since been deleted, so the claim cannot be re-checked.
`probe.py` is the machine-checkable half of the fix: it prints (and can write) a JSON
report whose every value is *measured inside the running container* -- python version,
platform, the sha256/count of `pip freeze`, and a real import attempt per package.

Nothing here is read from a document. If a value cannot be measured it is ``null``
and the reason is recorded; a probe that invents a value would be worse than no probe.

Usage
-----
    python /opt/oracle/probe.py                      # JSON on stdout
    python /opt/oracle/probe.py --out /opt/oracle/probe.json
    python /opt/oracle/probe.py --strict             # exit 1 if a required import fails

Exit codes: ``0`` report produced; ``1`` required import failed (with ``--strict``);
``2`` unexpected internal error.
"""

from __future__ import annotations

import argparse
import datetime as _datetime
import hashlib
import importlib
import json
import os
import platform
import sys
import time
from pathlib import Path
from typing import Any

SCHEMA = "biomni-oracle-probe/v1"
ORACLE_HOME = Path(os.environ.get("ORACLE_HOME", "/opt/oracle"))

# Packages the pinned baseline (`oracle-requirements.txt`) must provide: a failure here
# means the image is broken, not that "a domain module happens to be heavy".
REQUIRED: tuple[str, ...] = (
    "numpy",
    "pandas",
    "scipy",
    "matplotlib",
    "sklearn",
    "skimage",
    "Bio",
    "cv2",
    "requests",
    "tqdm",
    "langchain_core",
    "PyPDF2",
    "pymed",
    "nibabel",
    "networkx",
    "statsmodels",
    "bs4",
    "reportlab",
)

# Packages that are best-effort by design (see `oracle-besteffort.txt`). A missing
# entry here is an honest "this mirror cannot import that domain module", never an
# environment failure.
OPTIONAL: tuple[str, ...] = (
    "rdkit",
    "trackpy",
    "pykalman",
    "FlowCytometryTools",
    "gseapy",
    "nilearn",
    "pybiomart",
    "SimpleITK",
    "gget",
    "googlesearch",
    "torch",
    "scanpy",
)

# Third-party import names that domain modules pull in at module scope. Reported so a
# reader can see *why* a module would be un-importable without installing anything.
DOMAIN_IMPORT_MAP: dict[str, tuple[str, ...]] = {
    "biochemistry": ("Bio", "matplotlib", "numpy", "pandas", "scipy"),
    "bioengineering": ("matplotlib", "numpy", "pandas", "pykalman", "scipy", "skimage", "sklearn", "trackpy"),
    "bioimaging": ("SimpleITK", "matplotlib", "nibabel", "nilearn", "nnunet", "numpy", "requests", "torch"),
    "biophysics": ("cv2", "numpy", "pandas", "requests", "skimage"),
    "cancer_biology": ("FlowCytometryTools", "community", "gseapy", "networkx", "numpy", "pandas", "scipy", "sklearn"),
    "cell_biology": ("FlowCytometryTools", "cv2", "flowkit", "numpy", "pandas", "scipy", "skimage", "sklearn"),
    "database": ("Bio", "langchain_core", "requests"),
    "genetics": ("Bio", "matplotlib", "msprime", "numpy", "pandas", "pyliftover", "requests", "scipy", "torch"),
    "genomics": (
        "Bio", "accelerate", "cooler", "esm", "gget", "gseapy", "harmony", "langchain_core",
        "numpy", "pandas", "popv", "pybedtools", "pybiomart", "requests", "scanpy", "scipy",
        "scvi", "sklearn", "torch", "tqdm",
    ),
    "glycoengineering": (),
    "immunology": ("FlowCytometryTools", "cv2", "matplotlib", "numpy", "pandas", "scipy", "skimage", "trackpy"),
    "lab_automation": (),
    "literature": ("PyPDF2", "anthropic", "arxiv", "bs4", "googlesearch", "pymed", "requests", "scholarly"),
    "microbiology": ("RNA", "cellpose", "cv2", "matplotlib", "numpy", "pandas", "scipy", "skimage"),
    "molecular_biology": ("Bio", "bs4", "pandas", "requests"),
    "pathology": ("cv2", "matplotlib", "numpy", "pandas", "scipy", "skimage"),
    "pharmacology": ("DeepPurpose", "cv2", "matplotlib", "numpy", "pandas", "rdkit", "requests", "scipy", "skimage", "statsmodels", "tdc"),
    "physiology": ("SimpleITK", "cv2", "matplotlib", "nibabel", "numpy", "pandas", "scipy", "skimage"),
    "protocols": ("requests",),
    "support_tools": ("matplotlib",),
    "synthetic_biology": ("Bio", "libsbml", "matplotlib", "numpy", "reportlab", "requests", "scipy"),
    "systems_biology": ("Bio", "cobra", "numpy", "pandas", "scipy", "transformers"),
}


def _utc_now() -> str:
    """Return an RFC 3339 UTC timestamp with a ``Z`` suffix (second precision)."""
    return _datetime.datetime.now(_datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def measure_import(module_name: str) -> dict[str, Any]:
    """Import ``module_name`` and record whether it worked, how long it took, and its version.

    Args:
        module_name: Import name (e.g. ``skimage``), not the PyPI project name.

    Returns:
        A JSON-safe dict with ``ok`` (bool), ``version`` (str or None),
        ``error`` (str or None) and ``durationMs`` (int).
    """
    started = time.monotonic()
    record: dict[str, Any] = {"ok": False, "version": None, "error": None}
    try:
        module = importlib.import_module(module_name)
    except BaseException as exc:  # noqa: BLE001 - SystemExit from a broken module is real
        record["error"] = f"{type(exc).__name__}: {exc}"[:240]
    else:
        version = getattr(module, "__version__", None)
        if not isinstance(version, str):
            try:
                from importlib import metadata as _metadata

                dist_name = {
                    "Bio": "biopython",
                    "sklearn": "scikit-learn",
                    "skimage": "scikit-image",
                    "cv2": "opencv-python-headless",
                    "bs4": "beautifulsoup4",
                    "PyPDF2": "PyPDF2",
                }.get(module_name, module_name)
                version = _metadata.version(dist_name)
            except Exception:  # noqa: BLE001 - version is nice-to-have, not identity
                version = None
        record["version"] = version
        record["ok"] = True
    record["durationMs"] = int((time.monotonic() - started) * 1000)
    return record


def freeze_lines() -> list[str]:
    """Return ``pip freeze`` lines, computing them from installed metadata if needed.

    The image ships ``/opt/oracle/pip-freeze.txt`` at build time; when the file is
    missing (e.g. running this file outside the image) the frozen set is recomputed
    from ``importlib.metadata`` so the fingerprint is still measured, not assumed.
    """
    frozen = ORACLE_HOME / "pip-freeze.txt"
    if frozen.is_file():
        return [line.strip() for line in frozen.read_text(encoding="utf-8").splitlines() if line.strip()]
    try:
        from importlib import metadata as _metadata

        names = sorted(
            {dist.metadata["Name"] for dist in _metadata.distributions() if dist.metadata["Name"]},
            key=str.lower,
        )
        return [f"{name}=={_metadata.version(name)}" for name in names]
    except Exception:  # noqa: BLE001 - empty freeze must be visible, not crash the probe
        return []


def build_report() -> dict[str, Any]:
    """Assemble the full probe report. Every field is measured in this process."""
    imports: dict[str, dict[str, Any]] = {}
    for name in REQUIRED + tuple(n for n in OPTIONAL if n not in REQUIRED):
        imports[name] = measure_import(name)

    lines = freeze_lines()
    payload = "\n".join(lines) + ("\n" if lines else "")
    required_failed = [name for name in REQUIRED if not imports[name]["ok"]]
    optional_missing = [name for name in OPTIONAL if not imports[name]["ok"]]

    # Domain modules pull in a few import names that are not in REQUIRED/OPTIONAL
    # (e.g. ``community``, ``nnunet``, ``RNA``, ``libsbml``). Measure each name once and
    # report the extras separately so the required/optional tallies stay stable.
    cache: dict[str, dict[str, Any]] = dict(imports)
    extra_imports: dict[str, dict[str, Any]] = {}

    def import_ok(name: str) -> bool:
        """Return whether ``name`` imports, measuring it at most once per run."""
        record = cache.get(name)
        if record is None:
            record = measure_import(name)
            cache[name] = record
            extra_imports[name] = record
        return bool(record["ok"])

    modules: dict[str, dict[str, Any]] = {}
    for module_name, needed in sorted(DOMAIN_IMPORT_MAP.items()):
        missing = [dep for dep in needed if not import_ok(dep)]
        modules[module_name] = {
            "moduleLevelImports": list(needed),
            "missing": missing,
            "importable": not missing,
        }

    return {
        "schema": SCHEMA,
        "generatedAt": _utc_now(),
        "pythonVersion": platform.python_version(),
        "pythonImplementation": platform.python_implementation(),
        "pythonFull": sys.version.replace("\n", " "),
        "platform": platform.platform(),
        "libc": " ".join(platform.libc_ver()),
        "pipFreezeSha256": hashlib.sha256(payload.encode("utf-8")).hexdigest(),
        "pipFreezeCount": len(lines),
        "imports": imports,
        "extraImports": extra_imports,
        "modules": modules,
        "builder": {
            "host": os.environ.get("BUILD_HOST") or None,
            "docker": os.environ.get("BUILD_DOCKER") or None,
            "workflowRunId": os.environ.get("BUILD_WORKFLOW_RUN_ID") or None,
        },
        "oracleHome": str(ORACLE_HOME),
        "summary": {
            "requiredChecked": len(REQUIRED),
            "requiredFailed": required_failed,
            "requiredOk": not required_failed,
            "optionalChecked": len(OPTIONAL),
            "optionalMissing": optional_missing,
            "modulesImportable": sum(1 for row in modules.values() if row["importable"]),
            "modulesChecked": len(modules),
        },
    }


def main(argv: list[str] | None = None) -> int:
    """Parse arguments, build the report, print and optionally persist it."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", default=None, help="write the report to this path (JSON)")
    parser.add_argument("--json", action="store_true", help="print the report to stdout (default behaviour)")
    parser.add_argument("--strict", action="store_true", help="exit 1 when a required import fails")
    args = parser.parse_args(argv)

    try:
        report = build_report()
    except Exception as exc:  # noqa: BLE001 - a probe crash must be a distinct exit code
        print(f"probe failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2

    rendered = json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True)
    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(rendered + "\n", encoding="utf-8")
    if args.json or not args.out:
        print(rendered)

    summary = report["summary"]
    if summary["requiredFailed"]:
        message = f"required imports failed: {', '.join(summary['requiredFailed'])}"
        if args.strict:
            print(message, file=sys.stderr)
            return 1
        print(f"WARNING: {message}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
