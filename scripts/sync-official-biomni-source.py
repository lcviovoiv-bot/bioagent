#!/usr/bin/env python3
"""Project pinned upstream literals into the Node interface; never import upstream.

No custom scientific algorithm: tool descriptions and the exact constant returned
by get_oligo_annealing_protocol are read from their original, hash-locked ASTs.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "services/biomni-worker/SOURCE.lock.json"
OUTPUT = ROOT / "data/biomni-runtime/official-source.json"


def implementation_ast_dump(function: ast.FunctionDef) -> str:
    """Versioned canonical AST JSON, independent of ast.dump display changes.

    Locations are not AST fields. Empty type_params was added in Python 3.12
    without changing ordinary definitions; real generic parameters are retained.
    This representation is a provenance fingerprint, not an execution transform.
    """
    def canonical(value):
        if isinstance(value, ast.AST):
            fields = {name: canonical(item) for name, item in ast.iter_fields(value)
                      if not (name == "type_params" and item == [])}
            return {"node": type(value).__name__, "fields": fields}
        if isinstance(value, list):
            return [canonical(item) for item in value]
        return value
    return json.dumps(canonical(function), ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False)


def projection(source: Path, lock_path: Path = LOCK) -> dict:
    lock_bytes = lock_path.read_bytes().replace(b"\r\n", b"\n")
    files = json.loads(lock_bytes)["files"]
    consumed = {}

    def read(relative: str) -> bytes:
        target = source / relative
        if target.is_symlink() or any(p.is_symlink() for p in target.parents if p != source.parent):
            raise ValueError("official_source_symlink")
        raw = target.read_bytes().replace(b"\r\n", b"\n")
        digest = hashlib.sha256(raw).hexdigest()
        if files.get(relative) != digest:
            raise ValueError("official_source_lock_mismatch")
        consumed[relative] = digest
        return raw

    read("LICENSE")
    module = "biomni/tool/molecular_biology.py"
    tree = ast.parse(read(module).decode("utf-8"))
    functions = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "get_oligo_annealing_protocol"]
    if len(functions) != 1:
        raise ValueError("official_protocol_missing")
    function = functions[0]
    body = list(function.body)
    if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant) and isinstance(body[0].value.value, str):
        body.pop(0)
    # Only the exact constant-return function is eligible for static projection.
    if function.decorator_list or function.args.args or len(body) != 2 or not isinstance(body[0], ast.Assign) or len(body[0].targets) != 1 or not isinstance(body[0].targets[0], ast.Name) or not isinstance(body[1], ast.Return) or not isinstance(body[1].value, ast.Name) or body[0].targets[0].id != body[1].value.id:
        raise ValueError("official_protocol_not_constant_return")
    protocol = ast.literal_eval(body[0].value)
    tools = []
    for relative in sorted(x for x in files if x.startswith("biomni/tool/tool_description/") and x.endswith(".py") and not x.endswith("/__init__.py")):
        nodes = ast.parse(read(relative).decode("utf-8")).body
        descriptions = [n for n in nodes if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "description" for t in n.targets)]
        if len(descriptions) != 1:
            raise ValueError("official_tool_description_missing")
        entries = ast.literal_eval(descriptions[0].value)
        if not isinstance(entries, list):
            raise ValueError("official_tool_description_invalid")
        for entry in entries:
            if not isinstance(entry, dict) or not isinstance(entry.get("name"), str) or not isinstance(entry.get("description"), str) or not isinstance(entry.get("required_parameters"), list):
                raise ValueError("official_tool_description_invalid")
            tools.append({"module": Path(relative).stem, "source": relative, **entry})
    tools.sort(key=lambda tool: (tool["module"], tool["name"]))
    if not tools or len({t["name"] for t in tools}) != len(tools):
        raise ValueError("official_tool_names_invalid")
    return {"schemaVersion": 1, "generatedBy": "scripts/sync-official-biomni-source.py", "license": "Apache-2.0", "lockSha256": hashlib.sha256(lock_bytes).hexdigest(), "sourceFiles": consumed,
            "oligoAnnealingProtocol": {"function": function.name, "source": module, "implementationAstFormat": "canonical-ast-json-v1", "implementationAstSha256": hashlib.sha256(implementation_ast_dump(function).encode("utf-8")).hexdigest(), "value": protocol}, "tools": tools}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-root", type=Path, default=ROOT / "upstream/biomni")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    content = (json.dumps(projection(args.source_root), ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    if args.check:
        if not OUTPUT.exists() or OUTPUT.read_bytes() != content:
            raise SystemExit("official source projection drift")
    else:
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        OUTPUT.write_bytes(content)
    print("Official source projection verified" if args.check else "Official source projection generated")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
