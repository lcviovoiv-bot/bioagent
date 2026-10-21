#!/usr/bin/env python3
"""Invoke a manifest-allowlisted Biomni tool on Tianhe.

Tool inventory defaults to ``<repo>/data/biomni-tools/inventory.json`` next to
this deployment tree. Set ``BIOMNI_TOOL_INVENTORY_PATH`` to override that
administrator-controlled manifest location. Data-lake tools may use
``BIOMNI_DATA_LAKE_ROOT`` (preferred) or the legacy server setting
``BIOMNI_DATA_LAKE_PATH``. User arguments can select only a directory inside
that configured root. A missing/invalid inventory fails closed; tools absent
from it cannot be imported or invoked.

The inventory records static AST evidence, not runtime validation. This adapter
checks the live function signature before calling it, but does not claim every
allowlisted scientific tool is executable in the target environment.
"""
from __future__ import annotations

import argparse
import importlib
import inspect
import json
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import Any, Callable


DEFAULT_TOOL_INVENTORY_PATH = Path(__file__).resolve().parents[2] / "data" / "biomni-tools" / "inventory.json"
INVENTORY_ENV = "BIOMNI_TOOL_INVENTORY_PATH"
DATA_LAKE_ROOT_ENV = "BIOMNI_DATA_LAKE_ROOT"
LEGACY_DATA_LAKE_ROOT_ENV = "BIOMNI_DATA_LAKE_PATH"
_MODULE_PART = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_FUNCTION_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_SHA256 = re.compile(r"^[a-f0-9]{64}$")


class InvocationError(Exception):
    """Expected fail-closed error with an operator-friendly CLI status."""

    def __init__(self, message: str, exit_code: int = 3):
        super().__init__(message)
        self.exit_code = exit_code


@dataclass(frozen=True)
class ToolAllowEntry:
    module: str
    name: str
    parameters: frozenset[str]
    required_parameters: frozenset[str]
    implementation_ast_hash: str


def _safe_tool_name(value: Any) -> bool:
    return isinstance(value, str) and bool(_FUNCTION_NAME.fullmatch(value)) and not value.startswith("__")


def _safe_module(value: Any) -> bool:
    return isinstance(value, str) and all(_MODULE_PART.fullmatch(part) and not part.startswith("__") for part in value.split("."))


def load_tool_allowlist(manifest_path: Path | None = None) -> dict[tuple[str, str], ToolAllowEntry]:
    """Load only the generated static inventory; no upstream code is imported here."""
    configured = os.environ.get(INVENTORY_ENV, "").strip()
    path = Path(manifest_path) if manifest_path is not None else Path(configured) if configured else DEFAULT_TOOL_INVENTORY_PATH
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as error:
        raise InvocationError(f"Biomni tool inventory is unavailable: configure {INVENTORY_ENV} or package data/biomni-tools/inventory.json", 5) from error
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as error:
        raise InvocationError("Biomni tool inventory is invalid JSON", 5) from error
    if not isinstance(data, dict) or data.get("schemaVersion") != 1 or not isinstance(data.get("sources"), list):
        raise InvocationError("Biomni tool inventory schema is unsupported or incomplete", 5)
    source = next((row for row in data["sources"] if isinstance(row, dict) and isinstance(row.get("source"), dict) and row["source"].get("label") == "upstream/biomni"), None)
    if not source or not _SHA256.fullmatch(str(source["source"].get("versionHash", ""))) or not isinstance(source.get("tools"), list):
        raise InvocationError("Biomni upstream tool inventory manifest is missing or invalid", 5)

    entries: dict[tuple[str, str], ToolAllowEntry] = {}
    for tool in source["tools"]:
        if not isinstance(tool, dict) or tool.get("functionDefinedInMatchingModule") is not True:
            continue
        if tool.get("executionStatus") != "static_function_present_not_executed":
            raise InvocationError("Biomni tool inventory execution evidence is invalid", 5)
        module, name = tool.get("module"), tool.get("name")
        ast_hash = tool.get("implementationAstHash")
        if not _safe_module(module) or not _safe_tool_name(name) or not isinstance(ast_hash, str) or not _SHA256.fullmatch(ast_hash):
            raise InvocationError("Biomni tool inventory contains an invalid allowlist entry", 5)
        required = tool.get("required")
        optional = tool.get("optional")
        if not isinstance(required, list) or not isinstance(optional, list):
            raise InvocationError(f"Biomni tool inventory schema is incomplete for {module}.{name}", 5)
        parameter_names: set[str] = set()
        required_names: set[str] = set()
        for row, is_required in [(row, True) for row in required] + [(row, False) for row in optional]:
            if not isinstance(row, dict) or not isinstance(row.get("name"), str) or not _FUNCTION_NAME.fullmatch(row["name"]):
                raise InvocationError(f"Biomni tool parameter schema is invalid for {module}.{name}", 5)
            if row["name"] in parameter_names:
                raise InvocationError(f"Biomni tool inventory repeats a parameter for {module}.{name}", 5)
            parameter_names.add(row["name"])
            if is_required:
                required_names.add(row["name"])
        key = (module, name)
        if key in entries:
            raise InvocationError(f"Biomni tool inventory has a duplicate entry for {module}.{name}", 5)
        entries[key] = ToolAllowEntry(module, name, frozenset(parameter_names), frozenset(required_names), ast_hash)
    if not entries:
        raise InvocationError("Biomni tool inventory has no callable allowlist entries", 5)
    return entries


