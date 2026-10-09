#!/usr/bin/env python3
"""Phase-1 analyses for Tianhe compute nodes.

The production host (2 vCPU / ~2 GB, no R, no scientific Python) only stages
inputs and collects out/. This script runs inside yhbatch, preferably in the
micromamba env named by TIANHE_PY_ENV (default biomni_e1: pandas, scipy,
statsmodels, gseapy). SciPy is used when it imports; the same statistics fall
back to the standard library so a checkout can be checked without the env.

Cell Ranger is x86-only and is not invoked. scrna-seq-v1 here is a count-matrix
QC / PCA / k-means. FASTQ single-cell belongs to a later STARsolo or alevin-fry
script, not this one.

chipseq-v1 summarizes a called narrowPeak/BED. atac-bulk-v1 and mirna-seq-v1
test a count matrix. methylation-v1 tests a 0–1 beta matrix and merges nearby
CpGs. None of them call MACS2, Bismark, or an aligner. Human WGS/WES stay
unregistered so this script exits instead of writing a placeholder.
"""

from __future__ import annotations

import json
import math
import os
import random
import re
import sys
from pathlib import Path

try:
    from scipy.stats import hypergeom as _scipy_hypergeom
    from scipy.stats import ttest_ind as _scipy_ttest
except Exception:  # pragma: no cover - Tianhe env has scipy; CI may not
    _scipy_hypergeom = None
    _scipy_ttest = None


def read_table(path: Path) -> tuple[list[str], list[list[str]]]:
    text = path.read_text(encoding="utf-8", errors="replace")
    rows = []
    for line in text.splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        rows.append(line.rstrip("\n").split("\t"))
    if not rows:
        raise SystemExit(f"空表：{path.name}")
    width = max(len(row) for row in rows)
    rows = [row + [""] * (width - len(row)) for row in rows]
    return [cell.strip() for cell in rows[0]], rows[1:]


def find_input(data: Path, names: list[str]) -> Path | None:
    folder = data / "in"
    for name in names:
        path = folder / name
        if path.is_file():
            return path
    if not folder.is_dir():
        return None
    lowered = {name.lower(): name for name in names}
    for path in folder.iterdir():
        if path.is_file() and path.name.lower() in lowered:
            return path
    return None


def require_input(data: Path, names: list[str], message: str) -> Path:
    found = find_input(data, names)
    if found is None:
        raise SystemExit(message)
    return found


def col(header: list[str], aliases: list[str]) -> int:
    folded = [cell.lower().replace(" ", "") for cell in header]
    for alias in aliases:
        key = alias.lower().replace(" ", "")
        if key in folded:
            return folded.index(key)
    for alias in aliases:
        key = alias.lower().replace(" ", "")
        for i, cell in enumerate(folded):
            if key and key in cell:
                return i
    return -1


def num(value: str, default: float = float("nan")) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def benjamini(pvalues: list[float]) -> list[float]:
    indexed = sorted(enumerate(pvalues), key=lambda item: item[1])
    adj = [1.0] * len(pvalues)
    running = 1.0
    m = len(pvalues) or 1
    for rank, (idx, p) in enumerate(reversed(indexed), start=1):
        order = m - rank + 1
        running = min(running, p * m / order)
        adj[idx] = min(1.0, running)
    return adj


def hypergeom_sf(k: int, population: int, success_states: int, draws: int) -> float:
    if _scipy_hypergeom is not None and population > 0:
        return float(_scipy_hypergeom.sf(k - 1, population, success_states, draws))
    total = 0.0
    denom = math.comb(population, draws) if 0 <= draws <= population else 0
    if denom == 0:
        return 1.0
    for i in range(k, min(draws, success_states) + 1):
        if draws - i > population - success_states:
            continue
        total += math.comb(success_states, i) * math.comb(population - success_states, draws - i) / denom
    return min(1.0, total)


def mean(xs: list[float]) -> float:
    return sum(xs) / len(xs) if xs else float("nan")


def variance(xs: list[float]) -> float:
    if len(xs) < 2:
        return 0.0
    mu = mean(xs)
    return sum((x - mu) ** 2 for x in xs) / (len(xs) - 1)


def welch(a: list[float], b: list[float]) -> tuple[float, float]:
    if _scipy_ttest is not None and len(a) > 1 and len(b) > 1:
        stat, p = _scipy_ttest(a, b, equal_var=False)
        return float(stat), float(p)
    va, vb = variance(a), variance(b)
    se = math.sqrt(va / len(a) + vb / len(b)) if a and b else float("nan")
    if not se or math.isnan(se) or se == 0:
        return 0.0, 1.0
    t = (mean(a) - mean(b)) / se
    # Normal tail, adequate when scipy is absent (Tianhe biomni_e1 has scipy).
    p = math.erfc(abs(t) / math.sqrt(2))
    return t, min(1.0, p)


def write_tsv(path: Path, header: list[str], rows: list[list[object]]) -> None:
    lines = ["\t".join(header)]
    for row in rows:
        lines.append("\t".join("" if cell is None else str(cell) for cell in row))
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def load_gmt(path: Path) -> list[dict]:
    sets = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        parts = line.rstrip("\n").split("\t")
        if len(parts) < 3:
            continue
        genes = [gene.strip().upper() for gene in parts[2:] if gene.strip()]
        sets.append({"id": parts[0], "description": parts[1], "genes": genes, "source": path.stem})
    return sets


def geneset_dir(data: Path) -> Path:
    local = data / "code" / "genesets"
    if local.is_dir():
        return local
    env = os.environ.get("BIOGENIUS_GENESETS", "")
    if env and Path(env).is_dir():
        return Path(env)
    sibling = Path(__file__).resolve().parent / "genesets"
    return sibling


