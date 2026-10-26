#!/usr/bin/env python3
# Copyright (c) BioGenius / BioAgent. Additive acceptance tooling.
"""Airway combined acceptance: compare A1 end-to-end output vs the R baseline.

WB7S step 2 (combined acceptance). The R baseline (DESeq2 + apeglm) is the
independent reference; the A1-chain output is the candidate. This tool is a
*pure comparison* — it never manufactures either side, never forces agreement,
and never silently relaxes a tolerance.

Frozen contract (mirrors ``src/lib/agent/airway-freeze.ts``):
    criterion   padj < 0.05 AND |shrunken log2FC| > 1
    tolerance   log2fc 1e-6, padj 1e-12

A1 output may be a fixture for harness testing; such runs are marked
``input_is_fixture: true`` and can never produce ``combined_acceptance: pass``
(they yield ``fixture_only``). A real pass requires a real A1-chain output.

Exit codes: 0 comparison produced; 2 operational error (bad paths/columns).
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import sys
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple

THRESHOLD_PADJ = 0.05
THRESHOLD_LOG2FC = 1.0
TOLERANCE_LOG2FC = 1e-6
TOLERANCE_PADJ = 1e-12

GeneRow = Dict[str, str]


def _to_float(raw: str) -> Optional[float]:
    if raw is None or raw.strip() in {"", "NA", "NaN", "na", "nan"}:
        return None
    try:
        return float(raw)
    except ValueError:
        return None


def _first_present(row: GeneRow, names: Iterable[str]) -> Optional[str]:
    for name in names:
        if name in row and (row.get(name) or "").strip() != "":
            return row[name].strip()
    return None


def load_baseline(path: str) -> Dict[str, dict]:
    """Load the R baseline significant/results TSV keyed by gene_id.

    Returns {gene_id: {"log2fc": float|None, "padj": float|None}}.
    """
    genes: Dict[str, dict] = {}
    with open(path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for row in reader:
            gid = _first_present(row, ("gene_id", "gene", "id"))
            if not gid:
                continue
            genes[gid] = {
                "log2fc": _to_float(_first_present(row, ("log2FoldChange", "log2FC", "shrunken_log2FC")) or ""),
                "padj": _to_float(_first_present(row, ("padj", "padj_value", "padjValue")) or ""),
            }
    return genes


def load_a1_output(path: str) -> Dict[str, dict]:
    """Load A1-chain gene-level output. Same schema as load_baseline."""
    return load_baseline(path)


def _is_sig(log2fc: Optional[float], padj: Optional[float]) -> bool:
    return (
        log2fc is not None
        and padj is not None
        and padj < THRESHOLD_PADJ
        and abs(log2fc) > THRESHOLD_LOG2FC
    )


def compare(baseline: Dict[str, dict], a1: Dict[str, dict]) -> dict:
    """Compare A1 output against the R baseline; never relaxes tolerances."""
    base_sig = {g for g, v in baseline.items() if _is_sig(v.get("log2fc"), v.get("padj"))}
    a1_sig = {g for g, v in a1.items() if _is_sig(v.get("log2fc"), v.get("padj"))}

    overlap = base_sig & a1_sig
    union = base_sig | a1_sig
    jaccard = len(overlap) / len(union) if union else 0.0
    recall = len(overlap) / len(base_sig) if base_sig else 0.0
    precision = len(overlap) / len(a1_sig) if a1_sig else 0.0

    # Direction consistency on the overlap.
    dir_ok = 0
    dir_total = 0
    direction_mismatches: List[str] = []
    for g in overlap:
        b, a = baseline[g].get("log2fc"), a1[g].get("log2fc")
        if b is None or a is None or b == 0 or a == 0:
            continue
        dir_total += 1
        if (b > 0) == (a > 0):
            dir_ok += 1
        else:
            direction_mismatches.append(g)
    direction_consistency = (dir_ok / dir_total) if dir_total else 1.0

    # Numeric tolerance on the overlap (hard gate; not silently relaxed).
    tol_log2fc_violations: List[str] = []
    tol_padj_violations: List[str] = []
    tol_checked = 0
    for g in overlap:
        b_lfc, a_lfc = baseline[g].get("log2fc"), a1[g].get("log2fc")
        b_p, a_p = baseline[g].get("padj"), a1[g].get("padj")
        if b_lfc is not None and a_lfc is not None:
            tol_checked += 1
            if abs(b_lfc - a_lfc) > TOLERANCE_LOG2FC:
                tol_log2fc_violations.append(g)
        if b_p is not None and a_p is not None:
            if abs(b_p - a_p) > TOLERANCE_PADJ:
                tol_padj_violations.append(g)

    tolerance_ok = not tol_log2fc_violations and not tol_padj_violations

    verdict = "pass" if (recall == 1.0 and precision == 1.0 and direction_consistency == 1.0 and tolerance_ok) else "fail"

    return {
        "baseline_significant": len(base_sig),
        "a1_significant": len(a1_sig),
        "overlap": len(overlap),
        "union": len(union),
        "jaccard": round(jaccard, 6),
        "recall": round(recall, 6),
        "precision": round(precision, 6),
        "direction_consistency": round(direction_consistency, 6),
        "direction_mismatches": direction_mismatches[:20],
        "tolerance_log2fc_violations": len(tol_log2fc_violations),
        "tolerance_padj_violations": len(tol_padj_violations),
        "tolerance_ok": tolerance_ok,
        "verdict": verdict,
        "freeze_contract": {
            "threshold_padj": THRESHOLD_PADJ,
            "threshold_log2fc": THRESHOLD_LOG2FC,
            "tolerance_log2fc": TOLERANCE_LOG2FC,
            "tolerance_padj": TOLERANCE_PADJ,
        },
    }


def build_report(baseline_path: str, a1_path: str, is_fixture: bool) -> dict:
    baseline = load_baseline(baseline_path)
    a1 = load_a1_output(a1_path)
    comparison = compare(baseline, a1)

    # A fixture may never pass combined acceptance.
    if is_fixture:
        comparison["verdict"] = "fixture_only"

    return {
        "tool": "airway-combined-acceptance",
        "baseline_path": baseline_path,
        "a1_path": a1_path,
        "input_is_fixture": is_fixture,
        "combined_acceptance": comparison,
    }


def _emit(obj: dict, out: Optional[str]) -> None:
    text = json.dumps(obj, indent=2, ensure_ascii=False)
    if not out:
        print(text)
        return
    with open(out, "w", encoding="utf-8") as f:
        f.write(text + "\n")


def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="airway-combined-acceptance")
    p.add_argument("--baseline", required=True, help="R baseline significant/results TSV")
    p.add_argument("--a1", required=True, help="A1-chain gene-level output TSV")
    p.add_argument("--fixture", action="store_true", help="mark A1 output as fixture (never passes)")
    p.add_argument("--out", help="write JSON report to this path instead of stdout")
    return p


def main(argv: Optional[List[str]] = None) -> int:
    args = build_arg_parser().parse_args(list(sys.argv[1:] if argv is None else argv))
    try:
        report = build_report(args.baseline, args.a1, args.fixture)
    except (OSError, csv.Error, KeyError) as exc:
        print(f"combined_acceptance_error: {exc}", file=sys.stderr)
        return 2
    _emit(report, args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
