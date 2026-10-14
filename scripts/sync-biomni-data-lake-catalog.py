#!/usr/bin/env python3
"""Regenerate src/lib/agent/biomni/data-lake-catalog.json from upstream env_desc.py."""
from __future__ import annotations

import ast
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
SRC = ROOT / "upstream" / "biomni" / "biomni" / "env_desc.py"
OUT = ROOT / "src" / "lib" / "agent" / "biomni" / "data-lake-catalog.json"


def main() -> int:
    mod = ast.parse(SRC.read_text(encoding="utf-8"))
    lake = None
    for node in mod.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id == "data_lake_dict":
                    lake = ast.literal_eval(node.value)
    if not isinstance(lake, dict):
        print("error: data_lake_dict not found", file=sys.stderr)
        return 1
    entries = [{"id": k, "description": v} for k, v in lake.items()]
    OUT.write_text(json.dumps(entries, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {OUT} ({len(entries)} entries)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