def enrichment(data: Path, out: Path) -> list[dict]:
    src = require_input(
        data,
        ["deg.tsv", "table.tsv", "genes.txt", "genelist.txt"],
        "GO/KEGG 富集需要差异表（含 gene 与 log2FC/padj）或一列基因名。",
    )
    header, rows = read_table(src)
    gene_i = col(header, ["gene", "symbol"])
    fc_i = col(header, ["log2fc", "log2"])
    padj_i = col(header, ["padj", "fdr", "qvalue"])
    p_i = col(header, ["pvalue", "p.value"])
    universe: list[str] = []
    hits: list[str] = []
    if gene_i >= 0 and (fc_i >= 0 or padj_i >= 0) and len(rows) >= 10:
        for row in rows:
            gene = row[gene_i].upper()
            if not gene:
                continue
            universe.append(gene)
            fc = num(row[fc_i], 0.0) if fc_i >= 0 else 0.0
            padj = num(row[padj_i], 1.0) if padj_i >= 0 else num(row[p_i], 1.0) if p_i >= 0 else 1.0
            if padj < 0.05 and abs(fc) >= 1:
                hits.append(gene)
    else:
        hits = [row[gene_i].upper() for row in rows if gene_i >= 0 and row[gene_i].strip()]
        universe = hits[:]
    universe = list(dict.fromkeys(universe))
    hits = list(dict.fromkeys(hits))
    if len(hits) < 5:
        raise SystemExit(f"显著基因只有 {len(hits)} 个（需要至少 5 个：padj<0.05 且 |log2FC|≥1）。")
    folder = geneset_dir(data)
    sets: list[dict] = []
    for name in ("go_bp.gmt", "kegg_lite.gmt", "reactome_lite.gmt"):
        path = folder / name
        if path.is_file():
            sets.extend(load_gmt(path))
    if not sets:
        raise SystemExit(f"离线基因集为空：{folder}")
    uni = set(universe)
    hit = set(hits)
    raw = []
    for item in sets:
        in_uni = [gene for gene in item["genes"] if gene in uni]
        overlap = [gene for gene in in_uni if gene in hit]
        if len(in_uni) < 5 or not overlap:
            continue
        p = hypergeom_sf(len(overlap), len(universe), len(in_uni), len(hits))
        raw.append((item, len(overlap), len(in_uni), p, ",".join(overlap)))
    raw.sort(key=lambda row: row[3])
    padj = benjamini([row[3] for row in raw]) if raw else []
    body = []
    for (item, overlap, set_size, p, genes), q in zip(raw, padj):
        body.append([item["id"], item["source"], item["description"], overlap, set_size, f"{overlap}/{set_size}", f"{p:.3g}", f"{q:.3g}", genes])
    write_tsv(out / "ora.tsv", ["term", "source", "description", "overlap", "set_size", "gene_ratio", "pvalue", "padj", "genes"], body)
    note = "基因集是离线精选子集（GO_BP_CURATED / KEGG_CURATED / REACTOME_CURATED），不是官方库全量。"
    (out / "REPORT.md").write_text(
        f"# 富集分析\n\n- engine: {'scipy' if _scipy_hypergeom else 'stdlib'}\n- hits: {len(hits)}\n- terms: {len(body)}\n\n{note}\n",
        encoding="utf-8",
    )
    return [{"id": "enrichment.ora", "path": "ora.tsv", "kind": "table"}]


def fit_mm(xs: list[float], ys: list[float]) -> tuple[float, float]:
    vmax_hi = max(ys) * 2 if ys else 1.0
    km_hi = max(xs) if xs else 1.0
    best = (vmax_hi, km_hi / 2, float("inf"))
    for i in range(1, 48):
        vmax = vmax_hi * i / 48
        for j in range(1, 48):
            km = km_hi * j / 48
            err = 0.0
            for x, y in zip(xs, ys):
                pred = vmax * x / (km + x)
                err += (y - pred) ** 2
            if err < best[2]:
                best = (vmax, km, err)
    vmax, km = best[0], best[1]
    for _ in range(8):
        # One Gauss-Newton step on (Vmax, Km).
        jtj = [[0.0, 0.0], [0.0, 0.0]]
        jtr = [0.0, 0.0]
        for x, y in zip(xs, ys):
            denom = km + x
            pred = vmax * x / denom
            d_v = x / denom
            d_k = -vmax * x / denom**2
            resid = y - pred
            jtj[0][0] += d_v * d_v
            jtj[0][1] += d_v * d_k
            jtj[1][0] += d_k * d_v
            jtj[1][1] += d_k * d_k
            jtr[0] += d_v * resid
            jtr[1] += d_k * resid
        det = jtj[0][0] * jtj[1][1] - jtj[0][1] * jtj[1][0]
        if abs(det) < 1e-12:
            break
        vmax += (jtj[1][1] * jtr[0] - jtj[0][1] * jtr[1]) / det
        km += (jtj[0][0] * jtr[1] - jtj[1][0] * jtr[0]) / det
        vmax = max(vmax, 1e-6)
        km = max(km, 1e-6)
    return vmax, km


def kinetics(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["kinetics.tsv", "table.tsv"], "酶动力学需要底物浓度与速度两列。")
    header, rows = read_table(src)
    x_i = col(header, ["substrate_mm", "substrate", "s"])
    y_i = col(header, ["velocity", "v"])
    if x_i < 0 or y_i < 0:
        x_i, y_i = 0, 1
    xs, ys = [], []
    for row in rows:
        x, y = num(row[x_i]), num(row[y_i])
        if math.isnan(x) or math.isnan(y):
            continue
        xs.append(x)
        ys.append(y)
    if len(xs) < 4:
        raise SystemExit("酶动力学至少需要 4 个底物-速度点。")
    vmax, km = fit_mm(xs, ys)
    write_tsv(out / "kinetics.tsv", ["Km", "Vmax", "n"], [[f"{km:.4g}", f"{vmax:.4g}", len(xs)]])
    (out / "REPORT.md").write_text(f"# 米氏方程\n\n- Km: {km:.4g}\n- Vmax: {vmax:.4g}\n- n: {len(xs)}\n", encoding="utf-8")
    return [{"id": "kinetics.mm", "path": "kinetics.tsv", "kind": "table"}]


