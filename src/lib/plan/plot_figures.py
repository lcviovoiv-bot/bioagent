#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 作图脚本。从差异表重画火山图、柱状图或样本均值图。
# 图里只写科学标题和坐标轴，不写产品名称。图注写在《使用说明.md》。
# 复现命令：python3 code/plot_figures.py

import json
import math
import re
import struct
import zlib
from pathlib import Path

# 步骤 1：定位输入表和输出目录。
# 作业目录同时有 in/ 与 out/；解压后的交付包里 code/ 与 figures/、results/ 同级。
CODE_DIR = Path(__file__).resolve().parent
ROOT = CODE_DIR.parent
if (ROOT / "out").is_dir():
    IN_DIR = ROOT / "in"
    OUT_DIR = ROOT / "out"
else:
    IN_DIR = ROOT / "processed_data"
    OUT_DIR = ROOT
FIG_DIR = OUT_DIR / "figures" if (ROOT / "out").is_dir() else ROOT / "figures"
RESULT_DIR = OUT_DIR / "results" if (ROOT / "out").is_dir() else ROOT / "results"

WIDTH, HEIGHT = 1200, 900
PNG_SCALE = 2
PAD_L, PAD_R, PAD_T, PAD_B = 96, 214, 64, 84
PADJ_FLOOR = 1e-300
UP = (192, 57, 43)
DOWN = (36, 113, 163)
NS = (148, 163, 184)
INK = (15, 23, 42)
AXIS = (51, 65, 85)
GRID = (100, 116, 139)
SKIP_TABLES = {"result.tsv", "summary.tsv", "analysis_steps.tsv"}
SYMBOL_HEADERS = ("symbol", "gene_symbol", "genesymbol", "gene_name", "genename", "external_gene_name")

