#!/usr/bin/env python3
"""Real PCA of a gene x sample matrix (SVD on centred log2(x+1)).

Usage: pca.py --input counts.tsv --out DIR [--meta metadata.tsv] [--top-n 500] [--title TEXT]

Writes pca.{pdf,svg,png}, pca.result.tsv (scores) and pca.provenance.json.
Deterministic: SVD has no random component.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from matplotlib import font_manager  # noqa: E402

OKABE_ITO = ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7", "#000000"]
BASE_PT = 7


def pick_font() -> str:
    # Fixed by default: probing installed fonts made the same job pick Liberation Sans
    # on one Tianhe node and DejaVu Sans on another, so figures depended on scheduling.
    # DejaVu Sans ships with matplotlib. ZS_FONT_FAMILY opts into another family.
    want = os.environ.get("ZS_FONT_FAMILY", "DejaVu Sans")
    have = {f.name for f in font_manager.fontManager.ttflist}
    if want not in have:
        raise SystemExit(f"font '{want}' is not installed; set ZS_FONT_FAMILY to an installed family")
    return want


def read_matrix(path: Path):
    with path.open(newline="", encoding="utf-8") as fh:
        rows = list(csv.reader(fh, delimiter="\t"))
    if len(rows) < 3 or len(rows[0]) < 4:
        raise SystemExit("[zs-plot] ERROR matrix needs >= 3 samples and >= 2 genes")
    samples = rows[0][1:]
    genes, values = [], []
    for row in rows[1:]:
        if not row or not row[0]:
            continue
        try:
            vals = [float(x) for x in row[1 : 1 + len(samples)]]
        except ValueError:
            continue
        if len(vals) == len(samples) and np.all(np.isfinite(vals)):
            genes.append(row[0])
            values.append(vals)
    return samples, genes, np.array(values, dtype=float)


def read_groups(path: Path | None, samples: list[str]):
    if path is None or not path.exists():
        return None
    with path.open(newline="", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh, delimiter="\t"))
    if not rows:
        return None
    low = {k.lower(): k for k in rows[0]}
    sc = next((low[k] for k in ("sample", "id", "sample_id") if k in low), None)
    gc = next((low[k] for k in ("group", "condition") if k in low), None)
    if not sc or not gc:
        return None
    by = {r[sc]: r[gc] for r in rows}
    groups = [by.get(s) for s in samples]
    return None if any(g is None for g in groups) else groups


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--meta")
    ap.add_argument("--top-n", type=int, default=500)
    ap.add_argument("--title", default="PCA")
    a = ap.parse_args()

    samples, genes, mat = read_matrix(Path(a.input))
    logm = np.log2(mat + 1.0)
    order = np.argsort(-logm.var(axis=1, ddof=1))[: min(a.top_n, logm.shape[0])]
    x = logm[order].T  # samples x genes
    x = x - x.mean(axis=0, keepdims=True)
    u, s, _vt = np.linalg.svd(x, full_matrices=False)
    scores = u * s
    var = (s**2) / max(1, x.shape[0] - 1)
    ratio = var / var.sum()
    if scores.shape[1] < 2:
        raise SystemExit("[zs-plot] ERROR need at least 2 components")

    groups = read_groups(Path(a.meta) if a.meta else None, samples)
    family = pick_font()
    plt.rcParams.update(
        {
            "font.family": family,
            "font.size": BASE_PT,
            "pdf.fonttype": 42,
            "svg.fonttype": "none",
            "axes.spines.top": False,
            "axes.spines.right": False,
            "axes.linewidth": 0.4,
            "xtick.major.width": 0.4,
            "ytick.major.width": 0.4,
            "axes.grid": False,
        }
    )
    fig, ax = plt.subplots(figsize=(89 / 25.4, 80 / 25.4))
    if groups:
        levels = list(dict.fromkeys(groups))
        for i, lv in enumerate(levels):
            idx = [j for j, g in enumerate(groups) if g == lv]
            ax.scatter(scores[idx, 0], scores[idx, 1], s=14, color=OKABE_ITO[i % len(OKABE_ITO)], label=lv, linewidths=0)
        ax.legend(frameon=False, fontsize=BASE_PT - 1, loc="best")
    else:
        ax.scatter(scores[:, 0], scores[:, 1], s=14, color=OKABE_ITO[4], linewidths=0)
    ax.set_xlabel(f"PC1 ({ratio[0] * 100:.1f}% variance)")
    ax.set_ylabel(f"PC2 ({ratio[1] * 100:.1f}% variance)")
    ax.set_title(a.title, fontsize=BASE_PT + 2, loc="left")
    fig.tight_layout()

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for ext in ("pdf", "svg"):
        fig.savefig(out / f"pca.{ext}")
    fig.savefig(out / "pca.png", dpi=450, facecolor="white")
    plt.close(fig)

    with (out / "pca.result.tsv").open("w", encoding="utf-8") as fh:
        k = min(5, scores.shape[1])
        fh.write("sample\t" + "\t".join(f"PC{i + 1}" for i in range(k)) + ("\tgroup\n" if groups else "\n"))
        for j, name in enumerate(samples):
            line = name + "\t" + "\t".join(f"{scores[j, i]:.6g}" for i in range(k))
            fh.write(line + (f"\t{groups[j]}\n" if groups else "\n"))

    prov = {
        "figure": "pca",
        "kind": "pca",
        "engine": "python",
        "python": sys.version.split()[0],
        "numpy": np.__version__,
        "matplotlib": matplotlib.__version__,
        "font_family": family,
        "base_pt": BASE_PT,
        "width_mm": 89,
        "height_mm": 80,
        "png_dpi": 450,
        "input": Path(a.input).name,
        "n_samples": len(samples),
        "n_genes_used": int(len(order)),
        "selection": f"top {len(order)} genes by variance of log2(x+1), centred, SVD",
        "variance_explained": [round(float(r), 6) for r in ratio[:5]],
        "grouped": bool(groups),
        "files": ["pca.pdf", "pca.svg", "pca.png"],
    }
    (out / "pca.provenance.json").write_text(json.dumps(prov, indent=2, ensure_ascii=False), encoding="utf-8")
    print("[zs-plot] wrote pca (pca)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