def glyco(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["glycoprotein.fasta", "protein.fasta", "sequence.fasta"], "糖基化扫描需要 FASTA。")
    seq = "".join(line.strip() for line in src.read_text(encoding="utf-8").splitlines() if not line.startswith(">"))
    sequons = []
    for match in re.finditer(r"N[^P][ST]", seq):
        sequons.append([match.start() + 1, match.group(0)])
    write_tsv(out / "n_linked.tsv", ["position", "sequon"], sequons)
    (out / "REPORT.md").write_text(
        f"# N-糖基化位点\n\nN-X-S/T（X≠P）共 {len(sequons)} 处。不是 NetNGlyc。\n",
        encoding="utf-8",
    )
    return [{"id": "glyco.nlinked", "path": "n_linked.tsv", "kind": "table"}]


def molbio(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["plasmid.fasta", "sequence.fasta", "insert.fasta"], "分子克隆需要 FASTA。")
    seq = "".join(line.strip().upper() for line in src.read_text(encoding="utf-8").splitlines() if not line.startswith(">"))
    enzymes = [("EcoRI", "GAATTC"), ("BamHI", "GGATCC"), ("HindIII", "AAGCTT"), ("NotI", "GCGGCCGC"), ("BsaI", "GGTCTC")]
    sites = [[name, site, seq.find(site) + 1] for name, site in enzymes if site in seq]
    write_tsv(out / "restriction.tsv", ["enzyme", "site", "position"], sites)
    guides = []
    for match in re.finditer(r"(?=([ACGT]{20}GG))", seq):
        guide = match.group(1)[:20]
        gc = (guide.count("G") + guide.count("C")) / 20
        if 0.3 <= gc <= 0.8:
            guides.append([match.start() + 1, guide, f"{gc:.2f}"])
    write_tsv(out / "sgrna.tsv", ["position", "guide", "gc"], guides[:20])
    (out / "REPORT.md").write_text(
        f"# 分子克隆\n\n限制酶位点 {len(sites)} 个，NGG sgRNA {len(guides)} 条（GC 0.3–0.8）。不做全基因组脱靶。\n",
        encoding="utf-8",
    )
    return [
        {"id": "molbio.restriction", "path": "restriction.tsv", "kind": "table"},
        {"id": "molbio.sgrna", "path": "sgrna.tsv", "kind": "table"},
    ]


def grouped_welch(data: Path, out: Path, table_names: list[str], meta_names: list[str], value_name: str) -> list[dict]:
    table = require_input(data, table_names, f"需要 {table_names[0]}。")
    meta = find_input(data, meta_names)
    header, rows = read_table(table)
    id_i = 0
    if meta is None:
        raise SystemExit("缺少分组表（sample/group）。")
    mheader, mrows = read_table(meta)
    sample_i = col(mheader, ["sample", "id"])
    group_i = col(mheader, ["group", "condition"])
    groups: dict[str, str] = {}
    for row in mrows:
        groups[row[sample_i if sample_i >= 0 else 0]] = row[group_i if group_i >= 0 else 1]
    names = header[1:]
    by_group: dict[str, list[int]] = {}
    for i, name in enumerate(names):
        by_group.setdefault(groups.get(name, ""), []).append(i + 1)
    present = [g for g in by_group if g and len(by_group[g]) >= 2]
    if len(present) < 2:
        raise SystemExit("分组后每组至少需要 2 个样本。")
    a_name, b_name = present[0], present[1]
    body = []
    pvalues = []
    for row in rows:
        a = [num(row[i]) for i in by_group[a_name]]
        b = [num(row[i]) for i in by_group[b_name]]
        a = [v for v in a if not math.isnan(v)]
        b = [v for v in b if not math.isnan(v)]
        if len(a) < 2 or len(b) < 2:
            continue
        stat, p = welch(a, b)
        pvalues.append(p)
        body.append([row[id_i], f"{mean(a):.4g}", f"{mean(b):.4g}", f"{stat:.4g}", f"{p:.3g}"])
    qvalues = benjamini(pvalues)
    for row, q in zip(body, qvalues):
        row.append(f"{q:.3g}")
    write_tsv(out / f"{value_name}.tsv", ["id", a_name, b_name, "statistic", "pvalue", "padj"], body)
    (out / "REPORT.md").write_text(
        f"# 分组比较\n\n- groups: {a_name} vs {b_name}\n- rows: {len(body)}\n- engine: {'scipy' if _scipy_ttest else 'stdlib-normal'}\n",
        encoding="utf-8",
    )
    return [{"id": f"{value_name}.de", "path": f"{value_name}.tsv", "kind": "table"}]


def proteomics(data: Path, out: Path) -> list[dict]:
    return grouped_welch(
        data,
        out,
        ["protein_intensity.tsv", "intensity.tsv", "intensities.tsv"],
        ["protein_meta.tsv", "metadata.tsv"],
        "protein_deg",
    )


def pearson(a: list[float], b: list[float]) -> float:
    if len(a) != len(b) or len(a) < 3:
        return 0.0
    ma, mb = mean(a), mean(b)
    nume = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    da = math.sqrt(sum((x - ma) ** 2 for x in a))
    db = math.sqrt(sum((y - mb) ** 2 for y in b))
    if da == 0 or db == 0:
        return 0.0
    return nume / (da * db)