# 5x7 glyphs, row-major, bit 4 = left pixel. Lowercase is drawn as uppercase.
FONT = {
    " ": (0, 0, 0, 0, 0, 0, 0),
    "0": (14, 17, 19, 21, 25, 17, 14),
    "1": (4, 12, 4, 4, 4, 4, 14),
    "2": (14, 17, 1, 2, 4, 8, 31),
    "3": (14, 17, 1, 6, 1, 17, 14),
    "4": (2, 6, 10, 18, 31, 2, 2),
    "5": (31, 16, 30, 1, 1, 17, 14),
    "6": (14, 16, 16, 30, 17, 17, 14),
    "7": (31, 1, 2, 4, 8, 8, 8),
    "8": (14, 17, 17, 14, 17, 17, 14),
    "9": (14, 17, 17, 15, 1, 1, 14),
    "A": (14, 17, 17, 31, 17, 17, 17),
    "B": (30, 17, 17, 30, 17, 17, 30),
    "C": (15, 16, 16, 16, 16, 16, 15),
    "D": (30, 17, 17, 17, 17, 17, 30),
    "E": (31, 16, 16, 30, 16, 16, 31),
    "F": (31, 16, 16, 30, 16, 16, 16),
    "G": (14, 16, 16, 23, 17, 17, 14),
    "H": (17, 17, 17, 31, 17, 17, 17),
    "I": (14, 4, 4, 4, 4, 4, 14),
    "J": (7, 2, 2, 2, 18, 18, 12),
    "K": (17, 18, 20, 24, 20, 18, 17),
    "L": (16, 16, 16, 16, 16, 16, 31),
    "M": (17, 27, 21, 17, 17, 17, 17),
    "N": (17, 25, 21, 19, 17, 17, 17),
    "O": (14, 17, 17, 17, 17, 17, 14),
    "P": (30, 17, 17, 30, 16, 16, 16),
    "Q": (14, 17, 17, 17, 21, 18, 13),
    "R": (30, 17, 17, 30, 20, 18, 17),
    "S": (15, 16, 16, 14, 1, 1, 30),
    "T": (31, 4, 4, 4, 4, 4, 4),
    "U": (17, 17, 17, 17, 17, 17, 14),
    "V": (17, 17, 17, 17, 17, 10, 4),
    "W": (17, 17, 17, 17, 21, 27, 17),
    "X": (17, 17, 10, 4, 10, 17, 17),
    "Y": (17, 17, 10, 4, 4, 4, 4),
    "Z": (31, 1, 2, 4, 8, 16, 31),
    ".": (0, 0, 0, 0, 0, 4, 4),
    ",": (0, 0, 0, 0, 4, 4, 8),
    "-": (0, 0, 0, 31, 0, 0, 0),
    "+": (0, 4, 4, 31, 4, 4, 0),
    "(": (4, 8, 16, 16, 16, 8, 4),
    ")": (4, 2, 1, 1, 1, 2, 4),
    "/": (1, 1, 2, 4, 8, 16, 16),
    "|": (4, 4, 4, 4, 4, 4, 4),
    "_": (0, 0, 0, 0, 0, 0, 31),
    ":": (0, 4, 4, 0, 4, 4, 0),
}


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
            figure = json.loads(path.read_text(encoding="utf-8")).get("figure") or {}
        except (OSError, json.JSONDecodeError):
            figure = {}
    kind = str(figure.get("kind") or "volcano")
    if kind not in ("volcano", "bar", "pca"):
        kind = "volcano"
    return {
        "kind": kind,
        "padj": float(figure.get("padj") or 0.05),
        "absLog2Fc": float(figure.get("absLog2Fc") or 1),
        "topN": int(figure.get("topN") or 10),
        "title": str(figure.get("title") or "Volcano plot"),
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


def nice_step(span, count):
    raw = max(span, 1e-9) / max(1, count)
    mag = 10 ** math.floor(math.log10(raw))
    err = raw / mag
    nice = 10 if err >= 7.5 else 5 if err >= 3.5 else 2 if err >= 1.5 else 1
    return nice * mag


def ticks_between(low, high, step):
    ticks = []
    value = math.ceil((low - step * 1e-9) / step) * step
    while value <= high + step * 1e-6:
        ticks.append(0 if abs(value) < step * 1e-6 else float(f"{value:.12g}"))
        value += step
    return ticks


def format_tick(value):
    if abs(value) < 1e-9:
        return "0"
    if abs(value) >= 1000 or (0 < abs(value) < 0.01):
        return f"{value:.0e}"
    rounded = round(value * 1000) / 1000
    return str(int(rounded) if rounded == int(rounded) else rounded)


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


def parse_volcano(rows):
    header = [cell.strip().lower() for cell in rows[0]]
    gene_i = next(i for i, cell in enumerate(header) if cell in {"gene", "gene_id", "geneid", "id"})
    fc_i = next(i for i, cell in enumerate(header) if "log2" in cell)
    padj_i = next((i for i, cell in enumerate(header) if cell in {"padj", "fdr", "qvalue", "q_value", "adj.p.val", "padjust"}), None)
    p_i = next((i for i, cell in enumerate(header) if cell in {"pvalue", "p_value", "p.value", "pval", "p"}), None)
    mean_i = next((i for i, cell in enumerate(header) if "mean" in cell), None)
    symbol_i = next((i for i, cell in enumerate(header) if cell in SYMBOL_HEADERS), None)
    y_axis = "padj" if padj_i is not None else "pvalue"
    score_i = padj_i if padj_i is not None else p_i
    genes = []
    for row in rows[1:]:
        if fc_i >= len(row) or gene_i >= len(row):
            continue
        log2fc = finite(row[fc_i])
        if log2fc is None:
            continue
        genes.append(
            {
                "gene": (row[gene_i] or "").strip() or f"row{len(genes) + 1}",
                "symbol": (row[symbol_i] or "").strip() if symbol_i is not None and symbol_i < len(row) else "",
                "baseMean": finite(row[mean_i]) if mean_i is not None and mean_i < len(row) else None,
                "log2FC": log2fc,
                "pvalue": finite(row[p_i]) if p_i is not None and p_i < len(row) else None,
                "padj": finite(row[score_i]) if score_i is not None and score_i < len(row) else None,
            }
        )
    return genes, y_axis


def build_scene(genes, y_axis, figure):
    # 步骤 3：全部基因上色。padj=0 / 过小值封顶，避免 -log10 变成 inf 把坐标轴撑坏。
    padj_cut = figure["padj"]
    lfc_cut = figure["absLog2Fc"]
    top_n = max(0, figure["topN"])
    smallest = None
    for gene in genes:
        value = gene["padj"]
        if value is not None and value > 0 and (smallest is None or value < smallest):
            smallest = value
    padj_cap = max(min(smallest if smallest is not None else PADJ_FLOOR, 1.0), PADJ_FLOOR)
    y_cap = -math.log10(padj_cap)
    plotted = []
    n_capped = 0
    n_missing = 0
    for gene in genes:
        padj = gene["padj"]
        capped = False
        if padj is None:
            n_missing += 1
            y_value = 0.0
        elif padj <= 0 or padj < PADJ_FLOOR:
            n_capped += 1
            capped = True
            y_value = y_cap
        else:
            y_value = -math.log10(padj)
        significant = padj is not None and padj < padj_cut and abs(gene["log2FC"]) >= lfc_cut
        if not significant:
            category = "ns"
        elif gene["log2FC"] > 0:
            category = "up"
        else:
            category = "down"
        plotted.append({**gene, "y": y_value, "capped": capped, "category": category, "label": (gene["symbol"] or gene["gene"])[:24]})
    data_abs = max([lfc_cut, 1.0] + [abs(gene["log2FC"]) for gene in plotted])
    x_step = nice_step(data_abs * 2.16, 6)
    x_max = max(x_step, math.ceil((data_abs * 1.08) / x_step) * x_step)
    x_min = -x_max
    y_data = max([1.0, -math.log10(padj_cut)] + [gene["y"] for gene in plotted])
    y_step = nice_step(y_data * 1.08, 6)
    y_max = max(y_step, math.ceil((y_data * 1.08) / y_step) * y_step)
    plot_w = WIDTH - PAD_L - PAD_R
    plot_h = HEIGHT - PAD_T - PAD_B

    def sx(value):
        return PAD_L + ((value - x_min) / (x_max - x_min)) * plot_w

    def sy(value):
        return HEIGHT - PAD_B - (value / y_max) * plot_h

    ranked = sorted(plotted, key=lambda gene: (gene["padj"] is None, gene["padj"] if gene["padj"] is not None else 1, -abs(gene["log2FC"])))
    significant = [gene for gene in ranked if gene["category"] != "ns"]
    chosen = (significant if len(significant) >= top_n else ranked)[:top_n]
    labels = []
    for gene in chosen:
        anchor_x, anchor_y = sx(gene["log2FC"]), sy(gene["y"])
        w, h = max(18, len(gene["label"]) * 13 * 0.58), 15
        candidates = [
            (anchor_x + 7, anchor_y - h),
            (anchor_x - w - 7, anchor_y - h),
            (anchor_x - w / 2, anchor_y - h - 8),
            (anchor_x - w / 2, anchor_y + 6),
            (anchor_x + 8, anchor_y - h - 12),
            (anchor_x - w - 8, anchor_y - h - 12),
            (anchor_x + 8, anchor_y + 6),
            (anchor_x - w - 8, anchor_y + 6),
        ]
        for x, y in candidates:
            box = (x, y, w, h)
            if x < PAD_L + 2 or y < PAD_T + 2 or x + w > PAD_L + plot_w - 2 or y + h > PAD_T + plot_h - 2:
                continue
            if any(not (x + w <= ox or ox + ow <= x or y + h <= oy or oy + oh <= y) for ox, oy, ow, oh, *_rest in labels):
                continue
            labels.append((x, y, w, h, gene["label"], anchor_x, anchor_y))
            break
    counts = {name: sum(1 for gene in plotted if gene["category"] == name) for name in ("up", "down", "ns")}
    return {
        "plotted": plotted,
        "sx": sx,
        "sy": sy,
        "x_ticks": ticks_between(x_min, x_max, x_step),
        "y_ticks": ticks_between(0, y_max, y_step),
        "y_max": y_max,
        "labels": labels,
        "counts": counts,
        "n_capped": n_capped,
        "n_missing": n_missing,
        "y_cap": y_cap,
        "padj_cap": padj_cap,
        "y_axis": y_axis,
        "figure": figure,
    }


def cap_note(scene):
    axis = scene["y_axis"]
    parts = [
        f"{len(scene['plotted'])} genes plotted",
        f"{scene['n_capped']} {axis}<=0 or <{PADJ_FLOOR:.0e} capped at {format_num(scene['padj_cap'])} (-log10={format_num(scene['y_cap'])})",
    ]
    if scene["n_missing"]:
        parts.append(f"{scene['n_missing']} missing {axis} drawn as not significant at y=0")
    return "; ".join(parts)


def encode_png(width, height, rgb):
    stride = width * 3
    raw = bytearray(height * (stride + 1))
    for y in range(height):
        raw[y * (stride + 1)] = 0
        start = y * stride
        dest = y * (stride + 1) + 1
        raw[dest : dest + stride] = rgb[start : start + stride]

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 6)) + chunk(b"IEND", b"")


