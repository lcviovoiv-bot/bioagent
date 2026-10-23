#!/usr/bin/env python3
"""Bounded, read-only dependency inventory and strict readiness check for routed BioAgent tools.

Purpose
-------
Answer "which Python distributions do the routed (Tianhe-side) BioAgent tools
depend on, and which of those are installed *in this environment*?" — without
importing any heavy scientific package, without touching the network, and
without probing a GPU.

Two modes (frozen contract)
---------------------------
* ``inventory`` (default, or ``--inventory``): report what is installed here.
  This is informational only; it always exits 0 unless the arguments are
  invalid. "Installed here" never proves a tool runs end-to-end.
* ``strict`` (``--strict``): fail-closed readiness check. It exits 0 only when
  *every* selected tool reports ``ready`` (all of its declared distributions
  are present). A tool with no declared dependency surface reports
  ``unsupported`` and is therefore **not** ready. Never treat the process exit
  code alone as "ready" — read the JSON ``ready`` / per-tool ``status`` fields,
  which are the authoritative result.

Environment selection
---------------------
The inventory probes the *current* interpreter (``sys.executable``) via
:mod:`importlib.metadata` — a read-only lookup of installed distribution
metadata. To probe a different environment, run this script with that
environment's interpreter (e.g. ``<venv>/bin/python tool-dependency-inventory.py``),
not by pointing a flag at it. Command presence (``which``/``shutil.which``) is
never used to prove a version or runtime.

Exit codes (frozen)
-------------------
* 0  success (inventory/list/help, or strict with everything ready)
* 2  usage error (unknown option, missing value, duplicate/conflicting flags,
      unknown tool name, illegal positional). The message is FIXED and never
      echoes the offending argument or any environment variable.
* 3  strict mode: at least one selected tool is not ``ready``.
* 4  unexpected internal error (also a fixed safe message).

Security
--------
The dependency allowlist below is the ONLY set of distribution names ever
queried. Nothing is installed, downloaded, imported (beyond the stdlib), or
executed. The JSON output never includes environment variables, prompts, paths
beyond the interpreter identity, or any credentials.

This deliberately is *not* proof that a tool runs end-to-end: an installed
version string cannot prove the tool executes, and a missing version only means
"absent from this environment", not "broken everywhere". Run it against a real
Tianhe environment to get that environment's inventory.
"""

from __future__ import annotations

import importlib.metadata
import json
import platform
import sys
from typing import Dict, List, Optional, Tuple

# ---------------------------------------------------------------------------
# Explicit, bounded allowlist. Keys are routed tool names (must match the
# vendored registry), values are the Python distribution names those tools need
# on the Tianhe side. Keep this in sync manually; do not derive it by importing
# the tool modules (which would pull in torch/scvi/etc.).
# ---------------------------------------------------------------------------
DEPENDENCY_ALLOWLIST: Dict[str, List[str]] = {
    "create_scvi_embeddings_scRNA": ["scvi-tools", "scanpy", "anndata"],
    "annotate_celltype_scRNA": ["scanpy", "anndata", "celltypist"],
    "perform_chipseq_peak_calling_with_macs2": ["macs2"],
    "generate_gene_embeddings_with_ESM_models": ["fair-esm", "torch"],
    "run_python_repl": [],
    "design_knockout_sgrna": [],
}

# Frozen exit codes.
EXIT_OK = 0
EXIT_USAGE = 2
EXIT_NOT_READY = 3
EXIT_ERROR = 4

# Fixed, safe error messages. These are constants so a rejected argument (which
# may be a path or otherwise sensitive) is never echoed to the terminal.
SAFE_USAGE_ERROR = "tool-dependency-inventory: usage error"
SAFE_NOT_READY = "tool-dependency-inventory: not ready"
SAFE_INTERNAL_ERROR = "tool-dependency-inventory: internal error"

USAGE = (
    "usage: tool-dependency-inventory.py [--help] [--list | --inventory | --strict] [--tool NAME]\n"
    "\n"
    "Modes (mutually exclusive):\n"
    "  --list        print sorted routed tool names, exit 0\n"
    "  --inventory   (default) print dependency version inventory, exit 0\n"
    "  --strict      fail-closed readiness; exit 0 only if all selected tools ready,\n"
    "                exit 3 otherwise (read JSON 'ready'/'status', not just exit code)\n"
    "\n"
    "Options:\n"
    "  --tool NAME   restrict to one registered tool (may combine with --inventory/--strict)\n"
    "  --help, -h    print this help and exit 0\n"
    "\n"
    "Exit codes: 0 ok · 2 usage error · 3 not ready (strict) · 4 internal error\n"
)


class UsageError(Exception):
    """Raised for any invalid invocation; the caller prints the fixed message."""