def grn(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["coexpression.tsv", "expression.tsv"], "共表达网络需要基因×样本矩阵。")
    header, rows = read_table(src)
    genes = []
    matrix = []
    for row in rows:
        values = [num(cell) for cell in row[1:]]
        if any(math.isnan(v) for v in values):
            continue
        genes.append(row[0])
        matrix.append(values)
    edges = []
    parent = {gene: gene for gene in genes}

    def find(gene: str) -> str:
        while parent[gene] != gene:
            parent[gene] = parent[parent[gene]]
            gene = parent[gene]
        return gene

    for i in range(len(genes)):
        for j in range(i + 1, len(genes)):
            r = pearson(matrix[i], matrix[j])
            if abs(r) >= 0.7:
                edges.append([genes[i], genes[j], f"{r:.4f}"])
                parent[find(genes[i])] = find(genes[j])
    modules: dict[str, list[str]] = {}
    for gene in genes:
        modules.setdefault(find(gene), []).append(gene)
    write_tsv(out / "modules.tsv", ["module", "genes"], [[str(i), ",".join(members)] for i, members in enumerate(modules.values(), start=1)])
    write_tsv(out / "edges.tsv", ["a", "b", "pearson"], edges)
    (out / "REPORT.md").write_text(
        f"# 共表达模块\n\nPearson |r|≥0.7，边 {len(edges)}，模块 {len(modules)}。不是 GENIE3。\n",
        encoding="utf-8",
    )
    return [{"id": "grn.modules", "path": "modules.tsv", "kind": "table"}]


def kmeans(points: list[list[float]], k: int, seed: int = 1) -> list[int]:
    rng = random.Random(seed)
    centers = [points[i][:] for i in rng.sample(range(len(points)), k)]
    labels = [0] * len(points)
    for _ in range(20):
        for i, point in enumerate(points):
            labels[i] = min(range(k), key=lambda c: sum((a - b) ** 2 for a, b in zip(point, centers[c])))
        for c in range(k):
            members = [points[i] for i in range(len(points)) if labels[i] == c]
            if not members:
                continue
            centers[c] = [mean([row[d] for row in members]) for d in range(len(points[0]))]
    return labels


def scrna(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["scrna_counts.tsv", "counts.tsv", "matrix.tsv"], "单细胞分析需要基因×细胞计数矩阵。FASTQ / Cell Ranger 不在本 SKU。")
    header, rows = read_table(src)
    cells = header[1:]
    matrix = []
    for row in rows:
        matrix.append([num(cell, 0.0) for cell in row[1:]])
    keep = []
    for j in range(len(cells)):
        total = sum(matrix[i][j] for i in range(len(matrix)))
        detected = sum(1 for i in range(len(matrix)) if matrix[i][j] > 0)
        if total >= 50 and detected >= 5:
            keep.append(j)
    if len(keep) < 6:
        raise SystemExit(f"QC 后细胞只有 {len(keep)} 个。")
    points = []
    for j in keep:
        total = sum(matrix[i][j] for i in range(len(matrix))) or 1.0
        points.append([math.log1p(matrix[i][j] / total * 1e4) for i in range(min(20, len(matrix)))])
    labels = kmeans(points, 3)
    write_tsv(out / "clusters.tsv", ["cell", "cluster"], [[cells[j], labels[i]] for i, j in enumerate(keep)])
    marker_rows = []
    for cluster in range(3):
        members = [i for i, label in enumerate(labels) if label == cluster]
        others = [i for i, label in enumerate(labels) if label != cluster]
        if len(members) < 2 or len(others) < 2:
            continue
        scored = []
        for gene_i, row in enumerate(rows):
            a = [math.log1p(matrix[gene_i][keep[j]]) for j in members]
            b = [math.log1p(matrix[gene_i][keep[j]]) for j in others]
            if len(a) < 2 or len(b) < 2:
                continue
            delta = mean(a) - mean(b)
            scored.append((delta, row[0]))
        scored.sort(reverse=True)
        for delta, gene in scored[:5]:
            if delta <= 0:
                continue
            marker_rows.append([cluster, gene, f"{delta:.3f}", "n/a"])
    write_tsv(out / "markers.tsv", ["cluster", "gene", "log2FC", "pvalue"], marker_rows)
    (out / "REPORT.md").write_text(
        f"# 单细胞矩阵 QC\n\n保留 {len(keep)} 个细胞，k-means k=3，marker 行 {len(marker_rows)}。"
        "这是计数矩阵分析，不是 FASTQ。Cell Ranger 为 x86，天河 aarch64 不跑；FASTQ 单细胞后续用 STARsolo 或 alevin-fry。\n",
        encoding="utf-8",
    )
    return [
        {"id": "scrna.clusters", "path": "clusters.tsv", "kind": "table"},
        {"id": "scrna.markers", "path": "markers.tsv", "kind": "table"},
    ]


def flow(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["flow_events.tsv", "events.tsv"], "流式分析需要已导出的事件表，不解析 FCS。")
    header, rows = read_table(src)
    numeric = [i for i, name in enumerate(header) if name.lower() not in {"event", "id", "sample"}]
    points = []
    for row in rows:
        vals = [num(row[i]) for i in numeric]
        if any(math.isnan(v) for v in vals):
            continue
        points.append(vals)
    if len(points) < 9:
        raise SystemExit("事件太少，无法分群。")
    labels = kmeans(points, 3)
    channel_names = [header[i] for i in numeric]
    summary = []
    for cluster in range(3):
        members = [points[i] for i, label in enumerate(labels) if label == cluster]
        medians = []
        for dim in range(len(channel_names)):
            column = sorted(point[dim] for point in members) if members else [0.0]
            medians.append(f"{column[len(column) // 2]:.3f}")
        summary.append([cluster, len(members), *medians])
    write_tsv(out / "clusters.tsv", ["cluster", "n", *channel_names], summary)
    (out / "REPORT.md").write_text(f"# 流式事件分群\n\nk-means k=3，事件 {len(points)}。不解析 FCS。\n", encoding="utf-8")
    return [{"id": "flow.clusters", "path": "clusters.tsv", "kind": "table"}]


