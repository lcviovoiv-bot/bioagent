#!/usr/bin/env python3
"""Read-only SHA-verified TSV column fingerprint summary; Python stdlib only."""
from __future__ import annotations
import argparse
import csv
import hashlib
import json
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path

EXPECTED_X86_SHA256 = "cfba29234b0f3b9943b0ce5d6556822e39580bcc3539af331cd50bb52809b82f"
EXPECTED_ARM_SHA256 = "4a4a3abb98ad227470131a3c627b6d284556cc6671d74fc382d87b1dc1af3b27"
EXPECTED_BYTES = {EXPECTED_X86_SHA256: 4940602, EXPECTED_ARM_SHA256: 4938962}
# These are the first five LFC and first five padj examples in the recorded
# full-table comparison; they are evidence-backed examples, not a random sample.
EVIDENCE_GENES = [
    "ENSG00000115461", "ENSG00000076513", "ENSG00000115594",
    "ENSG00000179218", "ENSG00000122545", "ENSG00000179994",
    "ENSG00000232527", "ENSG00000151136", "ENSG00000221890",
    "ENSG00000138381",
]
NA_TOKENS = {"", "NA", "N/A", "NaN", "nan", "NULL", "null"}


def canonical(raw: str) -> tuple[str, Decimal | None]:
    text = raw.strip()
    if text in NA_TOKENS:
        return "NA", None
    try:
        number = Decimal(text)
    except InvalidOperation as exc:
        raise ValueError(f"non-numeric table value {raw!r}") from exc
    if not number.is_finite():
        return "NA", None
    if number == 0:
        return "0", number
    return str(number.normalize()), number


def run(path: Path, expected_sha: str) -> dict:
    raw_sha = hashlib.sha256(path.read_bytes()).hexdigest()
    if raw_sha != expected_sha:
        raise ValueError(f"whole-file SHA mismatch: expected={expected_sha} actual={raw_sha}")
    expected_size = EXPECTED_BYTES.get(expected_sha)
    if expected_size is not None and path.stat().st_size != expected_size:
        raise ValueError(f"whole-file size mismatch: expected={expected_size} actual={path.stat().st_size}")
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, delimiter="\t")
        fields = reader.fieldnames
        if fields != ["gene_id", "baseMean", "log2FoldChange", "lfcSE", "stat", "pvalue", "padj"]:
            raise ValueError(f"unexpected TSV header: {fields!r}")
        rows = list(reader)
    genes = [row["gene_id"] for row in rows]
    if any(not gene for gene in genes) or len(set(genes)) != len(genes):
        raise ValueError("empty or duplicate gene_id")
    rows.sort(key=lambda row: row["gene_id"])
    summary = {}
    for col in fields:
        h = hashlib.sha256()
        na = 0
        low = high = None
        for row in rows:
            gene = row["gene_id"]
            if col == "gene_id":
                value = gene
            else:
                value, number = canonical(row[col])
                if number is None:
                    na += 1
                elif low is None or number < low:
                    low = number
                    high = number if high is None or number > high else high
                elif number > high:
                    high = number
            h.update((gene + "\t" + value + "\n").encode("utf-8"))
        summary[col] = {
            "normalizedGeneSortedSha256": h.hexdigest(),
            "naCount": na,
            "min": None if low is None else str(low.normalize()),
            "max": None if high is None else str(high.normalize()),
        }
    by_gene = {row["gene_id"]: row for row in rows}
    absent = [gene for gene in EVIDENCE_GENES if gene not in by_gene]
    examples = []
    for gene in EVIDENCE_GENES:
        row = by_gene.get(gene)
        if row:
            examples.append({"gene_id": gene, **{col: (row[col] if col == "gene_id" else canonical(row[col])[0]) for col in fields if col != "gene_id"}})
    return {
        "status": "ok",
        "input": {"basename": path.name, "bytes": path.stat().st_size, "sha256": raw_sha},
        "rows": len(rows),
        "uniqueGeneIds": len(by_gene),
        "header": fields,
        "normalization": "Decimal canonical form; NA spellings coalesced; rows sorted by gene_id; per-column SHA covers gene_id<TAB>value<LF>",
        "columns": summary,
        "evidenceGeneSource": "first five log2FoldChange and first five padj IDs from docs/biomni-rebuild/evidence/v49-20261026/full-table-comparison.json examples",
        "evidenceGenes": examples,
        "evidenceGenesMissing": absent,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("table", type=Path)
    parser.add_argument("--expected-sha256", required=True)
    args = parser.parse_args()
    try:
        report = run(args.table, args.expected_sha256.lower())
    except Exception as exc:
        print(json.dumps({"status": "error", "error": f"{type(exc).__name__}: {exc}"}, separators=(",", ":")))
        return 2
    print(json.dumps(report, ensure_ascii=True, separators=(",", ":")))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