def _configured_data_lake_root() -> Path | None:
    value = (os.environ.get(DATA_LAKE_ROOT_ENV) or os.environ.get(LEGACY_DATA_LAKE_ROOT_ENV) or "").strip()
    if not value:
        return None
    root = Path(value)
    if not root.is_absolute():
        raise InvocationError("Configured Biomni data-lake root must be an absolute server path", 6)
    try:
        resolved = root.resolve(strict=True)
    except OSError as error:
        raise InvocationError("Configured Biomni data-lake root is unavailable", 6) from error
    if not resolved.is_dir():
        raise InvocationError("Configured Biomni data-lake root must be a directory", 6)
    return resolved


def _validated_data_lake_path(explicit: Any, configured_root: Path | None) -> str:
    if configured_root is None:
        raise InvocationError("This Biomni tool requires a server-configured data-lake root", 6)
    if not isinstance(explicit, str) or not explicit.strip():
        candidate = configured_root
    else:
        requested = Path(explicit.strip())
        if not requested.is_absolute():
            raise InvocationError("data_lake_path must be an absolute path under the configured data-lake root", 6)
        try:
            candidate = requested.resolve(strict=True)
        except OSError as error:
            raise InvocationError("Requested data_lake_path is unavailable", 6) from error
    try:
        candidate.relative_to(configured_root)
    except ValueError as error:
        raise InvocationError("data_lake_path escapes the configured data-lake root", 6) from error
    if not candidate.is_dir():
        raise InvocationError("data_lake_path must refer to an existing directory", 6)
    return str(candidate)


def _tool_module_name(module: str) -> str:
    if not _safe_module(module):
        raise InvocationError("Biomni module name is invalid", 4)
    return f"biomni.tool.{module}"