def immunology(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["assay.tsv", "table.tsv"], "免疫表型需要分组数值表。")
    header, rows = read_table(src)
    group_i = col(header, ["group"])
    value_i = col(header, ["value", "il2", "ifng"])
    if group_i < 0:
        group_i = 0
    if value_i < 0:
        value_i = 1 if len(header) > 1 else 0
    buckets: dict[str, list[float]] = {}
    for row in rows:
        value = num(row[value_i])
        if math.isnan(value):
            continue
        buckets.setdefault(row[group_i], []).append(value)
    names = [name for name, vals in buckets.items() if len(vals) >= 2]
    if len(names) < 2:
        raise SystemExit("至少需要两组、每组 2 个数值。")
    stat, p = welch(buckets[names[0]], buckets[names[1]])
    write_tsv(out / "assay.tsv", ["group_a", "group_b", "statistic", "pvalue"], [[names[0], names[1], f"{stat:.4g}", f"{p:.3g}"]])
    (out / "REPORT.md").write_text(f"# 免疫表型\n\nWelch {names[0]} vs {names[1]}，p={p:.3g}。\n", encoding="utf-8")
    return [{"id": "assay.welch", "path": "assay.tsv", "kind": "table"}]


def cell_comm(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["celltype_expr.tsv", "expression.tsv"], "细胞通讯需要细胞类型表达矩阵。")
    pairs_path = geneset_dir(data) / "ligand_receptor.tsv"
    if not pairs_path.is_file():
        raise SystemExit("缺少 ligand_receptor.tsv。")
    header, rows = read_table(src)
    expr = {row[0].upper(): [num(cell, 0.0) for cell in row[1:]] for row in rows}
    pheader, pairs = read_table(pairs_path)
    lig_i = col(pheader, ["ligand"])
    rec_i = col(pheader, ["receptor"])
    body = []
    for pair in pairs:
        lig, rec = pair[lig_i].upper(), pair[rec_i].upper()
        if lig not in expr or rec not in expr:
            continue
        score = mean(expr[lig]) * mean(expr[rec])
        body.append([lig, rec, f"{score:.4g}"])
    body.sort(key=lambda row: -float(row[2]))
    write_tsv(out / "lr_scores.tsv", ["ligand", "receptor", "score"], body)
    (out / "REPORT.md").write_text(f"# 配体受体\n\n配对数 {len(body)}。用平均表达乘积，不是 CellPhoneDB 置换。\n", encoding="utf-8")
    return [{"id": "cellcomm.scores", "path": "lr_scores.tsv", "kind": "table"}]


def trajectory(data: Path, out: Path) -> list[dict]:
    src = require_input(
        data,
        ["counts.tsv", "matrix.tsv", "expression.tsv", "scrna_counts.tsv"],
        "拟时序需要基因×细胞表达矩阵（counts.tsv）。没有 spliced/unspliced 时不做 RNA velocity。",
    )
    header, rows = read_table(src)
    scores = []
    for row in rows[:1]:
        pass
    # Order samples by the mean of the first genes as a simple progress axis.
    width = len(header) - 1
    totals = [0.0] * width
    for row in rows:
        for i, cell in enumerate(row[1:]):
            totals[i] += num(cell, 0.0)
    order = sorted(range(width), key=lambda i: totals[i])
    write_tsv(out / "pseudotime.tsv", ["sample", "pseudotime"], [[header[i + 1], rank] for rank, i in enumerate(order)])
    (out / "REPORT.md").write_text("# 拟时序\n\n按表达总量排序的伪时间。无剪接层，不做 velocity。\n", encoding="utf-8")
    return [{"id": "trajectory.pseudotime", "path": "pseudotime.tsv", "kind": "table"}]


def _nnls(a: list[list[float]], b: list[float], iters: int = 80) -> list[float]:
    cols = len(a[0]) if a else 0
    x = [1.0] * cols
    for _ in range(iters):
        ax = [sum(a[i][j] * x[j] for j in range(cols)) for i in range(len(b))]
        for j in range(cols):
            num = sum(a[i][j] * b[i] for i in range(len(b)))
            den = sum(a[i][j] * ax[i] for i in range(len(b))) or 1e-12
            x[j] = max(0.0, x[j] * num / den)
    return x


def bulk_bridge(data: Path, out: Path) -> list[dict]:
    """NNLS cell-type fractions. Sized for Tianhe; the Next.js process refuses large signatures."""
    signature = require_input(data, ["signature.tsv"], "反卷积需要 signature.tsv（基因 × 细胞类型）。")
    bulk = require_input(data, ["bulk.tsv"], "反卷积需要 bulk.tsv（基因 × 样本）。")
    sheader, srows = read_table(signature)
    bheader, brows = read_table(bulk)
    types = sheader[1:]
    samples = bheader[1:]
    sig = {row[0]: [num(cell, 0.0) for cell in row[1:]] for row in srows}
    bulk_map = {row[0]: [num(cell, 0.0) for cell in row[1:]] for row in brows}
    genes = [gene for gene in sig if gene in bulk_map]
    if len(genes) < 4 or not types or not samples:
        raise SystemExit("签名和 bulk 共有的基因少于 4 个。")
    matrix = [sig[gene] for gene in genes]
    body = []
    for sample_i, sample in enumerate(samples):
        vector = [bulk_map[gene][sample_i] for gene in genes]
        raw = _nnls(matrix, vector)
        total = sum(raw) or 1.0
        body.append([sample, *[f"{value / total:.4f}" for value in raw]])
    write_tsv(out / "fractions.tsv", ["sample", *types], body)
    (out / "REPORT.md").write_text(
        f"# Bulk 反卷积\n\n非负最小二乘，{len(genes)} 个共有基因，{len(types)} 种细胞类型。不是 RCTD。\n",
        encoding="utf-8",
    )
    return [{"id": "deconv.fractions", "path": "fractions.tsv", "kind": "table"}]


