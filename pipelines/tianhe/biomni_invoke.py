#!/usr/bin/env python3
"""Invoke a Biomni tool on Tianhe with the shared data lake.

BioAgent drafts plans with params:
  biomniTool, biomniModule, biomniArgs (may include data_lake_path)

Usage (from run_task / agent):
  python biomni_invoke.py --tool design_knockout_sgrna --module molecular_biology \\
      --args-json '{"gene_name":"TP53","species":"human"}'

Requires:
  - micromamba env biomni_e1 (or PYTHONPATH with upstream Biomni)
  - BIOMNI_DATA_LAKE_PATH pointing at the directory that contains lake files
"""
from __future__ import annotations

import argparse
import importlib
import json
import os
import sys
from typing import Any


def resolve_data_lake_path(args_obj: dict[str, Any]) -> str:
    explicit = str(args_obj.get("data_lake_path") or "").strip()
    if explicit:
        return explicit
    env = (os.environ.get("BIOMNI_DATA_LAKE_PATH") or "").strip()
    if env:
        return env
    root = (os.environ.get("BIOMNI_PATH") or os.environ.get("BIOMNI_DATA_PATH") or "").strip()
    if root:
        nested = os.path.join(root, "biomni_data", "data_lake")
        if os.path.isdir(nested):
            return nested
        flat = os.path.join(root, "data_lake")
        if os.path.isdir(flat):
            return flat
        return nested
    raise SystemExit(
        "BIOMNI_DATA_LAKE_PATH (or BIOMNI_PATH) is required for Biomni tools that read the data lake"
    )


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--tool", required=True, help="Biomni function name")
    p.add_argument("--module", required=True, help="biomni.tool.<module>")
    p.add_argument("--args-json", default="{}", help="JSON object of kwargs")
    p.add_argument("--out", default="", help="Optional path to write text result")
    ns = p.parse_args()

    try:
        args_obj = json.loads(ns.args_json)
    except json.JSONDecodeError as e:
        print(f"invalid --args-json: {e}", file=sys.stderr)
        return 2
    if not isinstance(args_obj, dict):
        print("--args-json must be an object", file=sys.stderr)
        return 2

    lake = resolve_data_lake_path(args_obj)
    args_obj["data_lake_path"] = lake
    os.environ.setdefault("BIOMNI_DATA_LAKE_PATH", lake)

    mod_name = f"biomni.tool.{ns.module}"
    mod = importlib.import_module(mod_name)
    fn = getattr(mod, ns.tool, None)
    if fn is None or not callable(fn):
        print(f"{mod_name}.{ns.tool} not found", file=sys.stderr)
        return 3

    result = fn(**args_obj)
    text = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, indent=2)
    if ns.out:
        with open(ns.out, "w", encoding="utf-8") as f:
            f.write(text)
            if not text.endswith("\n"):
                f.write("\n")
    else:
        print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
