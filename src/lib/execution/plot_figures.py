#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 作图脚本。从差异表重画火山图、柱状图或样本均值图。
# 火山图用 matplotlib（Agg）和 DejaVu Sans，不手写像素字体。
# 图里只写科学标题和坐标轴，不写产品名称。图注写在《使用说明.md》。
# 复现命令：python3 code/plot_figures.py

import math
import re
import sys
from pathlib import Path

# 步骤 1：定位输入表和输出目录。
# 作业目录同时有 in/ 与 out/；解压后的交付包里 code/ 与 figures/、results/ 同级。
CODE_DIR = Path(__file__).resolve().parent
ROOT = CODE_DIR.parent
IN_DIR = ROOT / "in" if (ROOT / "out").is_dir() else ROOT / "processed_data"
OUT_DIR = ROOT / "out" if (ROOT / "out").is_dir() else ROOT
FIG_DIR = OUT_DIR / "figures" if (ROOT / "out").is_dir() else ROOT / "figures"
RESULT_DIR = OUT_DIR / "results" if (ROOT / "out").is_dir() else ROOT / "results"

WIDTH_IN, HEIGHT_IN, DPI = 8.0, 6.0, 300
PADJ_FLOOR = 1e-300
# Same Okabe–Ito roles as pipelines/tianhe/plots/r/theme.R.
UP = "#D55E00"
DOWN = "#0072B2"
NS = "#999999"
INK = "#000000"
GRID = "#999999"
SKIP_TABLES = {"result.tsv", "summary.tsv", "analysis_steps.tsv"}
SYMBOL_HEADERS = ("symbol", "gene_symbol", "genesymbol", "gene_name", "genename", "external_gene_name")

# Plot kinds unified across `src/lib/plot/captions.ts` PLOT_KINDS. The matplotlib
# backend here only renders volcano/ma_plot/heatmap/box/violin; bar/pca/scatter/
# dot/km have a pure-TS SVG path and intentionally do not go through matplotlib
# here.
PLOT_KIND_WHITELIST = (
    "volcano",
    "ma_plot",
    "heatmap",
    "bar",
    "pca",
    "scatter",
    "box",
    "violin",
    "dot",
    "km",
)

DEFAULT_TITLES = {
    "volcano": "Volcano plot",
    "ma_plot": "MA plot",
    "heatmap": "Heatmap",
    "bar": "Bar chart",
    "pca": "Sample means",
    "scatter": "Embedding scatter",
    "box": "Box plot",
    "violin": "Violin plot",
    "dot": "Dot plot",
    "km": "Kaplan-Meier",
}


def _default_title(kind):
    return DEFAULT_TITLES.get(kind, "Volcano plot")


def read_tsv(path):
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        rows.append(line.split("\t") if "\t" in line else line.split(","))
    return rows


def load_figure():
    path = CODE_DIR / "params.json"
    figure = {}
    if path.is_file():
        try:
            import json

            figure = json.loads(path.read_text(encoding="utf-8")).get("figure") or {}
        except (OSError, ValueError):
            figure = {}
    kind = str(figure.get("kind") or "volcano")
    if kind not in PLOT_KIND_WHITELIST:
        kind = "volcano"
    return {
        "kind": kind,
        "padj": float(figure.get("padj") or 0.05),
        "absLog2Fc": float(figure.get("absLog2Fc") or 1),
        "topN": int(figure.get("topN") or 10),
        "title": str(figure.get("title") or _default_title(kind)),
        "inputName": str(figure.get("inputName") or ""),
    }