_CHROM = re.compile(r"^(?:chr)?(?:\d+|X|Y|M|MT)(?:[_.].*)?$", re.I)
_LOCUS = re.compile(r"^(chr[\w.]+):(\d+)(?:-(\d+))?$", re.I)


def _looks_chrom(cell: str) -> bool:
    return bool(_CHROM.match(cell)) or cell.upper().startswith("NC_")


def _fnum(parts: list[str], index: int, default: float) -> float:
    if len(parts) <= index or parts[index] in ("", "."):
        return default
    try:
        return float(parts[index])
    except ValueError:
        return default


def load_peaks(path: Path) -> list[dict]:
    peaks = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or stripped.startswith("track") or stripped.startswith("browser"):
            continue
        parts = stripped.split("\t") if "\t" in stripped else stripped.split()
        if len(parts) < 3 or not _looks_chrom(parts[0]):
            continue
        try:
            start = int(float(parts[1]))
            end = int(float(parts[2]))
        except ValueError:
            continue
        if end < start:
            continue
        name = parts[3] if len(parts) > 3 and parts[3] not in ("", ".") else f"{parts[0]}:{start}-{end}"
        score = _fnum(parts, 4, 0.0)
        peaks.append(
            {
                "chrom": parts[0],
                "start": start,
                "end": end,
                "name": name,
                "score": score,
                "signal": _fnum(parts, 6, score),
                "pvalue": "" if len(parts) <= 7 or parts[7] == "." else parts[7],
                "qvalue": "" if len(parts) <= 8 or parts[8] == "." else parts[8],
                "summit": int(_fnum(parts, 9, (end - start) / 2)),
            }
        )
    if not peaks:
        raise SystemExit("没有解析到 peak 区间。需要 narrowPeak 或至少 3 列 BED。本步骤不调用 MACS2。")
    return peaks


def _overlap_bp(a: dict, b: dict) -> int:
    if a["chrom"] != b["chrom"]:
        return 0
    return max(0, min(a["end"], b["end"]) - max(a["start"], b["start"]))


