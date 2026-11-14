#!/usr/bin/env python3
"""Which offline mirrors must never be replaced by their upstream function?

`bind_upstream()` binds a mirror to the upstream function whenever the
signatures match. That is the strongest form of parity, but it is wrong for any
tool whose *upstream* implementation performs network I/O: inside the A1 sandbox
there is no egress, so binding trades a frozen, offline-correct mirror for a
call that hangs until the request timeout.

This script produces the evidence for `offline_tools.UPSTREAM_NEEDS_NETWORK`:

  python scripts/parity-network-tools.py            # JSON on stdout
  python scripts/parity-network-tools.py --check    # exit 1 if the constant is stale

It is a static AST pass over the pinned upstream tree -- it never imports
upstream, never opens a socket and never executes tool code. The scan follows
the intra-module call closure, so a helper such as
``get_pylabrobot_documentation_liquid -> _load_pylabrobot_tutorial_content``
is caught even though only the helper calls ``urlopen``.

Usage in CI is `--check`: it fails when a tool that needs the network is about
to be bound, or when the constant lists a tool that no longer needs it.
"""
from __future__ import annotations

import argparse
import ast
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORKER = ROOT / "services" / "biomni-worker"
UPSTREAM_ROOT = ROOT / "upstream" / "biomni"

#: Function calls that reach the network by themselves.
NETWORK_CALLS = {"urlopen", "urlretrieve", "build_opener", "Request"}
#: Import roots whose attribute calls count as network access (requests.get ...).
NETWORK_MODULES = {
    "urllib", "urllib3", "requests", "httpx", "aiohttp", "socket", "http",
    "ftplib", "paramiko", "boto3", "botocore", "openai", "anthropic",
    "synapseclient",
}


def registry() -> list[tuple[str, str]]:
    """(tool, upstream_module) pairs, read from the registry literal itself."""
    tree = ast.parse((WORKER / "offline_tools.py").read_text(encoding="utf-8"))
    pairs: list[tuple[str, str]] = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.AnnAssign, ast.Assign)):
            continue
        target = node.target if isinstance(node, ast.AnnAssign) else (
            node.targets[0] if len(node.targets) == 1 else None)
        if not isinstance(target, ast.Name) or not isinstance(node.value, ast.Tuple):
            continue
        if not any(key in target.id for key in ("OFFLINE_TOOLS", "MIRRORS", "FAIL_CLOSED")):
            continue
        for element in node.value.elts:
            if not isinstance(element, ast.Dict):
                continue
            fields = {}
            for key, value in zip(element.keys, element.values):
                if isinstance(key, ast.Constant) and isinstance(value, ast.Constant):
                    fields[key.value] = value.value
            if "name" in fields and "upstream_module" in fields:
                pairs.append((fields["name"], fields["upstream_module"]))
    seen: set[str] = set()
    unique = []
    for name, module in pairs:
        if name in seen:
            continue
        seen.add(name)
        unique.append((name, module))
    return unique


def network_hits(node: ast.AST) -> set[str]:
    hits: set[str] = set()
    for child in ast.walk(node):
        if isinstance(child, ast.Import):
            for alias in child.names:
                if alias.name.split(".")[0] in NETWORK_MODULES:
                    hits.add(f"import:{alias.name}")
        elif isinstance(child, ast.ImportFrom) and child.module:
            if child.module.split(".")[0] in NETWORK_MODULES:
                hits.add(f"from:{child.module}")
        elif isinstance(child, ast.Call):
            name = ""
            if isinstance(child.func, ast.Attribute):
                name = child.func.attr
                root = child.func.value
                while isinstance(root, ast.Attribute):
                    root = root.value
                if isinstance(root, ast.Name) and root.id in NETWORK_MODULES:
                    hits.add(f"call:{root.id}.{name}")
            elif isinstance(child.func, ast.Name):
                name = child.func.id
            if name in NETWORK_CALLS:
                hits.add(f"call:{name}")
    return hits


def closure_hits(func: ast.AST, functions: dict[str, ast.AST]) -> tuple[set[str], set[str]]:
    """Scan func plus every same-module helper it calls, transitively."""
    seen: set[str] = set()
    pending = [func]
    hits: set[str] = set()
    while pending:
        current = pending.pop()
        hits |= network_hits(current)
        for child in ast.walk(current):
            if isinstance(child, ast.Call) and isinstance(child.func, ast.Name):
                callee = child.func.id
                if callee in functions and callee not in seen:
                    seen.add(callee)
                    pending.append(functions[callee])
    return hits, seen