def xml_text(value):
    return (
        value.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def finite(cell):
    if cell is None:
        return None
    text = str(cell).strip()
    if not text or text.lower() in {"na", "nan", "null", "none", "."}:
        return None
    try:
        value = float(text)
    except ValueError:
        return None
    if math.isfinite(value):
        return value
    return None


def format_num(value):
    if value is None or not isinstance(value, (int, float)) or not math.isfinite(value):
        return "NA"
    if value == 0:
        return "0"
    if abs(value) >= 1000 or abs(value) < 0.001:
        return f"{value:.4e}"
    rounded = round(value * 1e6) / 1e6
    return str(int(rounded) if rounded == int(rounded) else rounded)


def iter_tables():
    folders = [IN_DIR, OUT_DIR, OUT_DIR / "results", ROOT / "results"]
    seen = set()
    for folder in folders:
        if not folder.is_dir():
            continue
        for path in sorted(folder.glob("*.tsv")) + sorted(folder.glob("*.csv")):
            if path.name.lower() in SKIP_TABLES or path in seen:
                continue
            seen.add(path)
            rows = read_tsv(path)
            if len(rows) >= 2:
                yield path, rows


def find_volcano_table():
    # 步骤 2：找带 gene 与 log2FC 列的表。没有这张表就不改已有图。
    for path, rows in iter_tables():
        header = [cell.strip().lower() for cell in rows[0]]
        if ("gene" in header or "gene_id" in header or "id" in header) and any("log2" in cell for cell in header):
            return path, rows
    return None, None


def column_index(header, names):
    for name in names:
        if name in header:
            return header.index(name)
    return None


def parse_volcano(rows):
    header = [cell.strip().lower() for cell in rows[0]]
    gene_i = column_index(header, ("gene", "gene_id", "geneid", "id"))
    fc_i = next((i for i, cell in enumerate(header) if "log2" in cell), None)
    if gene_i is None or fc_i is None:
        return [], "padj"
    padj_i = column_index(header, ("padj", "fdr", "qvalue", "q_value", "adj.p.val", "padjust"))
    p_i = column_index(header, ("pvalue", "p_value", "p.value", "pval", "p"))
    mean_i = next((i for i, cell in enumerate(header) if "mean" in cell), None)
    symbol_i = column_index(header, SYMBOL_HEADERS)
    y_axis = "padj" if padj_i is not None else "pvalue"
    genes = []
    for row in rows[1:]:
        if gene_i >= len(row):
            continue
        gene = (row[gene_i] or "").strip()
        if not gene:
            continue
        score_cell = row[padj_i] if padj_i is not None and padj_i < len(row) else None
        if padj_i is None and p_i is not None and p_i < len(row):
            score_cell = row[p_i]
        genes.append(
            {
                "gene": gene,
                "symbol": (row[symbol_i] or "").strip() if symbol_i is not None and symbol_i < len(row) else "",
                "baseMean": finite(row[mean_i]) if mean_i is not None and mean_i < len(row) else None,
                "log2FC": finite(row[fc_i]) if fc_i < len(row) else None,
                "pvalue": finite(row[p_i]) if p_i is not None and p_i < len(row) else None,
                "padj": finite(score_cell) if score_cell is not None else None,
            }
        )
    return genes, y_axis


def classify(gene, padj_cut, lfc_cut):
    padj = gene["padj"]
    log2fc = gene["log2FC"]
    if padj is None or log2fc is None:
        return "na"
    if padj < padj_cut and log2fc >= lfc_cut:
        return "up"
    if padj < padj_cut and log2fc <= -lfc_cut:
        return "down"
    return "ns"


def y_cap_for(genes):
    finite_y = []
    for gene in genes:
        padj = gene["padj"]
        if padj is not None and padj >= PADJ_FLOOR:
            finite_y.append(-math.log10(padj))
    if not finite_y:
        return -math.log10(PADJ_FLOOR), PADJ_FLOOR
    y_cap = max(finite_y) * 1.05
    if y_cap <= 0:
        y_cap = 1.0
    return y_cap, 10 ** (-y_cap)


def needs_cap(gene):
    padj = gene["padj"]
    if padj is None:
        return False
    if padj <= 0 or padj < PADJ_FLOOR:
        return True
    pvalue = gene["pvalue"]
    return pvalue is not None and pvalue <= 0 and padj < PADJ_FLOOR


def build_genes(genes, y_axis, figure):
    # 步骤 3：全部可计算的基因上色。NA 行不画但计入结果表。
    # padj<=0、低于 1e-300，或 pvalue==0 且没有可用 padj 时，-log10 封顶，避免 inf 把坐标轴撑坏。
    del y_axis
    padj_cut = figure["padj"]
    lfc_cut = figure["absLog2Fc"]
    y_cap, padj_cap = y_cap_for(genes)
    prepared = []
    for gene in genes:
        category = classify(gene, padj_cut, lfc_cut)
        capped = False
        y_value = None
        if category != "na":
            if needs_cap(gene):
                capped = True
                y_value = y_cap
            else:
                y_value = -math.log10(gene["padj"])
        label = (gene["symbol"] or gene["gene"]).replace("\n", " ")[:40]
        prepared.append({**gene, "y": y_value, "capped": capped, "category": category, "label": label})
    return prepared, y_cap, padj_cap


def counts_of(genes):
    counts = {"up": 0, "down": 0, "ns": 0, "na": 0, "capped": 0, "plotted": 0}
    for gene in genes:
        counts[gene["category"]] = counts.get(gene["category"], 0) + 1
        if gene["category"] != "na":
            counts["plotted"] += 1
        if gene["capped"]:
            counts["capped"] += 1
    return counts


def cap_note(genes, figure, y_cap, padj_cap):
    counts = counts_of(genes)
    return (
        f"{counts['plotted']} genes plotted; {counts['na']} NA rows dropped; "
        f"{counts['capped']} points with padj<=0 or pvalue==0 capped at {padj_cap:.4e} "
        f"(-log10={y_cap:.5g}); y axis ranged above the highest point"
    )


def result_table(genes):
    lines = ["gene\tsymbol\tbaseMean\tlog2FC\tpvalue\tpadj\tnegLog10Padj\tcategory"]
    for gene in genes:
        lines.append(
            "\t".join(
                [
                    gene["gene"],
                    gene["symbol"],
                    format_num(gene["baseMean"]),
                    format_num(gene["log2FC"]),
                    format_num(gene["pvalue"]),
                    format_num(gene["padj"]),
                    format_num(gene["y"]) if gene["y"] is not None else "NA",
                    gene["category"],
                ]
            )
        )
    return "\n".join(lines) + "\n"


def summary_table(genes, figure, y_cap, padj_cap, source):
    counts = counts_of(genes)
    note = cap_note(genes, figure, y_cap, padj_cap)
    rows = [
        ("n_genes", len(genes)),
        ("n_plotted", counts["plotted"]),
        ("n_up", counts["up"]),
        ("n_down", counts["down"]),
        ("n_ns", counts["ns"]),
        ("n_na", counts["na"]),
        ("n_padj_capped", counts["capped"]),
        ("n_padj_missing", counts["na"]),
        ("padj_cutoff", figure["padj"]),
        ("log2fc_cutoff", figure["absLog2Fc"]),
        ("padj_floor", "1e-300"),
        ("padj_cap", f"{padj_cap:.4e}"),
        ("y_cap", f"{y_cap:.5g}"),
        ("y_axis", "-log10(padj)"),
        ("top_n", figure["topN"]),
        ("input", source),
        ("width_in", WIDTH_IN),
        ("height_in", HEIGHT_IN),
        ("dpi", DPI),
        ("png_width", int(WIDTH_IN * DPI)),
        ("png_height", int(HEIGHT_IN * DPI)),
        ("note", note),
    ]
    return "metric\tvalue\n" + "\n".join(f"{key}\t{value}" for key, value in rows) + "\n"


def figure_index(genes, figure, y_cap, padj_cap, source, names):
    counts = counts_of(genes)
    lines = ["# 图表索引", ""]
    for name in names:
        lines.append(f"- `{name}`")
    lines.append("")
    lines.append(
        f"- 参数：|log2FC| ≥ {figure['absLog2Fc']}，padj < {figure['padj']}，标注 {figure['topN']} 个基因。"
        f" Up {counts['up']}，Down {counts['down']}，NS {counts['ns']}。"
    )
    lines.append(f"- 输入文件：`{source}`。{cap_note(genes, figure, y_cap, padj_cap)}。")
    lines.append("")
    return "\n".join(lines)


def write_report(genes, figure, y_cap, padj_cap, source):
    counts = counts_of(genes)
    body = (
        f"- 输入文件：{source}\n"
        f"- 基因数：{len(genes)}；绘制 {counts['plotted']}；NA 行未画 {counts['na']}\n"
        f"- 上调 Up：{counts['up']}\n"
        f"- 下调 Down：{counts['down']}\n"
        f"- 不显著 NS：{counts['ns']}\n"
        f"- 封顶点：{counts['capped']}\n"
        f"- 阈值：|log2FC| ≥ {figure['absLog2Fc']}，padj < {figure['padj']}\n"
        f"- 画布：{WIDTH_IN:g}×{HEIGHT_IN:g} in，{DPI} dpi，PNG {int(WIDTH_IN * DPI)}×{int(HEIGHT_IN * DPI)}\n"
        f"- {cap_note(genes, figure, y_cap, padj_cap)}\n"
        "- `figures/volcano.svg`\n"
        "- `figures/volcano.png`\n"
        "- `figures/volcano.pdf`\n"
        "- `results/result.tsv` — 每个基因一行，含 category（up/down/ns/na）\n"
        "- `results/summary.tsv` — 计数与参数\n"
        "- 见 `figures/FIGURE_INDEX.md`。\n"
    )
    section = "## 作图参数\n\n" + body
    path = OUT_DIR / "REPORT.md"
    if path.is_file():
        text = path.read_text(encoding="utf-8")
        if "## 作图参数" in text:
            text = re.sub(r"## 作图参数[\s\S]*?(?=\n## |\Z)", section, text)
        else:
            text = text.rstrip() + "\n\n" + section
        if not text.endswith("\n"):
            text += "\n"
        path.write_text(text, encoding="utf-8", newline="\n")
    else:
        path.write_text("# 交付\n\n" + section, encoding="utf-8", newline="\n")


def write_outputs(files):
    for path, body in files:
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(body, bytes):
            path.write_bytes(body)
        else:
            path.write_text(body, encoding="utf-8", newline="\n")


def polish_svg(path, counts):
    """Make the matplotlib SVG a browser `<img>`.

    Matplotlib writes `<?xml?>` plus an external SVG 1.1 DOCTYPE. A comment
    before that declaration, or the DOCTYPE itself, makes Chrome paint a
    broken thumbnail. Keep the `<svg>` root and put the count comment inside it.
    """
    text = path.read_text(encoding="utf-8")
    start = text.find("<svg")
    if start < 0:
        return
    root = text[start:]
    if 'fill="#ffffff"' not in root:
        root = re.sub(
            r"(<svg\b[^>]*>)",
            r'\1<rect width="100%" height="100%" fill="#ffffff"/>',
            root,
            count=1,
        )
    comment = (
        f"<!-- n_plotted={counts['plotted']} n_up={counts['up']} "
        f"n_down={counts['down']} n_ns={counts['ns']} -->"
    )
    if "n_plotted=" not in root:
        root = re.sub(r"(<svg\b[^>]*>)", rf"\1{comment}", root, count=1)
    path.write_text(root, encoding="utf-8", newline="\n")


def _boxes_overlap(a, b, pad=3):
    return not (a[2] + pad < b[0] or b[2] + pad < a[0] or a[3] + pad < b[1] or b[3] + pad < a[1])


def place_labels(ax, artists):
    """Greedy offsets so gene names stay inside the axes and do not cover each other."""
    if not artists:
        return
    fig = ax.figure
    fig.canvas.draw()
    renderer = fig.canvas.get_renderer()
    scale = fig.dpi / 72.0
    bounds = ax.get_window_extent(renderer)
    sizes = []
    for artist in artists:
        width, height, _descent = renderer.get_text_width_height_descent(
            artist.get_text(), artist.get_fontproperties(), False
        )
        pad = 0.45 * artist.get_fontsize() * scale
        sizes.append((width + pad, height + pad))
    offsets = []
    for dy in (14, 36, 58, 80, -20, -42, 102, -64):
        offsets.extend(((10, dy), (-10, dy), (24, dy), (-24, dy)))
    placed = []
    order = sorted(range(len(artists)), key=lambda i: artists[i].xy[0])
    for i in order:
        artist = artists[i]
        width, height = sizes[i]
        px, py = ax.transData.transform(artist.xy)
        chosen = None
        chosen_box = None
        for dx, dy in offsets:
            if dx < 0:
                x0 = px + dx * scale - width
            else:
                x0 = px + dx * scale
            y0 = py + dy * scale
            box = (x0, y0, x0 + width, y0 + height)
            if box[0] < bounds.x0 + 4 or box[2] > bounds.x1 - 4 or box[1] < bounds.y0 + 4 or box[3] > bounds.y1 - 4:
                continue
            if any(_boxes_overlap(box, other, pad=6) for other in placed):
                continue
            chosen = (dx, dy)
            chosen_box = box
            break
        if chosen is None:
            dx, dy = 10, 14 + 22 * (len(placed) % 5)
            x0 = px + dx * scale
            y0 = min(bounds.y1 - height - 4, max(bounds.y0 + 4, py + dy * scale))
            chosen = (dx, dy)
            chosen_box = (x0, y0, x0 + width, y0 + height)
        placed.append(chosen_box)
        artist.set_ha("right" if chosen[0] < 0 else "left")
        artist.xyann = chosen


def draw_volcano(genes, figure):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import numpy as np
    from matplotlib.lines import Line2D

    matplotlib.rcParams["font.family"] = "DejaVu Sans"
    matplotlib.rcParams["svg.fonttype"] = "none"
    matplotlib.rcParams["pdf.fonttype"] = 42
    plotted = [gene for gene in genes if gene["category"] != "na"]
    lfc = np.array([gene["log2FC"] for gene in plotted], dtype=float) if plotted else np.array([])
    yy = np.array([gene["y"] for gene in plotted], dtype=float) if plotted else np.array([])
    cat = np.array([gene["category"] for gene in plotted]) if plotted else np.array([])
    capped = np.array([gene["capped"] for gene in plotted]) if plotted else np.array([], dtype=bool)
    fig, ax = plt.subplots(figsize=(WIDTH_IN, HEIGHT_IN), dpi=DPI)
    fig.patch.set_facecolor("white")
    ax.set_facecolor("white")
    lfc_cut = figure["absLog2Fc"]
    padj_cut = figure["padj"]
    y_line = -math.log10(padj_cut) if padj_cut > 0 else 0
    ax.axvline(lfc_cut, color=GRID, ls=(0, (6, 4)), lw=0.9, zorder=1)
    ax.axvline(-lfc_cut, color=GRID, ls=(0, (6, 4)), lw=0.9, zorder=1)
    ax.axhline(y_line, color=GRID, ls=(0, (6, 4)), lw=0.9, zorder=1)

    def scatter(mask, color, size, alpha, zorder, marker="o", edge="none", lw=0):
        if lfc.size == 0 or not np.any(mask):
            return
        ax.scatter(
            lfc[mask],
            yy[mask],
            s=size,
            c=color,
            alpha=alpha,
            marker=marker,
            linewidths=lw,
            edgecolors=edge,
            rasterized=True,
            zorder=zorder,
        )

    if lfc.size:
        scatter((cat == "ns") & ~capped, NS, 9, 0.35, 2)
        scatter((cat == "down") & ~capped, DOWN, 16, 0.9, 3)
        scatter((cat == "up") & ~capped, UP, 16, 0.9, 3)
        scatter((cat == "ns") & capped, NS, 28, 0.95, 4, marker="D", edge=INK, lw=0.6)
        scatter((cat == "down") & capped, DOWN, 28, 0.95, 4, marker="D", edge=INK, lw=0.6)
        scatter((cat == "up") & capped, UP, 28, 0.95, 4, marker="D", edge=INK, lw=0.6)
        x_abs = max(float(np.max(np.abs(lfc))), lfc_cut, 1.0) * 1.15
        y_top = max(float(np.max(yy)), y_line, 1.0) * 1.42
    else:
        x_abs = max(lfc_cut, 1.0) * 1.08
        y_top = max(y_line, 1.0) * 1.12
    ax.set_xlim(-x_abs, x_abs)
    ax.set_ylim(-0.03 * y_top, y_top)
    ax.set_xlabel("log2 fold change", fontsize=12, color=INK)
    ax.set_ylabel("-log10 adjusted p-value", fontsize=12, color=INK)
    ax.set_title(figure["title"], fontsize=14, color=INK, pad=10)
    ax.tick_params(labelsize=10, colors=INK)
    for spine in ax.spines.values():
        spine.set_color(INK)
    counts = counts_of(genes)
    handles = [
        Line2D([0], [0], marker="o", color="none", markerfacecolor=UP, markeredgecolor="none", markersize=7, label=f"Up {counts['up']}"),
        Line2D([0], [0], marker="o", color="none", markerfacecolor=DOWN, markeredgecolor="none", markersize=7, label=f"Down {counts['down']}"),
        Line2D([0], [0], marker="o", color="none", markerfacecolor=NS, markeredgecolor="none", markersize=7, label=f"NS {counts['ns']}"),
    ]
    if counts["capped"]:
        handles.append(
            Line2D(
                [0],
                [0],
                marker="D",
                color="none",
                markerfacecolor="white",
                markeredgecolor=INK,
                markersize=6,
                label=f"Capped {counts['capped']}",
            )
        )
    legend = ax.legend(handles=handles, loc="upper left", bbox_to_anchor=(1.01, 1), frameon=False, borderaxespad=0)
    for text in legend.get_texts():
        text.set_fontsize(9)
    ranked = sorted(
        [gene for gene in plotted if gene["category"] in ("up", "down")],
        key=lambda gene: (gene["padj"] if gene["padj"] is not None else 1, -abs(gene["log2FC"])),
    )
    if len(ranked) < figure["topN"]:
        rest = sorted(plotted, key=lambda gene: (gene["padj"] if gene["padj"] is not None else 1, -abs(gene["log2FC"])))
        chosen = rest[: figure["topN"]]
    else:
        chosen = ranked[: figure["topN"]]
    artists = []
    for gene in chosen:
        artists.append(
            ax.annotate(
                gene["label"],
                xy=(gene["log2FC"], gene["y"]),
                xytext=(8, 6),
                textcoords="offset points",
                fontsize=7,
                color=INK,
                ha="left",
                va="bottom",
                arrowprops={"arrowstyle": "-", "color": GRID, "lw": 0.6, "shrinkA": 0, "shrinkB": 2},
                bbox={"boxstyle": "round,pad=0.15", "fc": "white", "ec": "none", "alpha": 0.85},
                zorder=6,
            )
        )
    fig.subplots_adjust(left=0.14, right=0.76, bottom=0.12, top=0.88)
    place_labels(ax, artists)
    return fig, counts


def emit_volcano(path, rows, figure):
    genes, y_axis = parse_volcano(rows)
    if not genes:
        print("table has no numeric rows")
        return
    if path is not None and not figure["inputName"]:
        figure = {**figure, "inputName": path.name}
    prepared, y_cap, padj_cap = build_genes(genes, y_axis, figure)
    source = figure["inputName"] or (path.name if path else "")
    fig, counts = draw_volcano(prepared, figure)
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    png_path = FIG_DIR / "volcano.png"
    svg_path = FIG_DIR / "volcano.svg"
    pdf_path = FIG_DIR / "volcano.pdf"
    fig.savefig(png_path, dpi=DPI, facecolor="white")
    fig.savefig(svg_path, facecolor="white")
    fig.savefig(pdf_path, facecolor="white")
    import matplotlib.pyplot as plt

    plt.close(fig)
    polish_svg(svg_path, counts)
    names = ["volcano.svg", "volcano.png", "volcano.pdf"]
    index = figure_index(prepared, figure, y_cap, padj_cap, source, names)
    table = result_table(prepared)
    summary = summary_table(prepared, figure, y_cap, padj_cap, source)
    files = [
        (FIG_DIR / "FIGURE_INDEX.md", index),
        (RESULT_DIR / "result.tsv", table),
        (RESULT_DIR / "summary.tsv", summary),
    ]
    write_report(prepared, figure, y_cap, padj_cap, source)
    for name in names:
        files.append((OUT_DIR / name, (FIG_DIR / name).read_bytes()))
    files.append((OUT_DIR / "volcano.svg", svg_path.read_text(encoding="utf-8")))
    write_outputs(files)
    print(f"wrote volcano from {path.name if path else 'table'} genes={counts['plotted']}")


def emit_columns(kind, labels, values, source_name):
    if kind == "bar":
        shown = list(zip(labels, values))[:40]
        svg = simple_bars([label for label, _value in shown], [value for _label, value in shown], "Bar chart")
        table = "label\tvalue\n" + "\n".join(f"{label}\t{value}" for label, value in zip(labels, values)) + "\n"
        summary = f"metric\tvalue\nn_rows\t{len(labels)}\nkind\tbar\ninput\t{source_name}\n"
        note = "Bar chart from the bound table"
    else:
        scores, ratios = pca_scores(values)
        svg = pca_svg(labels, scores, ratios)
        table = "sample\tPC1\tPC2\n" + "\n".join(f"{label}\t{s[0]}\t{s[1]}" for label, s in zip(labels, scores)) + "\n"
        summary = (
            f"metric\tvalue\nn_samples\t{len(labels)}\nvariance_pc1\t{ratios[0]}\nvariance_pc2\t{ratios[1]}\n"
            f"kind\tpca\ninput\t{source_name}\nrenderer\tpython-svg\n"
        )
        note = "PCA of log2(x+1), samples in PC1/PC2"
    index = f"# 图表索引\n\n- `{kind}.svg` — {note}\n\n结果表是 `results/result.tsv`，由输入表计算。\n"
    files = [
        (FIG_DIR / f"{kind}.svg", svg),
        (FIG_DIR / "FIGURE_INDEX.md", index),
        (RESULT_DIR / "result.tsv", table),
        (RESULT_DIR / "summary.tsv", summary),
    ]
    if (ROOT / "out").is_dir() or OUT_DIR.name == "out":
        files.append((OUT_DIR / f"{kind}.svg", svg))
    write_outputs(files)
    print(f"wrote {kind} rows={len(labels)}")


def pca_scores(samples):
    """PC1/PC2 scores and variance ratios for samples x genes. Stdlib only, deterministic."""
    n, p = len(samples), len(samples[0])
    means = [sum(row[j] for row in samples) / n for j in range(p)]
    x = [[row[j] - means[j] for j in range(p)] for row in samples]
    # Work in sample space (n x n Gram matrix): n is small, p can be large.
    gram = [[sum(a * b for a, b in zip(x[i], x[k])) / max(1, n - 1) for k in range(n)] for i in range(n)]
    total = sum(gram[i][i] for i in range(n)) or 1.0
    vectors, values = [], []
    for _ in range(2):
        v = [1.0 / math.sqrt(n) + 0.01 * (i + 1) for i in range(n)]
        for u in vectors:
            dot = sum(a * b for a, b in zip(v, u))
            v = [a - dot * b for a, b in zip(v, u)]
        norm = math.sqrt(sum(a * a for a in v)) or 1.0
        v = [a / norm for a in v]
        eig = 0.0
        for _it in range(500):
            w = [sum(gram[i][k] * v[k] for k in range(n)) for i in range(n)]
            for u in vectors:
                dot = sum(a * b for a, b in zip(w, u))
                w = [a - dot * b for a, b in zip(w, u)]
            norm = math.sqrt(sum(a * a for a in w))
            if norm < 1e-14:
                break
            w = [a / norm for a in w]
            eig = norm
            if sum((a - b) ** 2 for a, b in zip(w, v)) < 1e-18:
                v = w
                break
            v = w
        # Fix the sign so the output is reproducible across runs and platforms.
        pivot = max(range(n), key=lambda i: abs(v[i]))
        if v[pivot] < 0:
            v = [-a for a in v]
        vectors.append(v)
        values.append(eig)
    scores = [[math.sqrt(max(values[c], 0.0) * max(1, n - 1)) * vectors[c][i] for c in range(2)] for i in range(n)]
    return scores, [values[0] / total, values[1] / total]


def pca_svg(labels, scores, ratios):
    w, h, left, right, top, bottom = 640, 460, 64, 24, 44, 56
    xs = [s[0] for s in scores]
    ys = [s[1] for s in scores]
    pad_x = (max(xs) - min(xs) or 1.0) * 0.08
    pad_y = (max(ys) - min(ys) or 1.0) * 0.08
    x0, x1 = min(xs) - pad_x, max(xs) + pad_x
    y0, y1 = min(ys) - pad_y, max(ys) + pad_y

    def sx(v):
        return left + (v - x0) / (x1 - x0) * (w - left - right)

    def sy(v):
        return h - bottom - (v - y0) / (y1 - y0) * (h - top - bottom)

    def ticks(lo, hi):
        raw = (hi - lo) / 5 or 1.0
        mag = 10 ** math.floor(math.log10(raw))
        step = next((m * mag for m in (1, 2, 5, 10) if m * mag >= raw), raw)
        t, out = math.ceil(lo / step) * step, []
        while t <= hi + step * 1e-6:
            out.append(round(t, 10))
            t += step
        return out

    font = 'font-family="DejaVu Sans, Arial, Helvetica, sans-serif"'
    parts = [
        f'<text x="{left}" y="26" fill="{INK}" font-size="14" {font}>Principal component analysis</text>',
        f'<line x1="{left}" y1="{h - bottom}" x2="{w - right}" y2="{h - bottom}" stroke="#000000"/>',
        f'<line x1="{left}" y1="{top}" x2="{left}" y2="{h - bottom}" stroke="#000000"/>',
    ]
    for t in ticks(x0, x1):
        parts.append(f'<line x1="{sx(t):.1f}" y1="{h - bottom}" x2="{sx(t):.1f}" y2="{h - bottom + 5}" stroke="#000000"/>')
        parts.append(f'<text x="{sx(t):.1f}" y="{h - bottom + 18}" text-anchor="middle" fill="{INK}" font-size="11" {font}>{t:g}</text>')
    for t in ticks(y0, y1):
        parts.append(f'<line x1="{left - 5}" y1="{sy(t):.1f}" x2="{left}" y2="{sy(t):.1f}" stroke="#000000"/>')
        parts.append(f'<text x="{left - 8}" y="{sy(t) + 4:.1f}" text-anchor="end" fill="{INK}" font-size="11" {font}>{t:g}</text>')
    for label, s in zip(labels, scores):
        parts.append(f'<circle cx="{sx(s[0]):.1f}" cy="{sy(s[1]):.1f}" r="4" fill="#0072B2" opacity="0.9"><title>{xml_text(str(label))}</title></circle>')
    mid_y = (top + h - bottom) / 2
    parts.append(f'<text x="{(left + w - right) / 2}" y="{h - 14}" text-anchor="middle" fill="{INK}" font-size="12" {font}>PC1 ({ratios[0] * 100:.1f}% variance)</text>')
    parts.append(f'<text x="16" y="{mid_y}" text-anchor="middle" fill="{INK}" font-size="12" {font} transform="rotate(-90 16 {mid_y})">PC2 ({ratios[1] * 100:.1f}% variance)</text>')
    return (
        f'<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">\n'
        f'  <rect width="100%" height="100%" fill="#ffffff"/>\n  ' + "\n  ".join(parts) + "\n</svg>\n"
    )


def simple_bars(labels, values, title):
    w, h, pad = 640, 420, 50
    peak = max(values + [1])
    bw = (w - pad * 2) / max(len(labels), 1)
    bars = []
    for i, label in enumerate(labels):
        bh = (values[i] / peak) * (h - pad * 2)
        x = pad + i * bw + 8
        y = h - pad - bh
        bars.append(
            f'<rect x="{x:.1f}" y="{y:.1f}" width="{max(8, bw - 16):.1f}" height="{bh:.1f}" fill="#0072B2"/>'
            f'<text x="{x + (bw - 16) / 2:.1f}" y="{h - pad + 16}" text-anchor="middle" fill="#000000" font-size="10" font-family="DejaVu Sans, Arial, Helvetica, sans-serif">{xml_text(str(label))}</text>'
        )
    body = "".join(bars)
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <text x="{w / 2}" y="28" text-anchor="middle" fill="#000000" font-size="16" font-family="DejaVu Sans, Arial, Helvetica, sans-serif">{xml_text(title)}</text>
  {body}
</svg>
'''


# ---------------------------------------------------------------------------
# 步骤 5：去重 GitHub 上的生信绘图模板后纳进来的新图种。
# 每种都是 (parse → draw (matplotlib) | simple_* (SVG fallback) → emit)。
# 像素里不写产品名，仅写科学标题和坐标轴。
# ---------------------------------------------------------------------------


def parse_matrix(rows):
    """Wide matrix: rows[0] = sample headers; rows[i][0] = gene; rest = numbers."""
    if len(rows) < 2:
        return [], [], []
    header = [(cell or "").strip() for cell in rows[0]]
    col_labels = header[1:]
    row_labels = []
    values = []
    for row in rows[1:]:
        if not row or not row[0]:
            continue
        row_labels.append((row[0] or "").strip())
        values.append([finite(row[j + 1]) if j + 1 < len(row) else None for j in range(len(col_labels))])
    return row_labels, col_labels, values


def parse_groups(rows):
    """Long format (`group\\tvalue`) or wide (rows[0]=group headers, rows[i][0]=item).

    Returns a list of dicts with `name`, `values` (numeric only).
    """
    if len(rows) < 2:
        return []
    header = [(cell or "").strip().lower() for cell in rows[0]]
    if len(header) >= 2 and header[0] == "group" and header[1] == "value":
        buckets = {}
        for row in rows[1:]:
            if len(row) < 2:
                continue
            name = (row[0] or "").strip()
            v = finite(row[1])
            if v is None:
                continue
            buckets.setdefault(name, []).append(v)
        return [{"name": k, "values": v} for k, v in buckets.items()]
    # wide format
    groups = [cell.strip() for cell in rows[0][1:]]
    buckets = {g: [] for g in groups}
    for row in rows[1:]:
        if not row:
            continue
        for j, g in enumerate(groups):
            if g not in buckets:
                continue
            if j + 1 >= len(row):
                continue
            v = finite(row[j + 1])
            if v is None:
                continue
            buckets[g].append(v)
    return [{"name": g, "values": buckets[g]} for g in groups if buckets[g]]


def row_zscores(values):
    out = []
    for row in values:
        finite_ = [v for v in row if v is not None]
        if len(finite_) < 2:
            out.append([0.0 if v is None else v for v in row])
            continue
        mean = sum(finite_) / len(finite_)
        var = sum((v - mean) ** 2 for v in finite_) / max(1, len(finite_) - 1)
        sd = var ** 0.5 or 1.0
        out.append([0.0 if v is None else (v - mean) / sd for v in row])
    return out


def draw_ma_plot(genes, figure):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import numpy as np

    matplotlib.rcParams["font.family"] = "DejaVu Sans"
    matplotlib.rcParams["svg.fonttype"] = "none"
    matplotlib.rcParams["pdf.fonttype"] = 42
    padj_cut = figure["padj"]
    rows = []
    for gene in genes:
        mean = gene.get("baseMean")
        if mean is None or mean <= 0:
            continue
        if gene.get("log2FC") is None or gene.get("padj") is None:
            continue
        rows.append(
            (
                np.log2(mean),
                gene["log2FC"],
                "sig" if gene["padj"] <= padj_cut else "ns",
            )
        )
    fig, ax = plt.subplots(figsize=(WIDTH_IN, HEIGHT_IN), dpi=DPI)
    fig.patch.set_facecolor("white")
    ax.set_facecolor("white")
    if rows:
        xs, ys, cls = zip(*rows)
        ns_mask = [c == "ns" for c in cls]
        sig_m = [gene["log2FC"] >= 0 for gene in genes if gene.get("baseMean") and gene["baseMean"] > 0 and gene.get("log2FC") is not None and gene.get("padj") is not None]
        ax.scatter([xs[i] for i, m in enumerate(ns_mask) if m], [ys[i] for i, m in enumerate(ns_mask) if m], s=9, c=NS, alpha=0.35, lw=0, zorder=2)
        ax.scatter([xs[i] for i, m in enumerate(ns_mask) if not m and ys[i] >= 0], [ys[i] for i, m in enumerate(ns_mask) if not m and ys[i] >= 0], s=18, c=UP, alpha=0.9, lw=0, zorder=3)
        ax.scatter([xs[i] for i, m in enumerate(ns_mask) if not m and ys[i] < 0], [ys[i] for i, m in enumerate(ns_mask) if not m and ys[i] < 0], s=18, c=DOWN, alpha=0.9, lw=0, zorder=3)
        x_min = min(min(xs), 0) * 1.05
        x_max = max(xs) * 1.05
    else:
        x_min, x_max = 0, 1
    ax.set_xlim(x_min, x_max)
    y_abs = max([abs(y) for _, y, _ in rows] + [figure["absLog2Fc"]]) * 1.2
    ax.set_ylim(-y_abs, y_abs)
    ax.axhline(0, color=GRID, ls=(0, (6, 4)), lw=0.9, zorder=1)
    ax.set_xlabel("log2 mean expression", fontsize=12, color=INK)
    ax.set_ylabel("log2 fold change", fontsize=12, color=INK)
    ax.set_title(figure["title"], fontsize=14, color=INK, pad=10)
    ax.tick_params(labelsize=10, colors=INK)
    for spine in ax.spines.values():
        spine.set_color(INK)
    fig.subplots_adjust(left=0.14, right=0.96, bottom=0.12, top=0.88)
    return fig


def draw_heatmap(matrix, figure):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import numpy as np

    matplotlib.rcParams["font.family"] = "DejaVu Sans"
    matplotlib.rcParams["svg.fonttype"] = "none"
    row_labels, col_labels, values = matrix
    if not row_labels:
        return None
    z = row_zscores(values)
    arr = np.array([[min(2.5, max(-2.5, v if v is not None else 0.0)) for v in row] for row in z])
    cmap = plt.get_cmap("RdBu_r").with_extremes(bad="#dddddd")
    fig_w = max(WIDTH_IN, 0.4 * len(col_labels))
    fig_h = max(HEIGHT_IN, 0.32 * len(row_labels))
    fig, ax = plt.subplots(figsize=(fig_w, fig_h), dpi=DPI)
    fig.patch.set_facecolor("white")
    ax.set_facecolor("white")
    im = ax.imshow(arr, aspect="auto", cmap=cmap, vmin=-2.5, vmax=2.5, interpolation="nearest")
    ax.set_xticks(range(len(col_labels)))
    ax.set_xticklabels(col_labels, rotation=50, ha="right", fontsize=8, color=INK)
    ax.set_yticks(range(len(row_labels)))
    ax.set_yticklabels(row_labels, fontsize=8, color=INK)
    ax.set_title(figure["title"], fontsize=13, color=INK, pad=8)
    for spine in ax.spines.values():
        spine.set_color(INK)
    fig.colorbar(im, ax=ax, shrink=0.6, label="z-score")
    fig.subplots_adjust(left=0.32, right=0.96, top=0.92, bottom=0.22)
    return fig


def draw_groups(kind, groups, figure):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import numpy as np

    matplotlib.rcParams["font.family"] = "DejaVu Sans"
    matplotlib.rcParams["svg.fonttype"] = "none"
    matplotlib.rcParams["pdf.fonttype"] = 42
    if not groups:
        return None
    names = [g["name"] for g in groups]
    samples = [g["values"] for g in groups]
    fig, ax = plt.subplots(figsize=(WIDTH_IN, HEIGHT_IN), dpi=DPI)
    fig.patch.set_facecolor("white")
    ax.set_facecolor("white")
    if kind == "box":
        bp = ax.boxplot(samples, patch_artist=True, labels=names, widths=0.6)
        for patch in bp["boxes"]:
            patch.set_facecolor("#0072B2")
            patch.set_alpha(0.7)
    elif kind == "violin":
        parts = ax.violinplot(samples, positions=range(1, len(samples) + 1), widths=0.7, showmeans=False, showmedians=True)
        for body in parts["bodies"]:
            body.set_facecolor("#56B4E9")
            body.set_alpha(0.6)
            body.set_edgecolor(INK)
        ax.set_xticks(range(1, len(names) + 1))
        ax.set_xticklabels(names)
    ax.set_ylabel("value", fontsize=12, color=INK)
    ax.set_title(figure["title"], fontsize=14, color=INK, pad=10)
    ax.tick_params(labelsize=10, colors=INK)
    for spine in ax.spines.values():
        spine.set_color(INK)
    fig.subplots_adjust(left=0.14, right=0.96, bottom=0.16, top=0.88)
    return fig


# ---------- pure-Python SVG fallbacks (no matplotlib needed) ----------

def simple_ma_plot(rows, pad=50, w=640, h=420, title="MA plot"):
    finite_ = [(r[0], r[1]) for r in rows if r[0] is not None and r[1] is not None]
    if not finite_:
        return simple_bars([], [0], title)
    maxY = max([abs(r[1]) for r in finite_] + [1]) * 1.05
    minX = min(min(r[0] for r in finite_), 0)
    maxX = max(r[0] for r in finite_) * 1.05 or 1
    sx = lambda x: pad + ((x - minX) / (maxX - minX or 1)) * (w - pad * 2)
    sy = lambda y: h / 2 - (y / maxY) * ((h - pad * 2) / 2)
    dots = "".join(
        f'<circle cx="{sx(r[0]):.1f}" cy="{sy(r[1]):.1f}" r="2.2" fill="{NS}"/>'
        for r in finite_
    )
    axes = (
        f'<line x1="{pad}" y1="{h - pad}" x2="{w - pad}" y2="{h - pad}" stroke="#000000" stroke-width="1.5"/>'
        f'<line x1="{pad}" y1="{pad}" x2="{pad}" y2="{h - pad}" stroke="#000000" stroke-width="1.5"/>'
        f'<line x1="{pad}" y1="{h / 2:.1f}" x2="{w - pad}" y2="{h / 2:.1f}" stroke="#000000" stroke-dasharray="3,3"/>'
        f'<text x="{w / 2}" y="{h - 14}" text-anchor="middle" fill="#000000" font-size="12" font-family="DejaVu Sans, Arial, Helvetica, sans-serif">log2 mean expression</text>'
        f'<text x="16" y="{h / 2}" text-anchor="middle" fill="#000000" font-size="12" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" transform="rotate(-90 16 {h / 2})">log2 fold change</text>'
    )
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <text x="{w / 2}" y="28" text-anchor="middle" fill="#000000" font-size="16" font-family="DejaVu Sans, Arial, Helvetica, sans-serif">{xml_text(title)}</text>
  {axes}{dots}
</svg>
'''


def simple_heatmap(row_labels, col_labels, z, title="Heatmap", pad=110, top=48):
    if not row_labels:
        return simple_bars([], [0], title)
    cw = min(22, max(8, (640 - pad - 20) / max(1, len(col_labels))))
    rh = min(14, max(6, (420 - top - 36) / max(1, len(row_labels))))
    width = pad + len(col_labels) * cw + 20
    height = top + len(row_labels) * rh + 36
    cells = "".join(
        f'<rect x="{(pad + j * cw):.1f}" y="{(top + i * rh):.1f}" width="{cw - 1:.2f}" height="{rh - 1:.2f}" fill="{heat_color(v)}"/>'
        for i, row in enumerate(z)
        for j, v in enumerate(row)
    )
    rl = "".join(
        f'<text x="{pad - 4}" y="{top + i * rh + rh * 0.8:.1f}" text-anchor="end" fill="#000000" font-size="8" font-family="DejaVu Sans, Arial, Helvetica, sans-serif">{xml_text(label[:14])}</text>'
        for i, label in enumerate(row_labels)
    )
    cl_y = top + len(row_labels) * rh + 12
    cl = "".join(
        f'<text x="{pad + j * cw + 2:.1f}" y="{cl_y:.1f}" fill="#000000" font-size="8" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" transform="rotate(50 {pad + j * cw + 2:.1f} {cl_y:.1f})">{xml_text(label[:10])}</text>'
        for j, label in enumerate(col_labels)
    )
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{width:.0f}" height="{height + 40:.0f}" viewBox="0 0 {width:.0f} {height + 40:.0f}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <text x="{width / 2:.0f}" y="26" text-anchor="middle" fill="#000000" font-size="15" font-family="DejaVu Sans, Arial, Helvetica, sans-serif">{xml_text(title)}</text>
  {cells}{rl}{cl}
</svg>
'''


def heat_color(v):
    v = max(-2.5, min(2.5, v))
    if v >= 0:
        r, g, b = 220, max(80, 220 - int(v * 80)), max(80, 220 - int(v * 80))
    else:
        r, g, b = min(255, 220 + int(-v * 50)), min(255, 220 + int(-v * 50)), 230
    return f"rgb({r},{g},{b})"


def simple_groups(kind, groups, title="Box plot", pad=56, w=640, h=420):
    all_vals = [v for g in groups for v in g["values"]]
    if not all_vals:
        return simple_bars([], [0], title)
    min_v = min(all_vals)
    max_v = max(all_vals)
    rng = max_v - min_v or 1
    sy = lambda v: h - pad - ((v - min_v) / rng) * (h - pad * 2)
    bw = (w - pad * 2) / max(len(groups), 1)

    def box_marks(values, i):
        if not values:
            return ""
        sorted_ = sorted(values)
        n = len(sorted_)
        q = lambda p: sorted_[min(n - 1, max(0, int(p * (n - 1))))]
        cx = pad + i * bw + bw / 2
        y1, y2, y3 = sy(q(0.25)), sy(q(0.75)), sy(q(0.5))
        return (
            f'<line x1="{cx:.1f}" y1="{sy(min(values)):.1f}" x2="{cx:.1f}" y2="{sy(max(values)):.1f}" stroke="#000000"/>'
            f'<rect x="{(cx - 16):.1f}" y="{min(y1, y2):.1f}" width="32" height="{max(2, abs(y2 - y1)):.1f}" fill="#0072B2" opacity="0.8"/>'
            f'<line x1="{(cx - 16):.1f}" y1="{y3:.1f}" x2="{(cx + 16):.1f}" y2="{y3:.1f}" stroke="#ffffff" stroke-width="2"/>'
        )

    def violin_path(values, i):
        if len(values) < 2:
            cy = sy(values[0] if values else min_v)
            return f'<rect x="{pad - bw / 4:.1f}" y="{(cy - 6):.1f}" width="{bw / 2:.1f}" height="12" fill="#56B4E9" opacity="0.7"/>'
        sorted_ = sorted(values)
        step = rng / 48 or 1
        right, left = [], []
        for k in range(0, 49):
            v = min_v + k * step
            idx = min(n := len(sorted_) - 1, max(0, int((v - min_v) / rng * n)))
            lo, hi = idx, idx
            while lo > 0 and sorted_[lo] > v:
                lo -= 1
            while hi < n - 1 and sorted_[hi] < v:
                hi += 1
            half = (max(hi - lo, 1) / max(1, n - 1)) * bw / 2
            cx = pad + i * bw + bw / 2
            right.append(f"{(cx + half):.1f},{sy(v):.1f}")
            left.insert(0, f"{(cx - half):.1f},{sy(v):.1f}")
        return f'<path d="M {" L ".join(right)} L {" L ".join(left)} Z" fill="#56B4E9" fill-opacity="0.55" stroke="#0072B2"/>'

    marks = "".join(
        (violin_path(g["values"], i) if kind == "violin" else box_marks(g["values"], i))
        + f'<text x="{pad + i * bw + bw / 2:.1f}" y="{h - pad + 16}" text-anchor="middle" fill="#000000" font-size="11" font-family="DejaVu Sans, Arial, Helvetica, sans-serif">{xml_text(g["name"])}</text>'
        for i, g in enumerate(groups)
    )
    axes = (
        f'<line x1="{pad}" y1="{h - pad}" x2="{w - pad}" y2="{h - pad}" stroke="#000000" stroke-width="1.5"/>'
        f'<line x1="{pad}" y1="{pad}" x2="{pad}" y2="{h - pad}" stroke="#000000" stroke-width="1.5"/>'
        f'<text x="16" y="{h / 2}" text-anchor="middle" fill="#000000" font-size="12" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" transform="rotate(-90 16 {h / 2})">value</text>'
    )
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <text x="{w / 2}" y="28" text-anchor="middle" fill="#000000" font-size="16" font-family="DejaVu Sans, Arial, Helvetica, sans-serif">{xml_text(title)}</text>
  {axes}{marks}
</svg>
'''


# ---------- emitters ----------

def emit_ma_plot(path, rows, figure):
    genes, _ = parse_volcano(rows)
    if not genes:
        print("table has no numeric rows for MA plot")
        return
    if not figure["inputName"] and path is not None:
        figure = {**figure, "inputName": path.name}
    source = figure["inputName"] or (path.name if path else "")
    title = figure["title"] or "MA plot"
    prepared = []
    for gene in genes:
        mean = gene.get("baseMean")
        if mean is None or mean <= 0:
            continue
        if gene.get("log2FC") is None or gene.get("padj") is None:
            continue
        prepared.append((math.log2(mean), gene["log2FC"]))
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    png_path = FIG_DIR / "ma_plot.png"
    svg_path = FIG_DIR / "ma_plot.svg"
    pdf_path = FIG_DIR / "ma_plot.pdf"
    try:
        fig = draw_ma_plot(genes, figure)
        fig.savefig(png_path, dpi=DPI, facecolor="white")
        fig.savefig(svg_path, facecolor="white")
        fig.savefig(pdf_path, facecolor="white")
        import matplotlib.pyplot as plt
        plt.close(fig)
    except Exception as exc:  # noqa: BLE001 - matplotlib may be missing
        print(f"matplotlib MA plot failed ({exc}); using SVG fallback")
        svg_path.write_text(simple_ma_plot(prepared, title=title), encoding="utf-8", newline="\n")
        write_outputs([(png_path, b""), (pdf_path, b"")])
    table_lines = ["gene\tbaseMean\tlog2FC\tpadj"] + [
        "\t".join(
            [
                g["gene"],
                g["symbol"],
                format_num(g["baseMean"]),
                format_num(g["log2FC"]),
                format_num(g["padj"]),
            ]
        )
        for g in genes
        if g.get("baseMean") is not None and g["baseMean"] > 0
    ]
    summary_lines = [
        ("n_genes", len(genes)),
        ("n_plotted", len(prepared)),
        ("padj_cutoff", figure["padj"]),
        ("kind", "ma_plot"),
        ("input", source),
        ("width_in", WIDTH_IN),
        ("height_in", HEIGHT_IN),
        ("dpi", DPI),
    ]
    files = [
        (FIG_DIR / "FIGURE_INDEX.md", figure_index_ma(source)),
        (RESULT_DIR / "result.tsv", "\n".join(table_lines) + "\n"),
        (RESULT_DIR / "summary.tsv", "metric\tvalue\n" + "\n".join(f"{k}\t{v}" for k, v in summary_lines) + "\n"),
    ]
    for name in ("ma_plot.svg",):
        files.append((OUT_DIR / name, (FIG_DIR / name).read_text(encoding="utf-8")))
    if (ROOT / "out").is_dir() or OUT_DIR.name == "out":
        write_outputs(files)
    else:
        write_outputs(files)
    print(f"wrote ma_plot from {source} rows={len(prepared)}")


def figure_index_ma(source):
    return (
        "# 图表索引\n\n"
        "- `ma_plot.svg` — MA plot (log2 mean expression vs log2 fold change)\n"
        "- `ma_plot.png` — PNG 备份, 300 dpi\n"
        "- `ma_plot.pdf` — 矢量备份\n\n"
        f"结果表是 `results/result.tsv`, 输入是 `{source or 'table'}`.\n"
    )


def emit_heatmap(path, rows, figure):
    matrix = parse_matrix(rows)
    if not matrix[0]:
        print("heatmap 输入缺少数值行")
        return
    if not figure["inputName"] and path is not None:
        figure = {**figure, "inputName": path.name}
    source = figure["inputName"] or (path.name if path else "")
    title = figure["title"] or "Heatmap"
    row_labels, col_labels, values = matrix
    z = row_zscores(values)
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    png_path = FIG_DIR / "heatmap.png"
    svg_path = FIG_DIR / "heatmap.svg"
    pdf_path = FIG_DIR / "heatmap.pdf"
    try:
        fig = draw_heatmap(matrix, figure)
        fig.savefig(png_path, dpi=DPI, facecolor="white")
        fig.savefig(svg_path, facecolor="white")
        fig.savefig(pdf_path, facecolor="white")
        import matplotlib.pyplot as plt
        plt.close(fig)
    except Exception as exc:  # noqa: BLE001
        print(f"matplotlib heatmap failed ({exc}); using SVG fallback")
        svg_path.write_text(simple_heatmap(row_labels, col_labels, z, title=title), encoding="utf-8", newline="\n")
        write_outputs([(png_path, b""), (pdf_path, b"")])
    table_lines = ["row\t" + "\t".join(col_labels)] + [
        "\t".join([label] + [format_num(v) for v in row])
        for label, row in zip(row_labels, values)
    ]
    summary_lines = [
        ("n_rows", len(row_labels)),
        ("n_samples", len(col_labels)),
        ("kind", "heatmap"),
        ("input", source),
        ("width_in", WIDTH_IN),
        ("height_in", HEIGHT_IN),
        ("dpi", DPI),
    ]
    files = [
        (FIG_DIR / "FIGURE_INDEX.md", figure_index_heatmap(len(row_labels), len(col_labels), source)),
        (RESULT_DIR / "result.tsv", "\n".join(table_lines) + "\n"),
        (RESULT_DIR / "summary.tsv", "metric\tvalue\n" + "\n".join(f"{k}\t{v}" for k, v in summary_lines) + "\n"),
    ]
    files.append((OUT_DIR / "heatmap.svg", (FIG_DIR / "heatmap.svg").read_text(encoding="utf-8")))
    write_outputs(files)
    print(f"wrote heatmap from {source} rows={len(row_labels)} cols={len(col_labels)}")


def figure_index_heatmap(n_rows, n_cols, source):
    return (
        "# 图表索引\n\n"
        f"- `heatmap.svg` — Heatmap ({n_rows} 行 × {n_cols} 列, 行 z-score)\n"
        "- `heatmap.png` — PNG 备份, 300 dpi\n\n"
        f"结果表是 `results/result.tsv`, 输入是 `{source or 'table'}`.\n"
    )


def emit_groups_plot(kind, path, rows, figure):
    groups = parse_groups(rows)
    if not groups:
        print(f"{kind} 输入没有数值")
        return
    if not figure["inputName"] and path is not None:
        figure = {**figure, "inputName": path.name}
    source = figure["inputName"] or (path.name if path else "")
    title = figure["title"] or (DEFAULT_TITLES.get(kind, kind))
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    png_path = FIG_DIR / f"{kind}.png"
    svg_path = FIG_DIR / f"{kind}.svg"
    pdf_path = FIG_DIR / f"{kind}.pdf"
    try:
        fig = draw_groups(kind, groups, figure)
        fig.savefig(png_path, dpi=DPI, facecolor="white")
        fig.savefig(svg_path, facecolor="white")
        fig.savefig(pdf_path, facecolor="white")
        import matplotlib.pyplot as plt
        plt.close(fig)
    except Exception as exc:  # noqa: BLE001
        print(f"matplotlib {kind} failed ({exc}); using SVG fallback")
        svg_path.write_text(simple_groups(kind, groups, title=title), encoding="utf-8", newline="\n")
        write_outputs([(png_path, b""), (pdf_path, b"")])
    total = sum(len(g["values"]) for g in groups)
    table_lines = ["group\tvalue"] + [f'{g["name"]}\t{v}' for g in groups for v in g["values"]]
    summary_lines = [
        ("n_groups", len(groups)),
        ("n_values", total),
        ("kind", kind),
        ("input", source),
        ("width_in", WIDTH_IN),
        ("height_in", HEIGHT_IN),
        ("dpi", DPI),
    ]
    files = [
        (FIG_DIR / "FIGURE_INDEX.md", f"# 图表索引\n\n- `{kind}.svg` — {('Box plot' if kind == 'box' else 'Violin plot')} per group\n- `{kind}.png` — PNG 备份, 300 dpi\n\n结果表是 `results/result.tsv`, 输入是 `{source or 'table'}`.\n"),
        (RESULT_DIR / "result.tsv", "\n".join(table_lines) + "\n"),
        (RESULT_DIR / "summary.tsv", "metric\tvalue\n" + "\n".join(f"{k}\t{v}" for k, v in summary_lines) + "\n"),
    ]
    files.append((OUT_DIR / f"{kind}.svg", (FIG_DIR / f"{kind}.svg").read_text(encoding="utf-8")))
    write_outputs(files)
    print(f"wrote {kind} from {source} groups={len(groups)} values={total}")


def parse_cli(argv):
    found = {}
    i = 1
    while i < len(argv):
        key = argv[i]
        if key in {"-h", "--help"}:
            print("usage: plot_figures.py [--input TSV] [--out DIR] [--kind " + "|".join(PLOT_KIND_WHITELIST) + "] [--padj 0.05] [--abs-log2fc 1] [--top-n 10] [--title TEXT] [--input-name NAME]")
            raise SystemExit(0)
        if i + 1 >= len(argv):
            break
        found[key] = argv[i + 1]
        i += 2
    return found


def apply_cli(figure, args):
    if "--kind" in args and args["--kind"] in PLOT_KIND_WHITELIST:
        figure["kind"] = args["--kind"]
    if "--padj" in args:
        figure["padj"] = float(args["--padj"])
    if "--abs-log2fc" in args:
        figure["absLog2Fc"] = float(args["--abs-log2fc"])
    if "--top-n" in args:
        figure["topN"] = int(float(args["--top-n"]))
    if args.get("--title"):
        figure["title"] = args["--title"]
    if "--input-name" in args:
        figure["inputName"] = args["--input-name"]
    return figure


def use_out(path):
    global OUT_DIR, FIG_DIR, RESULT_DIR
    OUT_DIR = Path(path)
    FIG_DIR = OUT_DIR / "figures"
    RESULT_DIR = OUT_DIR / "results"


def main():
    # 步骤 4：写出图、每基因结果表和图表索引。
    args = parse_cli(sys.argv)
    if "--out" in args:
        use_out(args["--out"])
    figure = apply_cli(load_figure(), args)

    def load_rows():
        if "--input" in args:
            return Path(args["--input"]), read_tsv(Path(args["--input"]))
        path, rows = next(iter_tables(), (None, None))
        return path, rows

    kind = figure["kind"]
    if kind == "bar":
        path, rows = load_rows()
        if not rows:
            print("no table; figures unchanged")
            return
        labels = [row[0] for row in rows[1:]]
        values = [abs(finite(row[1]) or 0) if len(row) > 1 else 0 for row in rows[1:]]
        emit_columns("bar", labels, values, figure["inputName"] or (path.name if path else ""))
        return
    if kind == "pca":
        path, rows = load_rows()
        if not rows:
            print("no table; figures unchanged")
            return
        labels = rows[0][1:]
        matrix = []
        for j in range(len(labels)):
            matrix.append([math.log2((finite(row[j + 1]) or 0.0) + 1.0) for row in rows[1:] if len(row) > j + 1])
        if len(labels) < 3 or not matrix or len(matrix[0]) < 2:
            raise SystemExit("PCA 需要至少 3 个样本和 2 个基因。")
        emit_columns("pca", labels, matrix, figure["inputName"] or (path.name if path else ""))
        return
    if kind == "ma_plot":
        path, rows = load_rows()
        if not rows:
            print("no DE table; figures unchanged")
            return
        emit_ma_plot(path, rows, figure)
        return
    if kind == "heatmap":
        path, rows = load_rows()
        if not rows:
            print("no matrix; figures unchanged")
            return
        emit_heatmap(path, rows, figure)
        return
    if kind in ("box", "violin"):
        path, rows = load_rows()
        if not rows:
            print(f"no table; {kind} unchanged")
            return
        emit_groups_plot(kind, path, rows, figure)
        return
    if "--input" in args:
        path = Path(args["--input"])
        rows = read_tsv(path)
    else:
        path, rows = find_volcano_table()
    if not rows:
        print("no differential table; figures unchanged")
        return
    emit_volcano(path, rows, figure)


if __name__ == "__main__":
    main()
