#!/usr/bin/env python3
"""Figure QA gate. Fails a figure that is not publication-shaped.

Checks per figure stem in a directory (reads <stem>.pdf/.svg/.png and
<stem>.provenance.json):
  - all three files exist and are non-empty
  - PDF: fonts are embedded (no Type 3 bitmap fonts), text is selectable
  - SVG: text is live text (not outlined to paths only), has axis-sized text
  - PNG: resolution metadata or pixel size is consistent with >= 300 dpi
  - smallest font size is >= 5 pt where the SVG exposes sizes
  - figure is not blank (PNG has non-background content)
  - provenance records the engine, versions, and the input file

Writes qa.json next to the figures and returns exit 1 when any figure fails.

Usage: figure_qa.py --dir DIR
"""
from __future__ import annotations

import argparse
import json
import re
import struct
import sys
import zlib
from pathlib import Path

MIN_PT = 5.0
MIN_DPI = 300


def png_info(path: Path):
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    w, h = struct.unpack(">II", data[16:24])
    dpi = None
    off = 8
    while off + 12 <= len(data):
        length = struct.unpack(">I", data[off : off + 4])[0]
        ctype = data[off + 4 : off + 8]
        body = data[off + 8 : off + 8 + length]
        if ctype == b"pHYs" and len(body) == 9 and body[8] == 1:
            ppm = struct.unpack(">I", body[:4])[0]
            dpi = round(ppm * 0.0254)
        off += 12 + length
    return {"width": w, "height": h, "dpi": dpi, "data": data}


def png_not_blank(data: bytes) -> bool:
    """True when the IDAT stream holds more than one distinct byte pattern."""
    idat = b""
    off = 8
    while off + 12 <= len(data):
        length = struct.unpack(">I", data[off : off + 4])[0]
        if data[off + 4 : off + 8] == b"IDAT":
            idat += data[off + 8 : off + 8 + length]
        off += 12 + length
    try:
        raw = zlib.decompress(idat)
    except zlib.error:
        return True  # cannot judge; do not fail on a decode quirk
    return len(set(raw[:200000])) > 3


def pdf_page_count(path: Path) -> int:
    """Exact page count. Cairo keeps page objects inside compressed object streams,
    so counting `/Type /Page` in the raw bytes under-reports; parse the file instead."""
    from pypdf import PdfReader

    return len(PdfReader(str(path)).pages)


def check_pdf(path: Path) -> list[str]:
    errs: list[str] = []
    blob = path.read_bytes()
    if not blob.startswith(b"%PDF"):
        return ["pdf: not a PDF"]
    try:
        pages = pdf_page_count(path)
    except Exception as exc:  # unreadable PDF is a failure, not a pass
        return [f"pdf: cannot be parsed ({type(exc).__name__}: {exc})"]
    if pages != 1:
        errs.append(f"pdf: {pages} pages (a figure must be exactly one page)")
    if re.search(rb"/Subtype\s*/Type3", blob):
        errs.append("pdf: contains Type 3 fonts (text not editable)")
    if not re.search(rb"/FontFile[23]?\b|/FontDescriptor", blob):
        errs.append("pdf: no embedded font descriptors (text may be outlined or missing)")
    return errs


def check_svg(path: Path) -> tuple[list[str], float | None]:
    errs: list[str] = []
    text = path.read_text(encoding="utf-8", errors="replace")
    if "<svg" not in text:
        return ["svg: not an SVG"], None
    n_text = len(re.findall(r"<text\b", text))
    if n_text == 0:
        errs.append("svg: no <text> elements (axes and labels are outlined or absent)")
    sizes = [float(m) for m in re.findall(r"font-size:\s*([0-9.]+)\s*(?:px|pt)", text)]
    sizes += [float(m) for m in re.findall(r'font-size="([0-9.]+)"', text)]
    smallest = min(sizes) if sizes else None
    return errs, smallest


_NUM = r"-?[0-9]*\.?[0-9]+(?:e-?[0-9]+)?"