def scan() -> dict:
    report = []
    for name, module in registry():
        path = UPSTREAM_ROOT.joinpath(*module.split(".")).with_suffix(".py")
        if not path.is_file():
            report.append({"tool": name, "module": module, "error": "module_file_missing"})
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        functions = {node.name: node for node in tree.body
                     if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}
        target = functions.get(name)
        if target is None:
            report.append({"tool": name, "module": module, "error": "upstream_symbol_missing"})
            continue
        hits, helpers = closure_hits(target, functions)
        report.append({
            "tool": name,
            "module": module,
            "needs_network": bool(hits),
            "hits": sorted(hits),
            "helpers": sorted(helpers),
        })
    flagged = [item for item in report if item.get("needs_network")]
    return {"scanned": len(report), "flagged": len(flagged), "tools": report}


def declared() -> set[str]:
    """Read UPSTREAM_NEEDS_NETWORK through the AST, not a regex.

    A regex over the literal also picks up words inside the trailing comments
    (``# same loader, "material" section``), which would look like a stale entry.
    """
    tree = ast.parse((WORKER / "offline_tools.py").read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if not isinstance(node, ast.Assign) or len(node.targets) != 1:
            continue
        target = node.targets[0]
        if not isinstance(target, ast.Name) or target.id != "UPSTREAM_NEEDS_NETWORK":
            continue
        call = node.value
        if isinstance(call, ast.Call) and call.args and isinstance(call.args[0], ast.Set):
            return {element.value for element in call.args[0].elts
                    if isinstance(element, ast.Constant) and isinstance(element.value, str)}
    return set()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true",
                        help="fail when UPSTREAM_NEEDS_NETWORK disagrees with this scan")
    args = parser.parse_args()
    result = scan()

    # Only tools in OFFLINE_TOOLS are ever bound, so only those are compared
    # both ways; the rest of the constant is defensive (a fail-closed tool that
    # gets promoted into OFFLINE_TOOLS later must not silently become bindable).
    # OFFLINE_TOOLS is `literal + BATCH7_MIRRORS` at runtime; both literals count.
    mirrored_entries = _registry_entries("OFFLINE_TOOLS") + _registry_entries("BATCH7_MIRRORS")
    mirrored = {entry["name"] for entry in mirrored_entries}
    every_name = mirrored | {entry["name"] for entry in _registry_entries("FAIL_CLOSED")}
    detected = {item["tool"] for item in result["tools"] if item.get("needs_network")}
    declared_set = declared()

    if not args.check:
        json.dump({"scan": result, "declared": sorted(declared_set),
                   "undertected_mirrored": sorted((detected & mirrored) - declared_set),
                   "stale_mirrored": sorted((declared_set & mirrored) - detected),
                   "declared_but_unknown": sorted(declared_set - every_name)},
                  sys.stdout, indent=2, ensure_ascii=False)
        sys.stdout.write("\n")
        return 0

    problems = []
    for name in sorted((detected & mirrored) - declared_set):
        problems.append(f"needs network but would be bound: {name}")
    for name in sorted((declared_set & mirrored) - detected):
        problems.append(f"declared for a mirrored tool but no network use found: {name}")
    for name in sorted(declared_set - every_name):
        problems.append(f"declared but absent from every registry: {name}")
    if problems:
        sys.stderr.write("\n".join(problems) + "\n")
        return 1
    print(f"ok: {len(declared_set)} tools need the network and are skipped "
          f"({result['scanned']} scanned, {len(mirrored)} mirrored)")
    return 0


def _registry_entries(table: str = "OFFLINE_TOOLS") -> list[dict]:
    tree = ast.parse((WORKER / "offline_tools.py").read_text(encoding="utf-8"))
    entries: list[dict] = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.AnnAssign, ast.Assign)):
            continue
        target = node.target if isinstance(node, ast.AnnAssign) else (
            node.targets[0] if len(node.targets) == 1 else None)
        if not isinstance(target, ast.Name) or table not in target.id:
            continue
        if not isinstance(node.value, ast.Tuple):
            continue
        for element in node.value.elts:
            if not isinstance(element, ast.Dict):
                continue
            fields = {}
            for key, value in zip(element.keys, element.values):
                if isinstance(key, ast.Constant) and isinstance(value, ast.Constant):
                    fields[key.value] = value.value
            if "name" in fields:
                entries.append(fields)
    return entries


if __name__ == "__main__":
    raise SystemExit(main())