def blot(rgb, width, height, x, y, color, radius):
    xi, yi = int(x), int(y)
    if radius <= 1.2:
        for dy in (0, 1):
            yy = yi + dy
            if yy < 0 or yy >= height:
                continue
            row = yy * width
            for dx in (0, 1):
                xx = xi + dx
                if 0 <= xx < width:
                    i = (row + xx) * 3
                    rgb[i : i + 3] = color
        return
    r2 = radius * radius
    x0, x1 = max(0, int(x - radius)), min(width - 1, int(x + radius))
    y0, y1 = max(0, int(y - radius)), min(height - 1, int(y + radius))
    for py in range(y0, y1 + 1):
        dy = py + 0.5 - y
        row = py * width
        for px in range(x0, x1 + 1):
            dx = px + 0.5 - x
            if dx * dx + dy * dy <= r2:
                i = (row + px) * 3
                rgb[i : i + 3] = color


def draw_text(rgb, width, height, text, x, y, color, scale=2):
    cursor = x
    for ch in text:
        rows = FONT.get(ch.upper(), FONT[" "])
        for row, bits in enumerate(rows):
            for col in range(5):
                if (bits >> (4 - col)) & 1:
                    x0 = int(cursor + col * scale)
                    y0 = int(y + row * scale)
                    for dy in range(scale):
                        yy = y0 + dy
                        if yy < 0 or yy >= height:
                            continue
                        for dx in range(scale):
                            xx = x0 + dx
                            if 0 <= xx < width:
                                i = (yy * width + xx) * 3
                                rgb[i : i + 3] = color
        cursor += 6 * scale