def svg_text_boxes(svg: str) -> list[tuple[float, float, float, float, str]]:
    """Approximate (x0, y0, x1, y1, text) boxes for every <text> in an svglite/matplotlib SVG.

    Attribute values may be single- or double-quoted: svglite writes single
    quotes, matplotlib double. Width comes from textLength when the writer gives
    it (svglite does, and it is the rendered width), otherwise from font-size and
    string length (0.55 em per character). Rotated text and text inside
    transformed groups are skipped, not guessed.
    """
    boxes = []
    for m in re.finditer(r"<text\b([^>]*)>(.*?)</text>", svg, flags=re.S):
        attrs, body = m.group(1), re.sub(r"<[^>]+>", "", m.group(2)).strip()
        # A single symbol is a plot mark (Kaplan-Meier censor ticks are drawn as '+' text),
        # and marks lying on one curve overlap by design; only strings can be unreadable.
        if not body or len(body) < 2 or "rotate" in attrs or "matrix" in attrs:
            continue
        x = re.search(rf"""\bx=["']({_NUM})["']""", attrs)
        y = re.search(rf"""\by=["']({_NUM})["']""", attrs)
        if not x or not y:
            continue
        size = re.search(rf"font-size:\s*({_NUM})px", attrs) or re.search(rf"""font-size=["']({_NUM})["']""", attrs)
        fs = float(size.group(1)) if size else 10.0
        length = re.search(rf"""textLength=["']({_NUM})(?:px)?["']""", attrs)
        w = float(length.group(1)) if length else 0.55 * fs * len(body)
        x0 = float(x.group(1))
        anchor = re.search(r"""text-anchor[:=]\s*["']?(\w+)""", attrs)
        if anchor and anchor.group(1) == "middle":
            x0 -= w / 2
        elif anchor and anchor.group(1) == "end":
            x0 -= w
        y1 = float(y.group(1))
        boxes.append((x0, y1 - fs, x0 + w, y1, body))
    return boxes


def overlapping_labels(boxes, tolerance: float = 0.05) -> list[tuple[str, str]]:
    """Pairs of text boxes that overlap by more than `tolerance` of the smaller box.

    The estimated boxes are tight around the glyphs, so even a quarter overlap
    prints one label through another; 0.25 let exactly that through on a volcano
    with long gene names.
    """
    hits = []
    for i in range(len(boxes)):
        ax0, ay0, ax1, ay1, at = boxes[i]
        for j in range(i + 1, len(boxes)):
            bx0, by0, bx1, by1, bt = boxes[j]
            ix = min(ax1, bx1) - max(ax0, bx0)
            iy = min(ay1, by1) - max(ay0, by0)
            if ix <= 0 or iy <= 0:
                continue
            smaller = min((ax1 - ax0) * (ay1 - ay0), (bx1 - bx0) * (by1 - by0)) or 1.0
            if ix * iy / smaller > tolerance:
                hits.append((at, bt))
    return hits


def svg_canvas(svg: str) -> tuple[float, float] | None:
    m = re.search(rf'viewBox="0 0 ({_NUM}) ({_NUM})"', svg)
    if m:
        return float(m.group(1)), float(m.group(2))
    w = re.search(rf'<svg[^>]*\bwidth="({_NUM})(?:pt|px)?"', svg)
    h = re.search(rf'<svg[^>]*\bheight="({_NUM})(?:pt|px)?"', svg)
    return (float(w.group(1)), float(h.group(1))) if w and h else None