def chipseq(data: Path, out: Path) -> list[dict]:
    src = require_input(
        data,
        ["peaks.narrowPeak", "peaks.bed", "chip.narrowPeak", "peaks.broadPeak"],
        "ChIP/CUT&Tag 需要已调用的 narrowPeak 或 BED。本步骤不比对 FASTQ，也不调用 MACS2。",
    )
    peaks = load_peaks(src)
    widths = sorted(peak["end"] - peak["start"] for peak in peaks)
    median = widths[len(widths) // 2]
    write_tsv(
        out / "peaks_summary.tsv",
        ["chrom", "start", "end", "name", "width", "score", "signal", "pvalue", "qvalue", "summit"],
        [
            [
                peak["chrom"],
                peak["start"],
                peak["end"],
                peak["name"],
                peak["end"] - peak["start"],
                f"{peak['score']:.4f}",
                f"{peak['signal']:.4f}",
                peak["pvalue"],
                peak["qvalue"],
                peak["summit"],
            ]
            for peak in peaks
        ],
    )
    outputs = [{"id": "chipseq.peaks", "path": "peaks_summary.tsv", "kind": "table"}]
    control = find_input(data, ["control.narrowPeak", "input.narrowPeak", "control.bed"])
    overlap_note = "未提供对照峰集，因此没有重叠表。"
    if control is not None:
        others = load_peaks(control)
        rows = []
        overlapped = 0
        for peak in peaks:
            hit_bp = 0
            hits = 0
            best = 0.0
            for other in others:
                bp = _overlap_bp(peak, other)
                if bp <= 0:
                    continue
                hits += 1
                hit_bp += bp
                union = (peak["end"] - peak["start"]) + (other["end"] - other["start"]) - bp
                if union > 0:
                    best = max(best, bp / union)
            if hits:
                overlapped += 1
            rows.append([peak["name"], peak["chrom"], peak["start"], peak["end"], hit_bp, f"{best:.4f}", hits])
        write_tsv(out / "overlap.tsv", ["name", "chrom", "start", "end", "overlap_bp", "best_jaccard", "control_hits"], rows)
        outputs.append({"id": "chipseq.overlap", "path": "overlap.tsv", "kind": "table"})
        overlap_note = f"对照 {len(others)} 个区间，有重叠的 query peak {overlapped} 个。"
    (out / "REPORT.md").write_text(
        "\n".join(
            [
                "# ChIP-Seq / CUT&Tag",
                "",
                f"- peaks: {len(peaks)}",
                f"- median width: {median}",
                f"- {overlap_note}",
                "- engine: narrowPeak/BED summary",
                "- 不执行 MACS2 callpeak，不比对 FASTQ。",
                "",
            ]
        ),
        encoding="utf-8",
    )
    return outputs


def contrast_rows(data: Path, table_names: list[str], message: str) -> tuple[str, str, list[dict]]:
    table = require_input(data, table_names, message)
    meta = find_input(data, ["metadata.tsv", "meta.tsv"])
    if meta is None:
        raise SystemExit("缺少分组表（sample/group）。")
    header, rows = read_table(table)
    mheader, mrows = read_table(meta)
    sample_i = col(mheader, ["sample", "id"])
    group_i = col(mheader, ["group", "condition"])
    groups: dict[str, str] = {}
    for row in mrows:
        groups[row[sample_i if sample_i >= 0 else 0]] = row[group_i if group_i >= 0 else 1]
    by_group: dict[str, list[int]] = {}
    for i, name in enumerate(header[1:]):
        group = groups.get(name, "")
        if not group:
            continue
        by_group.setdefault(group, []).append(i + 1)
    present = [g for g in by_group if len(by_group[g]) >= 2]
    if len(present) < 2:
        raise SystemExit("分组后每组至少需要 2 个样本。")
    a_name, b_name = present[0], present[1]
    body = []
    pvalues = []
    for row in rows:
        a = [num(row[i]) for i in by_group[a_name]]
        b = [num(row[i]) for i in by_group[b_name]]
        a = [v for v in a if not math.isnan(v)]
        b = [v for v in b if not math.isnan(v)]
        if len(a) < 2 or len(b) < 2:
            continue
        stat, p = welch(a, b)
        pvalues.append(p)
        body.append(
            {
                "id": row[0],
                "mean_a": mean(a),
                "mean_b": mean(b),
                "delta": mean(b) - mean(a),
                "statistic": stat,
                "p": p,
            }
        )
    if not body:
        raise SystemExit("没有可比较的行。")
    qvalues = benjamini(pvalues)
    for row, q in zip(body, qvalues):
        row["padj"] = q
    return a_name, b_name, body


def _write_contrast(path: Path, a_name: str, b_name: str, rows: list[dict], with_delta: bool) -> None:
    header = ["id", a_name, b_name, "delta", "statistic", "pvalue", "padj"] if with_delta else ["id", a_name, b_name, "statistic", "pvalue", "padj"]
    body = []
    for row in rows:
        cells = [row["id"], f"{row['mean_a']:.4f}", f"{row['mean_b']:.4f}"]
        if with_delta:
            cells.append(f"{row['delta']:.4f}")
        cells.extend([f"{row['statistic']:.4f}", f"{row['p']:.3g}", f"{row['padj']:.3g}"])
        body.append(cells)
    write_tsv(path, header, body)


def atac(data: Path, out: Path) -> list[dict]:
    a_name, b_name, rows = contrast_rows(
        data,
        ["accessibility.tsv", "atac_counts.tsv", "counts.tsv"],
        "ATAC 差异可及性需要 peak × 样本计数矩阵和 metadata.tsv。本步骤不调用 MACS2。",
    )
    _write_contrast(out / "accessibility_deg.tsv", a_name, b_name, rows, False)
    sig = sum(1 for row in rows if row["padj"] < 0.05)
    (out / "REPORT.md").write_text(
        "\n".join(
            [
                "# ATAC-Seq (bulk)",
                "",
                f"- groups: {b_name} vs {a_name}",
                f"- peaks: {len(rows)}",
                f"- padj<0.05: {sig}",
                "- engine: Welch + BH on peak counts",
                "- 不执行 MACS2 callpeak，不比对 BAM/FASTQ。",
                "",
            ]
        ),
        encoding="utf-8",
    )
    return [{"id": "atac.accessibility", "path": "accessibility_deg.tsv", "kind": "table"}]


def mirna(data: Path, out: Path) -> list[dict]:
    a_name, b_name, rows = contrast_rows(
        data,
        ["mirna.tsv", "mirna_counts.tsv", "counts.tsv"],
        "miRNA 差异分析需要 miRNA × 样本计数矩阵和 metadata.tsv。本步骤不做短读比对。",
    )
    _write_contrast(out / "mirna_deg.tsv", a_name, b_name, rows, False)
    sig = sum(1 for row in rows if row["padj"] < 0.05)
    (out / "REPORT.md").write_text(
        "\n".join(
            [
                "# 小 RNA / miRNA-Seq",
                "",
                f"- groups: {b_name} vs {a_name}",
                f"- features: {len(rows)}",
                f"- padj<0.05: {sig}",
                "- engine: Welch + BH on miRNA counts",
                "- 不做短读比对或接头切除。",
                "",
            ]
        ),
        encoding="utf-8",
    )
    return [{"id": "mirna.deg", "path": "mirna_deg.tsv", "kind": "table"}]


def _locus(feature_id: str):
    match = _LOCUS.match(feature_id)
    if not match:
        return None
    start = int(match.group(2))
    end = int(match.group(3) or start + 1)
    return match.group(1), start, end


def methylation(data: Path, out: Path) -> list[dict]:
    table = require_input(
        data,
        ["beta.tsv", "methylation.tsv", "cpg_beta.tsv"],
        "甲基化分析需要 CpG × 样本的 beta 矩阵（0–1）和 metadata.tsv。本步骤不跑 Bismark。",
    )
    header, raw_rows = read_table(table)
    for raw in raw_rows:
        for cell in raw[1 : len(header)]:
            value = num(cell)
            if math.isnan(value):
                continue
            if value < 0 or value > 1:
                raise SystemExit("甲基化输入需要 0–1 的 beta 值。本步骤不跑 Bismark，也不接受 counts。")
    a_name, b_name, rows = contrast_rows(
        data,
        ["beta.tsv", "methylation.tsv", "cpg_beta.tsv"],
        "甲基化分析需要 CpG × 样本的 beta 矩阵（0–1）和 metadata.tsv。本步骤不跑 Bismark。",
    )
    _write_contrast(out / "cpg_diff.tsv", a_name, b_name, rows, True)
    hits = []
    for row in rows:
        loc = _locus(row["id"])
        if loc and row["padj"] < 0.05 and abs(row["delta"]) >= 0.2:
            hits.append((loc, row))
    hits.sort(key=lambda item: (item[0][0], item[0][1]))
    regions: list[dict] = []
    for loc, row in hits:
        chrom, start, end = loc
        if regions and regions[-1]["chrom"] == chrom and start - regions[-1]["end"] <= 500:
            regions[-1]["end"] = max(regions[-1]["end"], end)
            regions[-1]["deltas"].append(row["delta"])
            regions[-1]["ids"].append(row["id"])
        else:
            regions.append({"chrom": chrom, "start": start, "end": end, "deltas": [row["delta"]], "ids": [row["id"]]})
    write_tsv(
        out / "dmr.tsv",
        ["chrom", "start", "end", "n_cpg", "mean_delta", "ids"],
        [
            [
                region["chrom"],
                region["start"],
                region["end"],
                len(region["ids"]),
                f"{sum(region['deltas']) / len(region['deltas']):.4f}",
                ",".join(region["ids"]),
            ]
            for region in regions
        ],
    )
    (out / "REPORT.md").write_text(
        "\n".join(
            [
                "# RRBS/WGBS",
                "",
                f"- groups: {b_name} vs {a_name}",
                f"- cpg: {len(rows)}",
                f"- |delta|>=0.2 and padj<0.05: {len(hits)}",
                f"- regions: {len(regions)}",
                "- engine: Welch + BH on beta, merge within 500 bp",
                "- 不跑 Bismark，没有 M-value 或覆盖度过滤。",
                "",
            ]
        ),
        encoding="utf-8",
    )
    return [
        {"id": "methylation.cpg", "path": "cpg_diff.tsv", "kind": "table"},
        {"id": "methylation.dmr", "path": "dmr.tsv", "kind": "table"},
    ]


def plot_pro(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["deg.tsv", "table.tsv"], "图版需要差异表。")
    header, rows = read_table(src)
    gene_i = col(header, ["gene"])
    fc_i = col(header, ["log2fc"])
    padj_i = col(header, ["padj", "pvalue"])
    points = []
    for row in rows:
        fc = num(row[fc_i], 0.0) if fc_i >= 0 else 0.0
        p = num(row[padj_i], 1.0) if padj_i >= 0 else 1.0
        points.append((row[gene_i] if gene_i >= 0 else "", fc, p))
    width, height = 640, 420
    circles = []
    for gene, fc, p in points[:80]:
        x = 320 + max(-4, min(4, fc)) * 60
        y = 380 - min(20, -math.log10(max(p, 1e-300))) * 16
        color = "#c0392b" if fc > 1 and p < 0.05 else "#2980b9" if fc < -1 and p < 0.05 else "#95a5a6"
        circles.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="3" fill="{color}"/>')
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}">'
        f'<rect width="100%" height="100%" fill="white"/>'
        f'<text x="20" y="28" font-family="sans-serif" font-size="16">volcano</text>'
        + "".join(circles)
        + "</svg>\n"
    )
    (out / "volcano.svg").write_text(svg, encoding="utf-8")
    (out / "REPORT.md").write_text(f"# 图版\n\n火山图 {len(points)} 个基因。生产机只取回 SVG，不在 2G 机器上重算。\n", encoding="utf-8")
    return [{"id": "plot.volcano", "path": "volcano.svg", "kind": "figure"}]