def text_px(text, scale=2):
    return len(text) * 6 * scale


def draw_text_rotated(rgb, width, height, text, x, y, color, scale=2):
    cursor = y
    for ch in text:
        rows = FONT.get(ch.upper(), FONT[" "])
        for row, bits in enumerate(rows):
            for col in range(5):
                if (bits >> (4 - col)) & 1:
                    x0 = int(x + row * scale)
                    y0 = int(cursor - (col + 1) * scale)
                    for dy in range(scale):
                        yy = y0 + dy
                        if yy < 0 or yy >= height:
                            continue
                        for dx in range(scale):
                            xx = x0 + dx
                            if 0 <= xx < width:
                                i = (yy * width + xx) * 3
                                rgb[i : i + 3] = color
        cursor -= 6 * scale


def paint(scene):
    scale = PNG_SCALE
    width, height = WIDTH * scale, HEIGHT * scale
    rgb = bytearray([255]) * (width * height * 3)
    for category, color, radius in (("ns", NS, 1.1), ("down", DOWN, 4.2), ("up", UP, 4.2)):
        for gene in scene["plotted"]:
            if gene["category"] != category:
                continue
            blot(rgb, width, height, scene["sx"](gene["log2FC"]) * scale, scene["sy"](gene["y"]) * scale, color, radius)
    points = bytes(rgb)
    # Decorate a copy-in-place for the standalone PNG after the SVG snapshot.
    return points, rgb, width, height