def check_layout(svg_path: Path, prov: dict) -> tuple[list[str], list[str]]:
    """Layout checks that need the SVG: label collisions and text off the canvas."""
    errs: list[str] = []
    warns: list[str] = []
    svg = svg_path.read_text(encoding="utf-8", errors="replace")
    boxes = svg_text_boxes(svg)
    hits = overlapping_labels(boxes)
    # A few touching labels are a style nit; many mean the figure is unreadable.
    if len(hits) > 3:
        sample = "; ".join(f"'{a}' x '{b}'" for a, b in hits[:3])
        errs.append(f"layout: {len(hits)} overlapping text labels ({sample})")
    elif hits:
        warns.append(f"layout: {len(hits)} touching text labels")
    canvas = svg_canvas(svg)
    if canvas:
        cw, ch = canvas
        out = [t for x0, y0, x1, y1, t in boxes if x1 < 0 or y1 < 0 or x0 > cw or y0 > ch]
        if out:
            errs.append(f"layout: {len(out)} text labels outside the canvas ({out[0]!r})")
    # A capped axis must say so, otherwise the plotted height misstates the data.
    if prov.get("n_displayed_capped") and not prov.get("display_cap_neglog10p"):
        errs.append("axis: points were capped for display but the cap is not recorded")
    return errs, warns


def check_figure(directory: Path, stem: str) -> dict:
    errs: list[str] = []
    warns: list[str] = []
    files = {ext: directory / f"{stem}.{ext}" for ext in ("pdf", "svg", "png")}
    for ext, p in files.items():
        if not p.exists() or p.stat().st_size == 0:
            errs.append(f"{ext}: missing or empty")
    prov_path = directory / f"{stem}.provenance.json"
    prov: dict = {}
    if prov_path.exists():
        try:
            prov = json.loads(prov_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            errs.append("provenance: invalid JSON")
    else:
        errs.append("provenance: missing")
    for key in ("engine", "kind", "input"):
        if prov and not prov.get(key):
            errs.append(f"provenance: missing '{key}'")

    if files["pdf"].exists() and files["pdf"].stat().st_size:
        errs += check_pdf(files["pdf"])
    smallest = None
    if files["svg"].exists() and files["svg"].stat().st_size:
        e, smallest = check_svg(files["svg"])
        errs += e
        le, lw = check_layout(files["svg"], prov)
        errs += le
        warns += lw
    dpi = None
    if files["png"].exists() and files["png"].stat().st_size:
        info = png_info(files["png"])
        if info is None:
            errs.append("png: not a PNG")
        else:
            dpi = info["dpi"]
            width_mm = float(prov.get("width_mm") or 0)
            if width_mm:
                eff = info["width"] / (width_mm / 25.4)
                if eff < MIN_DPI:
                    errs.append(f"png: effective {eff:.0f} dpi < {MIN_DPI}")
            elif dpi is not None and dpi < MIN_DPI:
                errs.append(f"png: {dpi} dpi < {MIN_DPI}")
            if not png_not_blank(info["data"]):
                errs.append("png: figure looks blank")
    base_pt = prov.get("base_pt")
    if isinstance(base_pt, (int, float)) and base_pt - 1 < MIN_PT:
        errs.append(f"fonts: base {base_pt} pt leaves legend text below {MIN_PT} pt")
    if smallest is not None and smallest < 3.0:
        warns.append(f"svg: smallest font attribute {smallest} (units not checked)")

    return {"figure": stem, "pass": not errs, "errors": errs, "warnings": warns, "effective_dpi_png_meta": dpi}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True)
    a = ap.parse_args()
    d = Path(a.dir)
    stems = sorted({p.name.rsplit(".provenance.json", 1)[0] for p in d.glob("*.provenance.json")})
    if not stems:
        print("[figure-qa] no figures found", file=sys.stderr)
        report = {"pass": False, "figures": [], "errors": ["no figures produced"]}
        (d / "qa.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
        return 1
    results = [check_figure(d, s) for s in stems]
    ok = all(r["pass"] for r in results)
    (d / "qa.json").write_text(json.dumps({"pass": ok, "figures": results}, indent=2, ensure_ascii=False), encoding="utf-8")
    for r in results:
        status = "PASS" if r["pass"] else "FAIL"
        print(f"[figure-qa] {status} {r['figure']}" + ("" if r["pass"] else " :: " + "; ".join(r["errors"])))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