def installed_version(distribution: str) -> Optional[str]:
    """Return the installed version string, or ``None`` if not installed.

    Uses ``importlib.metadata.version`` which reads package metadata only; it
    never imports the target package. A corrupt/unreadable metadata record is
    treated as absent (fail-closed) rather than crashing the probe.
    """
    try:
        return importlib.metadata.version(distribution)
    except Exception:
        return None


def dependency_status(distribution: str) -> Dict[str, Optional[str]]:
    version = installed_version(distribution)
    return {"status": "present" if version is not None else "missing", "version": version}


def tool_entry(distributions: List[str]) -> Dict[str, object]:
    """Project one tool to an honest readiness entry with an explainable reason."""
    deps = {dist: dependency_status(dist) for dist in distributions}
    if not distributions:
        status = "unsupported"
        reason = "tool declares no Python dependencies; inventory cannot assess readiness"
    elif all(dep["status"] == "present" for dep in deps.values()):
        status = "ready"
        reason = "all declared dependencies present (dependency presence only, not execution proof)"
    else:
        status = "missing"
        reason = "one or more declared dependencies missing"
    return {
        "status": status,
        "reason": reason,
        "complete": bool(distributions) and all(dep["status"] == "present" for dep in deps.values()),
        "bounded": True,
        "pythonDependencies": deps,
    }


def inventory(allowlist: Optional[Dict[str, List[str]]] = None) -> Dict[str, dict]:
    """Probe only the given allowlist and return a bounded version inventory."""
    table = allowlist if allowlist is not None else DEPENDENCY_ALLOWLIST
    return {tool: tool_entry(table[tool]) for tool in sorted(table)}


def environment() -> Dict[str, str]:
    """Identity of the probed environment. Deliberately excludes environment
    variables (which may carry secrets); only the interpreter/OS identity is
    returned, which is exactly what downstream auditing needs to attribute a
    result to a concrete environment."""
    return {
        "platform": platform.platform(),
        "pythonExecutable": sys.executable,
        "pythonVersion": platform.python_version(),
        "pythonImplementation": platform.python_implementation(),
    }


def build_report(mode: str, allowlist: Dict[str, List[str]]) -> Dict[str, object]:
    tools = {tool: tool_entry(allowlist[tool]) for tool in sorted(allowlist)}
    ready = bool(tools) and all(entry["status"] == "ready" for entry in tools.values())
    return {
        "mode": mode,
        "ready": ready,
        "bounded": True,
        "environment": environment(),
        "tools": tools,
    }


def parse_args(argv: List[str]) -> Tuple[str, Optional[str]]:
    """Parse a frozen, strict grammar.

    Returns ``(mode, selected_tool)``. Raises ``UsageError`` for unknown
    options, missing values, duplicate flags, conflicting flags, or illegal
    positional arguments — nothing is ever silently ignored.
    """
    mode = "inventory"
    selected: Optional[str] = None
    mode_seen = False
    list_seen = False
    tool_seen = False

    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg in ("-h", "--help"):
            if len(argv) != 1:
                raise UsageError()
            return ("help", None)
        if arg == "--list":
            if mode_seen or list_seen or tool_seen:
                raise UsageError()
            list_seen = True
            mode_seen = True
            mode = "list"
        elif arg in ("--inventory", "--strict"):
            if mode_seen or list_seen:
                raise UsageError()
            mode_seen = True
            mode = "inventory" if arg == "--inventory" else "strict"
        elif arg == "--tool":
            if tool_seen or list_seen:
                raise UsageError()
            if index + 1 >= len(argv):
                raise UsageError()
            value = argv[index + 1]
            if value.startswith("--"):
                raise UsageError()
            tool_seen = True
            selected = value
            index += 1
        else:
            # Unknown option or unexpected positional argument.
            raise UsageError()
        index += 1

    return (mode, selected)


def main(argv: Optional[List[str]] = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    try:
        mode, selected = parse_args(args)
    except UsageError:
        print(SAFE_USAGE_ERROR, file=sys.stderr)
        return EXIT_USAGE

    if mode == "help":
        print(USAGE, end="")
        return EXIT_OK

    if mode == "list":
        for tool in sorted(DEPENDENCY_ALLOWLIST):
            print(tool)
        return EXIT_OK

    if selected is not None and selected not in DEPENDENCY_ALLOWLIST:
        print(SAFE_USAGE_ERROR, file=sys.stderr)
        return EXIT_USAGE

    allowlist = (
        {selected: DEPENDENCY_ALLOWLIST[selected]}
        if selected is not None
        else DEPENDENCY_ALLOWLIST
    )

    try:
        report = build_report(mode, allowlist)
    except Exception:
        print(SAFE_INTERNAL_ERROR, file=sys.stderr)
        return EXIT_ERROR

    print(json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2))

    if mode == "strict":
        return EXIT_OK if report["ready"] else EXIT_NOT_READY
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