def decorate(scene, rgb, width, height):
    scale = PNG_SCALE
    plot_left, plot_top = PAD_L * scale, PAD_T * scale
    plot_right, plot_bottom = (WIDTH - PAD_R) * scale, (HEIGHT - PAD_B) * scale

    def hline(x0, x1, y, color, dash=0):
        y = int(y)
        if not 0 <= y < height:
            return
        step = 1
        x_start, x_end = int(min(x0, x1)), int(max(x0, x1))
        for x in range(max(0, x_start), min(width, x_end + 1), step):
            if dash and ((x - x_start) // dash) % 2 == 1:
                continue
            i = (y * width + x) * 3
            rgb[i : i + 3] = color

    def vline(x, y0, y1, color, dash=0):
        x = int(x)
        if not 0 <= x < width:
            return
        y_start, y_end = int(min(y0, y1)), int(max(y0, y1))
        for y in range(max(0, y_start), min(height, y_end + 1)):
            if dash and ((y - y_start) // dash) % 2 == 1:
                continue
            i = (y * width + x) * 3
            rgb[i : i + 3] = color

    hline(plot_left, plot_right, plot_top, AXIS)
    hline(plot_left, plot_right, plot_bottom, AXIS)
    vline(plot_left, plot_top, plot_bottom, AXIS)
    vline(plot_right, plot_top, plot_bottom, AXIS)
    dash = 6 * scale
    lfc = scene["figure"]["absLog2Fc"]
    y_line = scene["sy"](min(-math.log10(scene["figure"]["padj"]), scene["y_max"])) * scale
    vline(scene["sx"](lfc) * scale, plot_top, plot_bottom, GRID, dash)
    vline(scene["sx"](-lfc) * scale, plot_top, plot_bottom, GRID, dash)
    hline(plot_left, plot_right, y_line, GRID, dash)
    for tick in scene["x_ticks"]:
        label = format_tick(tick)
        draw_text(rgb, width, height, label, scene["sx"](tick) * scale - text_px(label, 3) / 2, plot_bottom + 8, INK, 3)
    for tick in scene["y_ticks"]:
        label = format_tick(tick)
        draw_text(rgb, width, height, label, plot_left - text_px(label, 3) - 8, scene["sy"](tick) * scale - 8, INK, 3)
    for x, y, _w, _h, text, _ax, _ay in scene["labels"]:
        draw_text(rgb, width, height, text, x * scale, y * scale, INK, 2)
    title = scene["figure"]["title"]
    draw_text(rgb, width, height, title, (width - text_px(title, 4)) / 2, 16, INK, 4)
    x_title = "log2 fold change"
    draw_text(rgb, width, height, x_title, (plot_left + plot_right) / 2 - text_px(x_title, 3) / 2, height - 36, INK, 3)
    y_title = "-log10 adjusted p"
    draw_text_rotated(
        rgb,
        width,
        height,
        y_title,
        18,
        (plot_top + plot_bottom) / 2 + text_px(y_title, 3) / 2,
        INK,
        3,
    )
    legend = ((UP, f"Up {scene['counts']['up']}"), (DOWN, f"Down {scene['counts']['down']}"), (NS, f"NS {scene['counts']['ns']}"))
    legend_x = plot_right + 24
    legend_y = plot_top + 8
    for color, text in legend:
        blot(rgb, width, height, legend_x + 8, legend_y + 8, color, 6)
        draw_text(rgb, width, height, text, legend_x + 22, legend_y, INK, 3)
        legend_y += 36
    draw_text(rgb, width, height, f"|log2FC| >= {format_tick(lfc)}", legend_x, legend_y + 12, INK, 2)
    draw_text(rgb, width, height, f"padj < {format_tick(scene['figure']['padj'])}", legend_x, legend_y + 36, INK, 2)


def volcano_svg(scene, points_png):
    figure = scene["figure"]
    plot_right = WIDTH - PAD_R
    plot_bottom = HEIGHT - PAD_B
    y_line = scene["sy"](min(-math.log10(figure["padj"]), scene["y_max"]))
    parts = [
        f"<!-- n_plotted={len(scene['plotted'])} n_up={scene['counts']['up']} n_down={scene['counts']['down']} n_ns={scene['counts']['ns']} -->",
        f'<image href="data:image/png;base64,{points_png}" x="0" y="0" width="{WIDTH}" height="{HEIGHT}"/>',
        f'<rect x="{PAD_L}" y="{PAD_T}" width="{plot_right - PAD_L}" height="{plot_bottom - PAD_T}" fill="none" stroke="#334155" stroke-width="1.2"/>',
    ]
    for tick in scene["x_ticks"]:
        x = scene["sx"](tick)
        parts.append(f'<line x1="{x:.1f}" y1="{plot_bottom}" x2="{x:.1f}" y2="{plot_bottom + 6}" stroke="#334155"/>')
        parts.append(
            f'<text x="{x:.1f}" y="{plot_bottom + 22}" text-anchor="middle" fill="#0f172a" font-size="13" font-family="sans-serif">{format_tick(tick)}</text>'
        )
    for tick in scene["y_ticks"]:
        y = scene["sy"](tick)
        parts.append(f'<line x1="{PAD_L - 6}" y1="{y:.1f}" x2="{PAD_L}" y2="{y:.1f}" stroke="#334155"/>')
        parts.append(
            f'<text x="{PAD_L - 10}" y="{y + 4:.1f}" text-anchor="end" fill="#0f172a" font-size="13" font-family="sans-serif">{format_tick(tick)}</text>'
        )
    for x_value in (figure["absLog2Fc"], -figure["absLog2Fc"]):
        x = scene["sx"](x_value)
        parts.append(
            f'<line x1="{x:.1f}" y1="{PAD_T}" x2="{x:.1f}" y2="{plot_bottom}" stroke="#64748b" stroke-width="1.2" stroke-dasharray="6 4"/>'
        )
    parts.append(
        f'<line x1="{PAD_L}" y1="{y_line:.1f}" x2="{plot_right}" y2="{y_line:.1f}" stroke="#64748b" stroke-width="1.2" stroke-dasharray="6 4"/>'
    )
    for x, y, _w, h, text, anchor_x, anchor_y in scene["labels"]:
        parts.append(
            f'<line x1="{anchor_x:.1f}" y1="{anchor_y:.1f}" x2="{x + 2:.1f}" y2="{y + h / 2:.1f}" stroke="#334155" stroke-width="0.7"/>'
        )
        parts.append(
            f'<text x="{x:.1f}" y="{y + h - 3:.1f}" fill="#0f172a" font-size="13" font-family="sans-serif" stroke="#ffffff" stroke-width="3" paint-order="stroke">{xml_text(text)}</text>'
        )
    parts.append(
        f'<text x="{WIDTH / 2}" y="36" text-anchor="middle" fill="#0f172a" font-size="22" font-family="sans-serif">{xml_text(figure["title"])}</text>'
    )
    parts.append(
        f'<text x="{(PAD_L + plot_right) / 2}" y="{HEIGHT - 28}" text-anchor="middle" fill="#0f172a" font-size="16" font-family="sans-serif">log2 fold change</text>'
    )
    parts.append(
        f'<text x="28" y="{(PAD_T + plot_bottom) / 2}" fill="#0f172a" font-size="16" font-family="sans-serif" transform="rotate(-90 28 {(PAD_T + plot_bottom) / 2})">-log10 adjusted p</text>'
    )
    legend = ((UP, f"Up {scene['counts']['up']}"), (DOWN, f"Down {scene['counts']['down']}"), (NS, f"NS {scene['counts']['ns']}"))
    legend_x = plot_right + 18
    legend_y = PAD_T + 8
    for color, text in legend:
        parts.append(f'<circle cx="{legend_x + 6}" cy="{legend_y + 4}" r="6" fill="#{color[0]:02x}{color[1]:02x}{color[2]:02x}"/>')
        parts.append(f'<text x="{legend_x + 18}" y="{legend_y + 8}" fill="#0f172a" font-size="14" font-family="sans-serif">{xml_text(text)}</text>')
        legend_y += 24
    parts.append(
        f'<text x="{legend_x}" y="{legend_y + 16}" fill="#0f172a" font-size="12" font-family="sans-serif">|log2FC| &gt;= {format_tick(figure["absLog2Fc"])}</text>'
    )
    parts.append(
        f'<text x="{legend_x}" y="{legend_y + 34}" fill="#0f172a" font-size="12" font-family="sans-serif">padj &lt; {format_tick(figure["padj"])}</text>'
    )
    body = "\n  ".join(parts)
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{HEIGHT}" viewBox="0 0 {WIDTH} {HEIGHT}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  {body}
</svg>
'''


def result_table(scene):
    lines = ["gene\tsymbol\tbaseMean\tlog2FC\tpvalue\tpadj\tnegLog10Padj\tcategory"]
    for gene in scene["plotted"]:
        lines.append(
            "\t".join(
                [
                    gene["gene"],
                    gene["symbol"],
                    format_num(gene["baseMean"]),
                    format_num(gene["log2FC"]),
                    format_num(gene["pvalue"]),
                    format_num(gene["padj"]),
                    format_num(gene["y"]),
                    gene["category"],
                ]
            )
        )
    return "\n".join(lines) + "\n"


def summary_table(scene):
    figure = scene["figure"]
    rows = [
        ("n_genes", str(len(scene["plotted"]))),
        ("n_up", str(scene["counts"]["up"])),
        ("n_down", str(scene["counts"]["down"])),
        ("n_ns", str(scene["counts"]["ns"])),
        ("n_padj_capped", str(scene["n_capped"])),
        ("n_padj_missing", str(scene["n_missing"])),
        ("padj_cutoff", str(figure["padj"])),
        ("log2fc_cutoff", str(figure["absLog2Fc"])),
        ("padj_floor", str(PADJ_FLOOR)),
        ("padj_cap", format_num(scene["padj_cap"])),
        ("y_cap", format_num(scene["y_cap"])),
        ("y_axis", "-log10(padj)" if scene["y_axis"] == "padj" else "-log10(pvalue)"),
        ("top_n", str(figure["topN"])),
        ("input", figure["inputName"] or "table.tsv"),
        ("width", str(WIDTH)),
        ("height", str(HEIGHT)),
        ("png_width", str(WIDTH * PNG_SCALE)),
        ("png_height", str(HEIGHT * PNG_SCALE)),
        ("note", cap_note(scene)),
    ]
    return "metric\tvalue\n" + "\n".join(f"{key}\t{value}" for key, value in rows) + "\n"


def figure_index(scene, names):
    figure = scene["figure"]
    listed = "\n".join(f"- `{name}`" for name in names)
    source = f"输入文件：`{figure['inputName']}`。" if figure["inputName"] else ""
    return (
        "# 图表索引\n\n"
        f"{listed}\n\n"
        f"- 参数：|log2FC| ≥ {figure['absLog2Fc']}，padj < {figure['padj']}，标注 {figure['topN']} 个基因。"
        f" Up {scene['counts']['up']}，Down {scene['counts']['down']}，NS {scene['counts']['ns']}。\n"
        f"- {source}{cap_note(scene)}。\n"
    )


def write_report(scene):
    figure = scene["figure"]
    source = f"`{figure['inputName']}`" if figure["inputName"] else "作业目录中的差异表"
    body = (
        f"- 输入文件：{source}\n"
        f"- 基因数：{len(scene['plotted'])}（全部绘制）\n"
        f"- 上调 Up：{scene['counts']['up']}\n"
        f"- 下调 Down：{scene['counts']['down']}\n"
        f"- 不显著 NS：{scene['counts']['ns']}\n"
        f"- 阈值：|log2FC| ≥ {figure['absLog2Fc']}，padj < {figure['padj']}\n"
        f"- 画布：{WIDTH}×{HEIGHT} SVG，{WIDTH * PNG_SCALE}×{HEIGHT * PNG_SCALE} PNG\n"
        f"- {cap_note(scene)}\n"
        "- `figures/volcano.svg`\n"
        "- `figures/volcano.png`\n"
        "- `results/result.tsv` — 每个基因一行，含 category（up/down/ns）\n"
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
        path.write_text(text, encoding="utf-8")
    else:
        path.write_text("# 交付\n\n" + section, encoding="utf-8")


def write_outputs(files):
    for path, body in files:
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(body, bytes):
            path.write_bytes(body)
        else:
            path.write_text(body, encoding="utf-8")


def emit_volcano(path, rows, figure):
    genes, y_axis = parse_volcano(rows)
    if not genes:
        print("table has no numeric rows")
        return
    if path is not None and not figure["inputName"]:
        figure = {**figure, "inputName": path.name}
    scene = build_scene(genes, y_axis, figure)
    import base64

    points, rgb, png_w, png_h = paint(scene)
    svg = volcano_svg(scene, base64.b64encode(encode_png(png_w, png_h, points)).decode("ascii"))
    decorate(scene, rgb, png_w, png_h)
    png = encode_png(png_w, png_h, rgb)
    index = figure_index(scene, ["volcano.svg", "volcano.png"])
    files = [
        (FIG_DIR / "volcano.svg", svg),
        (FIG_DIR / "volcano.png", png),
        (FIG_DIR / "FIGURE_INDEX.md", index),
        (RESULT_DIR / "result.tsv", result_table(scene)),
        (RESULT_DIR / "summary.tsv", summary_table(scene)),
    ]
    write_report(scene)
    if (ROOT / "out").is_dir():
        files.extend([(OUT_DIR / "volcano.svg", svg), (OUT_DIR / "volcano.png", png)])
    write_outputs(files)
    print(f"wrote volcano from {path.name if path else 'table'} genes={len(scene['plotted'])}")


def emit_columns(kind, labels, values, source_name):
    if kind == "bar":
        shown = list(zip(labels, values))[:40]
        svg = simple_bars([label for label, _value in shown], [value for _label, value in shown], "Bar chart")
        table = "label\tvalue\n" + "\n".join(f"{label}\t{value}" for label, value in zip(labels, values)) + "\n"
        summary = f"metric\tvalue\nn_rows\t{len(labels)}\nkind\tbar\ninput\t{source_name}\n"
        note = "Bar chart from the bound table"
    else:
        shown_labels, shown_values = labels[:12], values[:12]
        svg = simple_bars(shown_labels, shown_values, "Sample means")
        table = "sample\tmean\n" + "\n".join(f"{label}\t{value}" for label, value in zip(labels, values)) + "\n"
        summary = f"metric\tvalue\nn_samples\t{len(labels)}\nkind\tpca\ninput\t{source_name}\n"
        note = "Sample means from the bound matrix"
    index = f"# 图表索引\n\n- `{kind}.svg` — {note}\n\n结果表是 `results/result.tsv`，由输入表计算。\n"
    files = [
        (FIG_DIR / f"{kind}.svg", svg),
        (FIG_DIR / "FIGURE_INDEX.md", index),
        (RESULT_DIR / "result.tsv", table),
        (RESULT_DIR / "summary.tsv", summary),
    ]
    if (ROOT / "out").is_dir():
        files.append((OUT_DIR / f"{kind}.svg", svg))
    write_outputs(files)
    print(f"wrote {kind} rows={len(labels)}")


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
            f'<rect x="{x:.1f}" y="{y:.1f}" width="{max(8, bw - 16):.1f}" height="{bh:.1f}" fill="#1f6aa5" rx="4"/>'
            f'<text x="{x + (bw - 16) / 2:.1f}" y="{h - pad + 16}" text-anchor="middle" fill="#0f172a" font-size="10" font-family="sans-serif">{xml_text(str(label))}</text>'
        )
    body = "".join(bars)
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <text x="{w / 2}" y="28" text-anchor="middle" fill="#0f172a" font-size="16" font-family="sans-serif">{xml_text(title)}</text>
  {body}
</svg>
'''


def main():
    # 步骤 4：写出图、每基因结果表和图表索引。
    figure = load_figure()
    if figure["kind"] == "bar":
        found = next(iter_tables(), (None, None))
        path, rows = found
        if not rows:
            print("no table; figures unchanged")
            return
        labels = [row[0] for row in rows[1:]]
        values = [abs(finite(row[1]) or 0) if len(row) > 1 else 0 for row in rows[1:]]
        emit_columns("bar", labels, values, figure["inputName"] or (path.name if path else ""))
        return
    if figure["kind"] == "pca":
        found = next(iter_tables(), (None, None))
        path, rows = found
        if not rows:
            print("no table; figures unchanged")
            return
        labels = rows[0][1:]
        values = []
        for j in range(len(labels)):
            col = [finite(row[j + 1]) or 0 for row in rows[1:] if len(row) > j + 1]
            values.append(sum(col) / (len(col) or 1))
        emit_columns("pca", labels, values, figure["inputName"] or (path.name if path else ""))
        return
    path, rows = find_volcano_table()
    if not rows:
        print("no differential table; figures unchanged")
        return
    emit_volcano(path, rows, figure)


if __name__ == "__main__":
    main()
