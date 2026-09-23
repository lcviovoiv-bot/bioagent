export const TFEB_HCC_REPRODUCTION_ID = "tfeb-hcc-gse140228-v1";

export type TfebHccReproductionSpec = {
  geoAccession: "GSE140228";
  companionAccessions: string[];
  outputs: string[];
  seed: number;
  executionMode: "tianhe";
};

export function buildTfebHccReproductionSpec(): TfebHccReproductionSpec {
  return {
    geoAccession: "GSE140228",
    companionAccessions: [],
    seed: 20260923,
    executionMode: "tianhe",
    outputs: [
      "data/geo/GSE140228/",
      "results/tfeb_expression.tsv",
      "results/tfeb_activity_by_celltype.tsv",
      "results/tfeb_bulk_correlation.tsv",
      "figures/tfeb_celltype_activity.png",
      "figures/tfeb_bulk_correlation.png",
      "REPORT.md",
      "PROVENANCE.json",
    ],
  };
}

export function buildTfebHccAnalysisScript(): string {
  return `#!/usr/bin/env python3
"""TFEB-HCC reproduction scaffold.

Downloads public GEO data, records checksums, validates inputs, and emits
explicitly named intermediate outputs. Statistical conclusions require the
downloaded series matrix and platform annotation to pass validation.
"""
from pathlib import Path
import hashlib
import json
import os
import subprocess
import sys
import urllib.request

SEED = 20260923
ACCESSION = "GSE140228"
ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "geo" / ACCESSION
RESULTS = ROOT / "results"
FIGURES = ROOT / "figures"

def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()

def download(url, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        urllib.request.urlretrieve(url, target)
    return {"path": str(target.relative_to(ROOT)), "sha256": sha256(target), "bytes": target.stat().st_size}

def main():
    DATA.mkdir(parents=True, exist_ok=True)
    RESULTS.mkdir(parents=True, exist_ok=True)
    FIGURES.mkdir(parents=True, exist_ok=True)
    url = os.environ.get(
        "TFEB_HCC_GEO_URL",
        "https://ftp.ncbi.nlm.nih.gov/geo/series/GSE140nnn/GSE140228/matrix/GSE140228_series_matrix.txt.gz",
    )
    matrix_path = DATA / "GSE140228_series_matrix.txt.gz"
    matrix = download(url, matrix_path) if not matrix_path.exists() else {
        "path": str(matrix_path.relative_to(ROOT)),
        "sha256": sha256(matrix_path),
        "bytes": matrix_path.stat().st_size,
        "source": "pre_staged",
    }
    manifest = {
        "schema": "biogenius.tfeb-hcc-reproduction/v1",
        "accession": ACCESSION,
        "seed": SEED,
        "download": matrix,
        "status": "downloaded_input_requires_annotation",
        "next": [
            "parse series matrix",
            "resolve platform annotation",
            "identify TFEB and CLEAR targets",
            "stratify by cell type or cohort",
            "run correlation and activity analysis",
        ],
    }
    (DATA / "MANIFEST.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False))

if __name__ == "__main__":
    main()
`;
}

export function buildTfebHccSubmitScript(): string {
  return `#!/bin/bash
# TFEB-HCC GEO reproduction for Tianhe yhbatch
set -euo pipefail

ROOT="\${TFEB_HCC_ROOT:-$PWD}"
mkdir -p "$ROOT/data/geo/GSE140228" "$ROOT/results" "$ROOT/figures" "$ROOT/logs"
python3 "$ROOT/code/analysis.py" 2>&1 | tee "$ROOT/logs/analysis.log"
sha256sum "$ROOT"/results/* "$ROOT"/figures/* "$ROOT"/data/geo/GSE140228/* > "$ROOT/out.MANIFEST.sha256"
printf 'completed\\n' > "$ROOT/STATUS"
`;
}
