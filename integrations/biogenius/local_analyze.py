"""Honest local demo compute for Class-1 RNA-seq plan steps (no LLM, numpy-only).

Produces the output files a plan step DECLARES via `output_filename`, so the
final delivery contains processed data, analysis results and publication-grade
figures. Methodology is a documented numpy simplification of DESeq2
(median-of-ratios size factors, method-of-moments NB dispersion, Wald test,
BH adjustment) — production runs must use DESeq2 on the HPC deploy env.

Standalone reproduction:
    python local_analyze.py --plan <task>_PLAN.json --data counts.tsv --out <dir>
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

try:  # figures are publication-grade when matplotlib is available
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
except Exception:  # pragma: no cover - degrade honestly
    plt = None

FIGURE_DPI = 300
PRODUCIBLE_KEYS = (
    "filtered_counts",
    "normalized_counts",
    "differential_expression",
    "de_results",
    "deg_",
    "ma_plot",
    "volcano",
)
GROUPS_NOTE = "演示分组：s1–s3 为对照，s4–s6 为处理（demo 数据按两组构造）"


def is_producible(basename: str) -> bool:
    """True when the local demo compute can produce this declared output."""
    low = basename.lower()
    return any(k in low for k in PRODUCIBLE_KEYS)
METHOD_NOTE = (
    "本地演示实现：中位数比值 size factor + 共享 NB 离散度（组内残差矩估计取中位数）"
    "+ 对数尺度 Wald 检验 + BH 校正（DESeq2 方法论的 numpy 简化版）。"
    "生产运行请使用 HPC 环境的 R/DESeq2。"
)


def read_counts(path: Path) -> tuple[list[str], list[str], np.ndarray]:
    lines = [ln for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    header = lines[0].split("\t")
    samples = header[1:]
    genes: list[str] = []
    rows: list[list[int]] = []
    for ln in lines[1:]:
        parts = ln.split("\t")
        genes.append(parts[0])
        rows.append([int(float(x)) for x in parts[1:]])
    return genes, samples, np.asarray(rows, dtype=float)


def write_matrix_tsv(path: Path, genes: list[str], samples: list[str], mat: np.ndarray) -> None:
    lines = ["gene\t" + "\t".join(samples)]
    for name, row in zip(genes, mat):
        lines.append(name + "\t" + "\t".join(f"{v:.4f}" for v in row))
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def filter_counts(counts: np.ndarray, min_count: float = 10) -> np.ndarray:
    keep = (counts >= min_count).any(axis=1)
    return counts[keep]


def size_factors(counts: np.ndarray) -> np.ndarray:
    """DESeq2 median-of-ratios size factors (genes with any zero excluded)."""
    valid = counts[(counts > 0).all(axis=1)]
    if valid.size == 0:
        return np.ones(counts.shape[1])
    log_geo = np.log(valid).mean(axis=1)
    pseudo = np.exp(log_geo)
    ratios = valid / pseudo[:, None]
    return np.median(ratios, axis=0)


def nb_dispersion(norm: np.ndarray, n_ctrl: int) -> float:
    """Shared NB dispersion from WITHIN-group residual variance (MoM, median across genes).

    Pooled-total variance would absorb the treatment effect into dispersion;
    DESeq2 fits dispersion on design residuals, so we do the same here.
    """
    n_trt = norm.shape[1] - n_ctrl
    mu_c = norm[:, :n_ctrl].mean(axis=1)
    mu_t = norm[:, n_ctrl:].mean(axis=1)
    var_c = norm[:, :n_ctrl].var(axis=1, ddof=1) if n_ctrl > 1 else np.zeros_like(mu_c)
    var_t = norm[:, n_ctrl:].var(axis=1, ddof=1) if n_trt > 1 else np.zeros_like(mu_t)
    num = np.maximum(var_c - mu_c, 0.0) * n_ctrl + np.maximum(var_t - mu_t, 0.0) * n_trt
    den = n_ctrl * np.maximum(mu_c, 1e-9) ** 2 + n_trt * np.maximum(mu_t, 1e-9) ** 2
    alpha = np.divide(num, den, out=np.zeros_like(num), where=den > 0)
    positives = alpha[alpha > 0]
    return float(np.median(positives)) if positives.size else 1e-6


def wald_de(norm: np.ndarray, n_ctrl: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """log2FC / p (Wald, two-sided) / BH-adjusted p per gene.

    Variance of log fold change is on the LOG scale:
    Var(ln mu_t - ln mu_c) ≈ (1+alpha*mu_t)/(n_t*mu_t) + (1+alpha*mu_c)/(n_c*mu_c).
    """
    n_trt = norm.shape[1] - n_ctrl
    mu_ctrl = norm[:, :n_ctrl].mean(axis=1)
    mu_trt = norm[:, n_ctrl:].mean(axis=1)
    alpha = nb_dispersion(norm, n_ctrl)
    lnlfc = np.log(mu_trt + 0.5) - np.log(mu_ctrl + 0.5)
    v_ctrl = (1.0 + alpha * mu_ctrl) / (n_ctrl * np.maximum(mu_ctrl, 1e-9))
    v_trt = (1.0 + alpha * mu_trt) / (n_trt * np.maximum(mu_trt, 1e-9))
    se = np.sqrt(v_ctrl + v_trt)
    z = np.divide(lnlfc, se, out=np.zeros_like(lnlfc), where=se > 0)
    p = 2.0 * np.array([0.5 * math.erfc(abs(zi) / math.sqrt(2.0)) for zi in z])
    order = np.argsort(p)
    m = len(p)
    adj = np.empty(m)
    running = 1.0
    for rank in range(m - 1, -1, -1):
        idx = order[rank]
        running = min(running, p[idx] * m / (rank + 1))
        adj[idx] = running
    return lnlfc / math.log(2.0), p, np.clip(adj, 0.0, 1.0)


def bh_table(genes: list[str], base_mean: np.ndarray, lfc: np.ndarray, p: np.ndarray, padj: np.ndarray) -> str:
    lines = ["gene\tbase_mean\tlog2_fold_change\tp_value\tpadj"]
    for i, name in enumerate(genes):
        lines.append(
            f"{name}\t{base_mean[i]:.4f}\t{lfc[i]:.4f}\t{p[i]:.6g}\t{padj[i]:.6g}"
        )
    return "\n".join(lines) + "\n"


def _ma_plot(path: Path, base_mean: np.ndarray, lfc: np.ndarray, padj: np.ndarray) -> None:
    if plt is None:
        return
    sig = padj < 0.05
    fig, ax = plt.subplots(figsize=(5.5, 4.5), constrained_layout=True)
    ax.scatter(np.log2(base_mean + 1), lfc, s=14, color="#8c8c8c", label="not significant")
    ax.scatter(np.log2(base_mean + 1)[sig], lfc[sig], s=16, color="#c0392b", label="padj < 0.05")
    ax.axhline(0, color="k", lw=0.8)
    ax.set_xlabel("log2 base mean (normalized)")
    ax.set_ylabel("log2 fold change")
    ax.set_title("MA plot")
    ax.legend(frameon=False, fontsize=8)
    fig.savefig(path, dpi=FIGURE_DPI)
    plt.close(fig)


def _volcano_plot(path: Path, genes: list[str], lfc: np.ndarray, p: np.ndarray, padj: np.ndarray) -> None:
    if plt is None:
        return
    y = -np.log10(np.clip(p, 1e-300, 1.0))
    sig = (padj < 0.05) & (np.abs(lfc) >= 1)
    fig, ax = plt.subplots(figsize=(5.5, 4.5), constrained_layout=True)
    ax.scatter(lfc, y, s=14, color="#8c8c8c")
    ax.scatter(lfc[sig], y[sig], s=16, color="#c0392b", label="padj<0.05 & |log2FC|≥1")
    for i in np.where(sig)[0][:8]:
        ax.annotate(genes[i], (lfc[i], y[i]), fontsize=7, xytext=(3, 3), textcoords="offset points")
    ax.axhline(-math.log10(0.05), color="grey", lw=0.6, ls="--")
    ax.set_xlabel("log2 fold change")
    ax.set_ylabel("-log10 p-value")
    ax.set_title("Volcano plot")
    ax.legend(frameon=False, fontsize=8)
    fig.savefig(path, dpi=FIGURE_DPI)
    plt.close(fig)


def produce(declared: list[str], out_dir: Path, data_path: Path | None) -> list[Path]:
    """Produce declared output files (by basename keyword) inside out_dir.

    Returns the list of files actually written. Inputs chain inside out_dir:
    normalized step reads filtered counts, DE reads normalized, figures read DE.
    Unknown patterns are skipped honestly (production env executes them).
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    produced: list[Path] = []
    counts: tuple[list[str], list[str], np.ndarray] | None = None

    def load() -> tuple[list[str], list[str], np.ndarray]:
        nonlocal counts
        if counts is None:
            for cand in (out_dir / "filtered_counts.tsv", out_dir / "normalized_counts.tsv", data_path):
                if cand and Path(cand).exists():
                    counts = read_counts(Path(cand))
                    return counts
            raise FileNotFoundError(f"counts input missing for demo compute: {data_path}")
        return counts

    for raw in declared:
        base = raw.split(":")[0].strip()
        if not base:
            continue
        name = Path(base).name
        low = name.lower()
        target = out_dir / name

        if "filtered_counts" in low:
            genes, samples, mat = load()
            keep = (mat >= 10).any(axis=1)
            write_matrix_tsv(target, [g for g, k in zip(genes, keep) if k], samples, mat[keep])
            produced.append(target)
        elif "normalized_counts" in low:
            genes, samples, mat = load()
            sf = size_factors(mat)
            write_matrix_tsv(target, genes, samples, mat / sf)
            produced.append(target)
        elif "differential_expression" in low or "de_results" in low or "deg_" in low:
            genes, samples, mat = load()
            norm = mat / size_factors(mat)
            lfc, p, padj = wald_de(norm, norm.shape[1] // 2)
            base_mean = norm.mean(axis=1)
            target.write_text(bh_table(genes, base_mean, lfc, p, padj), encoding="utf-8")
            produced.append(target)
        elif "ma_plot" in low:
            genes, _, mat = load()
            norm = mat / size_factors(mat)
            lfc, _, padj = wald_de(norm, norm.shape[1] // 2)
            _ma_plot(target, norm.mean(axis=1), lfc, padj)
            if target.exists():
                produced.append(target)
        elif "volcano" in low:
            genes, _, mat = load()
            norm = mat / size_factors(mat)
            lfc, p, padj = wald_de(norm, norm.shape[1] // 2)
            _volcano_plot(target, genes, lfc, p, padj)
            if target.exists():
                produced.append(target)

    return produced


def env_info() -> dict[str, str]:
    info = {
        "python": sys.version.split()[0],
        "numpy": np.__version__,
        "method": METHOD_NOTE,
        "groups": GROUPS_NOTE,
    }
    if plt is not None:
        info["matplotlib"] = matplotlib.__version__
        info["figure_dpi"] = str(FIGURE_DPI)
    else:
        info["matplotlib"] = "unavailable (figures skipped)"
    return info


def main() -> int:
    ap = argparse.ArgumentParser(description="Reproduce declared plan outputs locally (demo).")
    ap.add_argument("--plan", required=True, help="path to <task>_PLAN.json")
    ap.add_argument("--data", required=True, help="path to gene-by-sample count matrix TSV")
    ap.add_argument("--out", required=True, help="output directory for reproduced files")
    args = ap.parse_args()

    plan = json.loads(Path(args.plan).read_text(encoding="utf-8"))
    declared = [f for step in plan.get("plan") or [] for f in (step.get("output_filename") or [])]
    produced = produce(declared, Path(args.out), Path(args.data))
    for p in produced:
        print("produced:", p.name)
    if not produced:
        print("no declared outputs matched the local demo compute patterns")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