RUNNERS = {
    "enrichment-v1": enrichment,
    "plot-pro-v1": plot_pro,
    "proteomics-v1": proteomics,
    "multiomics-grn-v1": grn,
    "enzyme-kinetics-v1": kinetics,
    "glycoengineering-v1": glyco,
    "molbio-clone-v1": molbio,
    "scrna-seq-v1": scrna,
    "trajectory-v1": trajectory,
    "cell-comm-v1": cell_comm,
    "flow-cyto-v1": flow,
    "immunology-assay-v1": immunology,
    "bulk-bridge-v1": bulk_bridge,
    "chipseq-v1": chipseq,
    "atac-bulk-v1": atac,
    "mirna-seq-v1": mirna,
    "methylation-v1": methylation,
}


def pipeline_id(data: Path, explicit: str) -> str:
    if explicit:
        return explicit
    task = data / "code" / "task.json"
    if task.is_file():
        payload = json.loads(task.read_text(encoding="utf-8"))
        if isinstance(payload, dict) and payload.get("pipelineId"):
            return str(payload["pipelineId"])
    env = os.environ.get("ZS_PIPELINE_ID", "")
    if env:
        return env
    raise SystemExit("缺少 pipeline id（code/task.json 或 ZS_PIPELINE_ID）。")


def main(argv: list[str]) -> int:
    data = Path(os.environ.get("ZS_SCRATCH_DIR") or os.environ.get("DATA_DIR") or "")
    pipeline = os.environ.get("ZS_PIPELINE_ID", "")
    args = argv[1:]
    i = 0
    while i < len(args):
        if args[i] == "--data-dir" and i + 1 < len(args):
            data = Path(args[i + 1])
            i += 2
            continue
        if args[i] == "--pipeline" and i + 1 < len(args):
            pipeline = args[i + 1]
            i += 2
            continue
        raise SystemExit(f"未知参数 {args[i]}")
    if not str(data):
        raise SystemExit("需要 --data-dir 或 ZS_SCRATCH_DIR")
    out = data / "out"
    out.mkdir(parents=True, exist_ok=True)
    chosen = pipeline_id(data, pipeline)
    runner = RUNNERS.get(chosen)
    if runner is None:
        raise SystemExit(f"{chosen} 没有天河分析脚本。生产环境不会返回占位结果。")
    outputs = runner(data, out)
    manifest = {
        "pipelineId": chosen,
        "runner": "tianhe-yh",
        "python": sys.version.split()[0],
        "scipy": _scipy_hypergeom is not None,
        "outputs": outputs,
    }
    (out / "outputs.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    lines = ["id\tpath\tkind\tbytes"]
    for item in outputs:
        path = out / item["path"]
        lines.append(f"{item['id']}\t{item['path']}\t{item['kind']}\t{path.stat().st_size if path.is_file() else 0}")
    (out / "MANIFEST.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"pipeline={chosen} outputs={len(outputs)} scipy={_scipy_hypergeom is not None}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main(sys.argv))
    except BrokenPipeError:
        raise SystemExit(0)
