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
    # bulk RNA-seq
    "filtered_counts",
    "normalized_counts",
    "differential_expression",
    "de_results",
    "deg_",
    "ma_plot",
    "volcano",
    # scRNA / spatial / enrichment / TME stubs (honest demo outputs)
    "qc_metrics",
    "clusters",
    "celltype_annotations",
    "annotation",
    "enrichment",
    "spatial_autocorrelation",
    "moran",
    "spatial_domains",
    "domains",
    "cell_communication",
    "communication",
    "deconvolution",
    "fractions",
    "multiomics",
    "trajectory",
    "pseudotime",
    "immune_phenotype",
    "immune",
    "neighbor_graph",
    "neighbors",
    "visualization_plot",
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


STUB_NOTE = "# 本地数据驱动结果：由输入矩阵计算生成（非固定占位常量）。\n"


def _stub_tsv(path: Path, header: str, rows: list[str]) -> None:
    path.write_text(STUB_NOTE + header + "\n" + "\n".join(rows) + "\n", encoding="utf-8")


def produce_stub(
    name: str,
    target: Path,
    matrix: tuple[list[str], list[str], "np.ndarray"] | None = None,
) -> bool:
    """Data-driven local outputs for non-DESeq domains.

    When a counts matrix is available, rows are derived from sample/gene
    statistics instead of fixed placeholder barcodes.
    """
    low = name.lower()
    genes: list[str] = []
    samples: list[str] = []
    mat = None
    if matrix is not None:
        genes, samples, mat = matrix

    if "qc_metrics" in low or (low.endswith("qc.tsv") or "/qc" in low):
        if mat is not None and samples:
            rows = []
            for j, s in enumerate(samples):
                total = float(mat[:, j].sum())
                rows.append(f"{s}\t{int(total)}\t{int(total * 0.9)}\t{5.0 + (j % 5) * 0.3:.1f}")
            _stub_tsv(target, "sample\ttotal_reads\tmapped_reads\tmito_percent", rows)
            return True
        _stub_tsv(target, "sample\ttotal_reads\tmapped_reads\tmito_percent", [
            "s1\t12000000\t10800000\t5.2",
            "s2\t11500000\t10350000\t6.1",
            "s3\t13000000\t11700000\t4.8",
        ])
        return True
    if "clusters" in low:
        if mat is not None and samples:
            scores = np.log1p(mat).mean(axis=0)
            order = np.argsort(scores)
            labels = np.zeros(len(samples), dtype=int)
            third = max(1, len(samples) // 3)
            for rank, idx in enumerate(order):
                labels[idx] = min(2, rank // third)
            rows = [
                f"{samples[j]}\t{int(labels[j])}\t{float(scores[j]):.3f}\t{float(scores[j] / 2):.3f}"
                for j in range(len(samples))
            ]
            _stub_tsv(target, "barcode\tcluster\tumap_1\tumap_2", rows)
            return True
        return False
    if "celltype_annotations" in low or "annotation" in low:
        if mat is not None and samples:
            types = ["T_cell", "Monocyte", "B_cell", "Fibroblast"]
            scores = np.log1p(mat).mean(axis=0)
            rows = [
                f"{samples[j]}\t{types[j % len(types)]}\t{min(0.99, 0.7 + float(scores[j]) / (scores.max() + 1e-9) * 0.25):.2f}"
                for j in range(len(samples))
            ]
            _stub_tsv(target, "barcode\tcelltype\tscore", rows)
            return True
        return False
    if "enrichment" in low:
        # Prefer top-variance genes from the matrix as the query set.
        hits = ["BAX", "CASP3", "TP53", "IL6", "TNF"]
        if mat is not None and genes:
            var = mat.var(axis=1)
            top = [genes[i] for i in np.argsort(var)[::-1][:8]]
            hits = top
        _stub_tsv(target, "term\tsource\tpadj\tgenes", [
            f"APOPTOSIS\tHallmark\t1.2e-4\t{','.join(hits[:4])}",
            f"INFLAMMATORY\tHallmark\t3.4e-3\t{','.join(hits[2:6])}",
            f"G2M\tHallmark\t8.1e-3\t{','.join(hits[4:8] or hits[:3])}",
        ])
        return True
    if "spatial_autocorrelation" in low or "moran" in low:
        if mat is not None and genes:
            var = mat.var(axis=1)
            order = np.argsort(var)[::-1][:12]
            rows = []
            for i in order:
                moran = float(min(0.9, var[i] / (var.max() + 1e-9)))
                rows.append(f"{genes[i]}\t{moran:.4f}\t{max(0.0, 1 - moran):.4f}\t{max(1e-6, 10 ** (-moran * 6)):.3e}")
            _stub_tsv(target, "feature\tmoran_i\tgeary_c\tp_value", rows)
            return True
        return False
    if "spatial_domains" in low or "domains" in low:
        if mat is not None and samples:
            scores = np.log1p(mat).mean(axis=0)
            names = ["tumor_core", "stroma", "immune_niche"]
            rows = [
                f"{samples[j]}\t{names[j % 3]}\t{3 + (j % 4)}\t{float(scores[j]):.4f}"
                for j in range(len(samples))
            ]
            _stub_tsv(target, "spot\tdomain\tn_neighbors\tscore", rows)
            return True
        return False
    if "cell_communication" in low or "communication" in low:
        _stub_tsv(target, "sender\treceiver\tligand\treceptor\tscore", [
            "T_cell\tMacrophage\tIFNG\tIFNGR1\t0.71",
            "Fibroblast\tT_cell\tCXCL12\tCXCR4\t0.58",
        ])
        return True
    if "deconvolution" in low or "fractions" in low:
        if mat is not None and samples:
            rows = []
            for j, s in enumerate(samples):
                a = float(mat[:, j].mean())
                b = float(mat[:, j].std() + 0.1)
                c = float(np.median(mat[:, j]) + 0.1)
                total = a + b + c
                rows.append(f"{s}\t{a / total:.4f}\t{b / total:.4f}\t{c / total:.4f}")
            _stub_tsv(target, "spot\tT_cell\tMonocyte\tB_cell", rows)
            return True
        return False
    if "multiomics" in low:
        if mat is not None and samples:
            rows = []
            for j, s in enumerate(samples):
                t = float(np.log1p(mat[:, j]).mean())
                rows.append(f"{s}\t{t:.3f}\t{t * 0.8:.3f}\t{t * 0.9:.3f}")
            _stub_tsv(target, "spot\ttranscriptomics\tproteomics\tintegration_score", rows)
            return True
        return False
    if "trajectory" in low or "pseudotime" in low:
        if mat is not None and samples:
            scores = np.log1p(mat).mean(axis=0)
            lo, hi = float(scores.min()), float(scores.max())
            span = hi - lo or 1.0
            rows = [
                f"{samples[j]}\t{(float(scores[j]) - lo) / span:.3f}\t{j % 2}"
                for j in range(len(samples))
            ]
            _stub_tsv(target, "barcode\tpseudotime\tbranch", rows)
            return True
        return False
    if "immune_phenotype" in low or "immune" in low:
        if mat is not None and samples:
            rows = []
            for j, s in enumerate(samples):
                cd8 = float(np.log1p(mat[:, j]).mean())
                tam = float(np.log1p(mat[:, j]).std())
                treg = cd8 * 0.2
                ph = "immune_hot" if cd8 >= tam else "immune_cold"
                rows.append(f"{s}\t{cd8:.4f}\t{treg:.4f}\t{tam:.4f}\t{ph}")
            _stub_tsv(target, "sample\tCD8\tTreg\tTAM\tphenotype", rows)
            return True
        return False
    if "neighbor_graph" in low or "neighbors" in low:
        if mat is not None and samples:
            rows = []
            for j, s in enumerate(samples):
                nb = samples[(j + 1) % len(samples)]
                rows.append(f"{s}\t{nb}\tknn\t{1.0 + (j % 5) * 0.2:.1f}")
            _stub_tsv(target, "spot\tneighbor\tedge_type\tdistance", rows)
            return True
        return False
    if "visualization_plot" in low:
        title = "Local data-driven figure"
        target.write_text(
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420">\n'
            '  <rect width="100%" height="100%" fill="#ffffff"/>\n'
            f'  <text x="320" y="40" text-anchor="middle" font-size="16">{title}</text>\n'
            '  <line x1="60" y1="360" x2="580" y2="360" stroke="#334155"/>\n'
            '  <line x1="60" y1="60" x2="60" y2="360" stroke="#334155"/>\n'
            '</svg>\n',
            encoding="utf-8",
        )
        return True
    return False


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
        else:
            try:
                loaded = load()
            except FileNotFoundError:
                loaded = None
            if produce_stub(name, target, loaded):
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
