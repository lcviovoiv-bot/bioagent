#!/usr/bin/env python3
"""Build a metadata-only AST inventory of two Biomni source snapshots.

This script never imports or executes upstream code. It does not extract archives,
unpickle data, read environment files, or emit source/docstring/default-value text.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import tomllib
from pathlib import Path
from typing import Any


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _tree_files(root: Path) -> list[Path]:
    tool_root = root / "biomni" / "tool"
    if not tool_root.is_dir():
        raise ValueError(f"source root is missing biomni/tool: {root}")
    files = [p for p in tool_root.rglob("*.py") if p.is_file() and not p.is_symlink()]
    files.extend(p for p in (root / "pyproject.toml", root / "LICENSE") if p.is_file() and not p.is_symlink())
    return sorted(set(files), key=lambda p: p.relative_to(root).as_posix())


def _normalized_bytes(path: Path) -> bytes:
    """Read bytes with line endings normalized so checkout EOL (LF vs CRLF on
    Windows autocrlf) does not change the source identity hash."""
    return path.read_bytes().replace(b"\r\n", b"\n").replace(b"\r", b"\n")


def _source_hash(root: Path, files: list[Path]) -> str:
    # v2: hash normalized bytes; v1 hashed raw bytes and was sensitive to EOL.
    digest = hashlib.sha256(b"biomni-tool-source-tree-v2\n")
    for file in files:
        rel = file.relative_to(root).as_posix()
        digest.update(rel.encode("utf-8") + b"\0")
        digest.update(bytes.fromhex(_sha256(_normalized_bytes(file))))
        digest.update(b"\n")
    return digest.hexdigest()


def _module_name(path: Path, package_root: Path) -> str:
    return path.relative_to(package_root).with_suffix("").as_posix().replace("/", ".")


def _parameter_schema(values: Any) -> list[dict[str, Any]]:
    if not isinstance(values, list):
        return []
    result = []
    for item in values:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str):
            continue
        result.append({
            "name": item["name"],
            "type": item.get("type") if isinstance(item.get("type"), str) else None,
            "hasDefault": "default" in item,
        })
    return result


def _schema_rows(path: Path, module: str) -> tuple[list[dict[str, Any]], bool]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    values: Any = None
    found = False
    for node in tree.body:
        names: list[str] = []
        value: ast.expr | None = None
        if isinstance(node, ast.Assign):
            names = [target.id for target in node.targets if isinstance(target, ast.Name)]
            value = node.value
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            names = [node.target.id]
            value = node.value
        if "description" not in names or value is None:
            continue
        found = True
        try:
            values = ast.literal_eval(value)
        except (ValueError, TypeError, SyntaxError):
            return [], True
        break
    if not found:
        return [], False
    if not isinstance(values, list):
        return [], True
    rows = []
    for value in values:
        if not isinstance(value, dict) or not isinstance(value.get("name"), str):
            continue
        rows.append({
            "name": value["name"],
            "module": module,
            "required": _parameter_schema(value.get("required_parameters")),
            "optional": _parameter_schema(value.get("optional_parameters")),
            "descriptionPresent": isinstance(value.get("description"), str) and bool(value["description"]),
        })
    return rows, False


def _function_inventory(root: Path) -> tuple[dict[str, dict[str, str]], dict[str, int]]:
    package_root = root / "biomni" / "tool"
    by_module: dict[str, dict[str, str]] = {}
    counts = {"publicModuleFunctions": 0, "publicClassMethods": 0}
    for path in sorted(package_root.rglob("*.py")):
        if path.is_symlink() or not path.is_file() or "tool_description" in path.parts:
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        module = _module_name(path, package_root)
        names: dict[str, str] = {}
        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.name.startswith("_"):
                names[node.name] = _sha256(ast.dump(node, annotate_fields=True, include_attributes=False).encode("utf-8"))
                counts["publicModuleFunctions"] += 1
            elif isinstance(node, ast.ClassDef):
                counts["publicClassMethods"] += sum(
                    isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)) and not child.name.startswith("_")
                    for child in node.body
                )
        by_module[module] = names
    return by_module, counts


def _license(root: Path) -> str:
    metadata = root / "pyproject.toml"
    if metadata.is_file():
        try:
            value = tomllib.loads(metadata.read_text(encoding="utf-8")).get("project", {}).get("license")
            if isinstance(value, str):
                return value
            if isinstance(value, dict) and isinstance(value.get("text"), str):
                return value["text"]
        except (ValueError, OSError):
            pass
    return "unverified"


def inventory(root: Path, label: str, commit: str | None = None) -> dict[str, Any]:
    root = root.resolve(strict=True)
    if not (root / "LICENSE").is_file():
        raise ValueError(f"source root has no LICENSE: {root}")
    files = _tree_files(root)
    desc_root = root / "biomni" / "tool" / "tool_description"
    schema_rows: list[dict[str, Any]] = []
    parse_failures: list[str] = []
    for path in sorted(desc_root.glob("*.py")) if desc_root.is_dir() else []:
        module = path.stem
        try:
            rows, failed = _schema_rows(path, module)
            schema_rows.extend(rows)
            if failed:
                parse_failures.append(path.relative_to(root).as_posix())
        except (SyntaxError, UnicodeError):
            parse_failures.append(path.relative_to(root).as_posix())

    functions, function_counts = _function_inventory(root)
    tool_rows = []
    seen: set[tuple[str, str]] = set()
    for row in sorted(schema_rows, key=lambda item: (item["module"], item["name"])):
        key = (row["module"], row["name"])
        if key in seen:
            row = {**row, "duplicateSchema": True}
        seen.add(key)
        implementation_hash = functions.get(row["module"], {}).get(row["name"])
        defined = implementation_hash is not None
        tool_rows.append({
            **row,
            "functionDefinedInMatchingModule": defined,
            "implementationAstHash": implementation_hash,
            "executionStatus": "static_function_present_not_executed" if defined else "schema_only_unverified",
        })
    schema_keys = {(row["module"], row["name"]) for row in schema_rows}
    function_only = sorted(
        (
            {"module": module, "name": name, "implementationAstHash": implementation_hash}
            for module, names in functions.items() for name, implementation_hash in names.items()
            if (module, name) not in schema_keys
        ),
        key=lambda item: (item["module"], item["name"]),
    )
    counts = {
        **function_counts,
        "schemaCount": len(schema_rows),
        "uniqueSchemaCount": len(schema_keys),
        "matchedSchemaFunctionCount": sum(row["functionDefinedInMatchingModule"] for row in tool_rows),
        "schemaOnlyCount": sum(not row["functionDefinedInMatchingModule"] for row in tool_rows),
        "functionOnlyCount": len(function_only),
        "schemaParseFailureFiles": len(parse_failures),
    }
    return {
        "source": {
            "label": label,
            "pathHint": label,
            "commit": commit,
            "versionHash": _source_hash(root, files),
            "license": _license(root),
            "licenseFile": "LICENSE",
            "inventoryInputs": len(files),
        },
        "counts": counts,
        "tools": tool_rows,
        "functionOnly": function_only,
        "schemaParseFailureModules": parse_failures,
    }


def compare(first: dict[str, Any], second: dict[str, Any]) -> dict[str, Any]:
    key = lambda row: (row["module"], row["name"])
    a = {key(row): row for row in first["tools"]}
    b = {key(row): row for row in second["tools"]}
    items = []
    for pair in sorted(set(a) | set(b)):
        left, right = a.get(pair), b.get(pair)
        if left is None:
            status = "archive_only"
        elif right is None:
            status = "upstream_only"
        elif left["required"] != right["required"] or left["optional"] != right["optional"]:
            status = "schema_changed"
        elif left["functionDefinedInMatchingModule"] != right["functionDefinedInMatchingModule"]:
            status = "implementation_presence_changed"
        elif left["implementationAstHash"] != right["implementationAstHash"]:
            status = "implementation_ast_changed"
        else:
            status = "matched_static_schema"
        items.append({"module": pair[0], "name": pair[1], "status": status})
    return {
        "sourceVersionHashesMatch": first["source"]["versionHash"] == second["source"]["versionHash"],
        "statusCounts": {status: sum(item["status"] == status for item in items) for status in sorted({item["status"] for item in items})},
        "tools": items,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream", type=Path, default=Path("upstream/biomni"))
    parser.add_argument("--archive", type=Path, default=Path(r"D:\Bioserver\Biomni_REA逆向抓证_20261020\05_源码与平台内容\01_开源Biomni源码\Biomni-main"))
    parser.add_argument("--output", type=Path, default=Path("data/biomni-tools/inventory.json"))
    args = parser.parse_args()
    first = inventory(args.upstream, "upstream/biomni", commit="400c1f366b96a35ca253e13c9b06c5076af41d65")
    second = inventory(args.archive, "evidence archive Biomni-main")
    artifact = {
        "schemaVersion": 1,
        "generatedBy": "scripts/biomni-tool-inventory.py",
        "method": "Python standard-library AST and ast.literal_eval only; no upstream code execution/import/unpickle",
        "comparison": compare(first, second),
        "sources": [first, second],
        "limitations": [
            "AST function presence does not prove importability or successful execution.",
            "Only static literal tool-description schemas are counted; dynamic registration is unverified.",
            "Parameter defaults and descriptive text are intentionally omitted.",
            "Source version hashes cover biomni/tool Python sources plus pyproject.toml and LICENSE; they are not git commits.",
        ],
    }
    output = args.output
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(artifact, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "output": output.as_posix(),
        "sourceHashes": [item["source"]["versionHash"] for item in artifact["sources"]],
        "counts": [item["counts"] for item in artifact["sources"]],
        "comparison": artifact["comparison"]["statusCounts"],
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