def invoke_tool(
    tool: str,
    module: str,
    args_obj: dict[str, Any],
    *,
    manifest_path: Path | None = None,
    importer: Callable[[str], ModuleType] = importlib.import_module,
) -> Any:
    if not _safe_tool_name(tool) or not _safe_module(module):
        raise InvocationError("Biomni tool/module name is invalid", 4)
    if not isinstance(args_obj, dict) or not all(isinstance(key, str) for key in args_obj):
        raise InvocationError("tool arguments must be an object with string keys", 4)
    allowlist = load_tool_allowlist(manifest_path)
    entry = allowlist.get((module, tool))
    if entry is None:
        raise InvocationError(f"Tool is not in the Biomni inventory allowlist: {module}.{tool}", 3)
    unknown = sorted(set(args_obj) - entry.parameters)
    if unknown:
        raise InvocationError(f"Unknown arguments for {module}.{tool}: {', '.join(unknown)}", 4)

    mod_name = _tool_module_name(module)
    try:
        mod = importer(mod_name)
    except (ImportError, ModuleNotFoundError) as error:
        raise InvocationError(f"Allowlisted tool module is unavailable: {module}", 7) from error
    fn = getattr(mod, tool, None)
    if fn is None or not callable(fn):
        raise InvocationError(f"Allowlisted tool function is unavailable: {module}.{tool}", 7)

    try:
        signature = inspect.signature(fn)
    except (TypeError, ValueError) as error:
        raise InvocationError(f"Cannot inspect Biomni tool signature: {module}.{tool}", 7) from error
    signature_parameters = signature.parameters
    path_parameter = signature_parameters.get("data_lake_path")
    kwargs = dict(args_obj)
    explicit_lake = kwargs.get("data_lake_path")
    if explicit_lake is not None and (not isinstance(explicit_lake, str) or not explicit_lake.strip()):
        kwargs.pop("data_lake_path", None)
        explicit_lake = None
    if explicit_lake is not None:
        if path_parameter is None:
            raise InvocationError(f"{module}.{tool} does not accept data_lake_path", 4)
        kwargs["data_lake_path"] = _validated_data_lake_path(explicit_lake, _configured_data_lake_root())
    elif path_parameter is not None and path_parameter.default is inspect.Parameter.empty:
        if "data_lake_path" not in entry.parameters:
            raise InvocationError(f"Inventory schema is missing required data_lake_path for {module}.{tool}", 5)
        kwargs["data_lake_path"] = _validated_data_lake_path(None, _configured_data_lake_root())
    else:
        kwargs.pop("data_lake_path", None)

    unknown_signature = sorted(set(kwargs) - set(signature_parameters))
    if unknown_signature and not any(p.kind is inspect.Parameter.VAR_KEYWORD for p in signature_parameters.values()):
        raise InvocationError(f"Arguments do not match live signature for {module}.{tool}: {', '.join(unknown_signature)}", 4)
    try:
        signature.bind(**kwargs)
    except TypeError as error:
        raise InvocationError(f"Arguments do not match live signature for {module}.{tool}: {error}", 4) from error
    if "data_lake_path" in kwargs:
        had_previous = LEGACY_DATA_LAKE_ROOT_ENV in os.environ
        previous = os.environ.get(LEGACY_DATA_LAKE_ROOT_ENV)
        os.environ[LEGACY_DATA_LAKE_ROOT_ENV] = kwargs["data_lake_path"]
        try:
            return fn(**kwargs)
        finally:
            if had_previous and previous is not None:
                os.environ[LEGACY_DATA_LAKE_ROOT_ENV] = previous
            else:
                os.environ.pop(LEGACY_DATA_LAKE_ROOT_ENV, None)
    return fn(**kwargs)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tool", required=True, help="Biomni function name")
    parser.add_argument("--module", required=True, help="allowlisted module under biomni.tool")
    parser.add_argument("--args-json", default="{}", help="JSON object of kwargs")
    parser.add_argument("--out", default="", help="Optional path to write text result")
    ns = parser.parse_args()

    try:
        args_obj = json.loads(ns.args_json)
    except json.JSONDecodeError as error:
        print(f"invalid --args-json: {error}", file=sys.stderr)
        return 2
    if not isinstance(args_obj, dict):
        print("--args-json must be an object", file=sys.stderr)
        return 2
    try:
        result = invoke_tool(ns.tool, ns.module, args_obj)
    except InvocationError as error:
        print(str(error), file=sys.stderr)
        return error.exit_code

    output = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, indent=2)
    if ns.out:
        with open(ns.out, "w", encoding="utf-8") as handle:
            handle.write(output)
            if not output.endswith("\n"):
                handle.write("\n")
    else:
        print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
