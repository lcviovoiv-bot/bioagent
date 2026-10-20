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
CpGs. perturb-seq-v1 contrasts each guide with non-targeting. spatial-deconv-v1
projects spot expression onto a signature with the same NNLS used by bulk-bridge.
cancer-cnv-v1 classifies an existing segment table. enhancer-gene-v1 links
intervals by genomic distance. chromatin-state-v1 labels the strongest histone
column. infercnv-v1 smooths an expression matrix along a locus table. hic-v1
summarizes an exported contact or TAD table. scatac-multiome-v1 summarizes a
peak-by-cell count table. longread-v1 summarizes an existing BAM, PAF, or SV
table and refuses de novo assembly. gwas-v1 scores an existing
summary-statistics table and does not call genotypes. None of them call MACS2,
Bismark, RCTD, SPOTlight, ASCAT, NMF, ABC, ChromHMM, inferCNV, Juicer, Cell Ranger,
Flye, or PLINK. wgs-v1 and wes-v1 summarize an already-called VCF. FASTQ or BAM
continues through BWA-MEM (or BWA-MEM2), samtools, and GATK; bcftools is only
the germline fallback when GATK is absent and was not named. Missing tools or
references exit instead of writing a placeholder report.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import random
import re
import shlex
import shutil
import struct
import subprocess
import sys
import zlib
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


def _betacf(a: float, b: float, x: float) -> float:
    """Continued fraction for the incomplete beta function (modified Lentz)."""
    tiny = 1e-300
    qab, qap, qam = a + b, a + 1.0, a - 1.0
    c = 1.0
    d = 1.0 - qab * x / qap
    d = 1.0 / (d if abs(d) > tiny else tiny)
    h = d
    for m in range(1, 400):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1.0 + aa * d
        d = 1.0 / (d if abs(d) > tiny else tiny)
        c = 1.0 + aa / c
        c = c if abs(c) > tiny else tiny
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1.0 + aa * d
        d = 1.0 / (d if abs(d) > tiny else tiny)
        c = 1.0 + aa / c
        c = c if abs(c) > tiny else tiny
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < 1e-15:
            break
    return h


def _reg_inc_beta(a: float, b: float, x: float) -> float:
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0
    log_front = math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x) + b * math.log1p(-x)
    front = math.exp(log_front)
    if x < (a + 1.0) / (a + b + 2.0):
        return front * _betacf(a, b, x) / a
    return 1.0 - front * _betacf(b, a, 1.0 - x) / b


def student_two_sided_p(t: float, df: float) -> float:
    """Exact two-sided tail of Student's t, so p does not depend on scipy being installed."""
    if math.isnan(t) or df <= 0:
        return 1.0
    if math.isinf(t):
        return 0.0
    return min(1.0, _reg_inc_beta(df / 2.0, 0.5, df / (df + t * t)))


def welch(a: list[float], b: list[float]) -> tuple[float, float]:
    if _scipy_ttest is not None and len(a) > 1 and len(b) > 1:
        stat, p = _scipy_ttest(a, b, equal_var=False)
        return float(stat), float(p)
    if len(a) < 2 or len(b) < 2:
        return 0.0, 1.0
    va, vb = variance(a), variance(b)
    sa, sb = va / len(a), vb / len(b)
    se = math.sqrt(sa + sb)
    if not se or math.isnan(se) or se == 0:
        return 0.0, 1.0
    t = (mean(a) - mean(b)) / se
    # Welch-Satterthwaite degrees of freedom, then the exact t tail. The old fallback used the
    # normal tail, which at 4 vs 4 samples turned p = 6e-4 into p = 5e-11.
    denom = (sa * sa) / (len(a) - 1) + (sb * sb) / (len(b) - 1)
    df = (sa + sb) ** 2 / denom if denom > 0 else float(len(a) + len(b) - 2)
    return t, student_two_sided_p(t, df)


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
    if sibling.is_dir():
        return sibling
    repo = Path(__file__).resolve().parents[2] / "data" / "genesets"
    if repo.is_dir():
        return repo
    return sibling


def requested_field(data: Path, env_name: str, keys: list[str]) -> str:
    env = os.environ.get(env_name, "").strip().lower()
    if env:
        return env
    task = data / "code" / "task.json"
    if not task.is_file():
        return ""
    try:
        payload = json.loads(task.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return ""
    if not isinstance(payload, dict):
        return ""
    for key in keys:
        value = payload.get(key)
        if value:
            return str(value).strip().lower()
    return ""


def requested_method(data: Path) -> str:
    return requested_field(data, "ZS_METHOD", ["method", "tool"])


# Methods this script actually runs. Anything else on these SKUs is a missing tool.
ALLOWED_METHODS = {
    "sc-annotation-v1": {"", "marker", "markers"},
    "sc-batch-v1": {"", "location", "combat-location"},
    "spatial-tx-v1": {"", "qc", "moran"},
    "spatial-neighbors-v1": {"", "knn"},
    "spatial-stats-v1": {"", "moran", "geary"},
    "spatial-domains-v1": {"", "kmeans"},
    "spatial-comm-v1": {"", "lr", "ligand-receptor"},
    "spatial-deconv-v1": {"", "nnls", "signature", "projection", "deconv", "mapping"},
    "cancer-cnv-v1": {"", "segments", "log2"},
    "enhancer-gene-v1": {"", "proximity", "distance"},
    "chromatin-state-v1": {"", "argmax"},
    "infercnv-v1": {"", "smooth", "cnv-smooth"},
    "hic-v1": {"", "summary", "diff"},
    "scatac-multiome-v1": {"", "table", "counts"},
    "longread-v1": {"", "summary", "paf", "bam", "sv"},
    "gwas-v1": {"", "sumstats", "summary", "table"},
    "wgs-v1": {
        "", "vcf", "summary", "qc",
        "bwa", "bwa-mem", "bwamem", "bwa_mem",
        "bwa-mem2", "bwamem2", "bwa_mem2",
        "gatk", "haplotypecaller", "gatk-haplotypecaller", "gatk_haplotypecaller",
        "mutect", "mutect2", "bcftools", "samtools",
    },
    "wes-v1": {
        "", "vcf", "summary", "qc",
        "bwa", "bwa-mem", "bwamem", "bwa_mem",
        "bwa-mem2", "bwamem2", "bwa_mem2",
        "gatk", "haplotypecaller", "gatk-haplotypecaller", "gatk_haplotypecaller",
        "mutect", "mutect2", "bcftools", "samtools",
    },
}

# Named callers this script does not run. BWA, samtools, GATK, and bcftools are allowed.
_UNWIRED_VARIANT_CALLERS = {
    "deepvariant": "DeepVariant 未接入。",
    "strelka": "Strelka 未接入。",
    "freebayes": "FreeBayes 未接入。",
    "sentieon": "Sentieon 未接入。",
    "dragen": "DRAGEN 未接入。",
    "clair3": "Clair3 未接入。",
}

BLOCKED_METHODS = {
    "sc-annotation-v1": {
        "celltypist": "CellTypist 未安装，且不会联网 download_models。",
        "singler": "SingleR 需要 sc-r，本脚本不调用 R。",
        "azimuth": "Azimuth 需要 sc-r，本脚本不调用 R。",
        "scpred": "scPred 需要 sc-r，本脚本不调用 R。",
    },
    "sc-batch-v1": {
        "harmony": "harmonypy 未安装。",
        "scvi": "scvi-tools 未安装。",
        "scanorama": "scanorama 未安装。",
    },
    "spatial-tx-v1": {
        "spaceranger": "Space Ranger 为 x86，天河 aarch64 不跑。",
        "scanpy": "scanpy 不是本 SKU 的入口。",
        "squidpy": "squidpy 未安装。",
    },
    "spatial-neighbors-v1": {
        "squidpy": "squidpy 未安装。",
        "scanpy": "scanpy 不是本 SKU 的入口。",
    },
    "spatial-stats-v1": {"squidpy": "squidpy 未安装。"},
    "spatial-domains-v1": {
        "spagcn": "SpaGCN 未安装。",
        "scanpy": "scanpy 不是本 SKU 的入口。",
    },
    "spatial-comm-v1": {
        "commot": "COMMOT 未安装。",
        "squidpy": "squidpy 未安装。",
    },
    "spatial-deconv-v1": {
        "rctd": "RCTD 需要 spatial-r，本步骤不调用 R。",
        "spotlight": "SPOTlight 需要 spatial-r，本步骤不调用 R。",
        "cell2location": "cell2location 未安装。",
        "tangram": "Tangram 未安装。",
        "spacexr": "spacexr 需要 spatial-r，本步骤不调用 R。",
    },
    "cancer-cnv-v1": {
        "ascat": "ASCAT 未安装，本步骤不估计纯度或倍性。",
        "absolute": "ABSOLUTE 未安装。",
        "facets": "FACETS 未安装。",
        "purecn": "PureCN 未安装。",
        "gistic": "GISTIC 未安装。",
        "nmf": "NMF 不在本步骤。",
    },
    "enhancer-gene-v1": {
        "abc": "ABC / Activity-by-Contact 未安装。",
        "activity-by-contact": "ABC / Activity-by-Contact 未安装。",
        "cicero": "Cicero 未安装。",
    },
    "chromatin-state-v1": {
        "chromhmm": "不是 ChromHMM。",
        "segway": "Segway 未安装。",
        "hmm": "不训练隐马尔可夫模型。",
    },
    "infercnv-v1": {
        "infercnv": "inferCNV 是 R 包，本脚本不调用 R。",
        "infercnvpy": "infercnvpy 未安装。",
        "r": "本脚本不调用 R。",
        "hmm": "不跑 inferCNV 的 HMM。",
    },
    "hic-v1": {
        "fastq": "不接收原始 FASTQ。",
        "juicer": "Juicer 未安装，本步骤不从 FASTQ 建矩阵。",
        "hicpro": "HiC-Pro 未安装。",
        "hic-pro": "HiC-Pro 未安装。",
        "distiller": "distiller 未安装。",
    },
    "scatac-multiome-v1": {
        "cellranger": "Cell Ranger ARC 是 x86，天河不跑。",
        "cellranger-arc": "Cell Ranger ARC 是 x86，天河不跑。",
        "arc": "Cell Ranger ARC 未安装。",
        "macs2": "不在单细胞峰上调用 MACS2。",
        "signac": "Signac 需要 R，本脚本不调用 R。",
        "fragments": "不解析 fragments 文件。",
    },
    "longread-v1": {
        "flye": "Flye 未接通。",
        "canu": "Canu 未接通。",
        "hifiasm": "hifiasm 未接通。",
        "raven": "Raven 未接通。",
        "wtdbg2": "wtdbg2 未接通。",
        "shasta": "Shasta 未接通。",
        "nextdenovo": "NextDenovo 未接通。",
        "assembly": "de novo 组装未接通。",
        "denovo": "de novo 组装未接通。",
        "de-novo": "de novo 组装未接通。",
        "sniffles": "Sniffles 未接通。这里只汇总已有 SV 表，不从 BAM 呼叫结构变异。",
        "cutesv": "cuteSV 未接通。",
        "svim": "SVIM 未接通。",
        "pbsv": "pbsv 未接通。",
        "nanovar": "NanoVar 未接通。",
    },
    "gwas-v1": {
        "plink": "PLINK 未接通。",
        "plink2": "PLINK 2 未接通。",
        "regenie": "REGENIE 未接通。",
        "saige": "SAIGE 未接通。",
        "bolt": "BOLT-LMM 未接通。",
        "bolt-lmm": "BOLT-LMM 未接通。",
        "bolt_lmm": "BOLT-LMM 未接通。",
        "gcta": "GCTA 未接通。",
        "fastgwa": "fastGWA 未接通。",
        "gemma": "GEMMA 未接通。",
    },
    "wgs-v1": _UNWIRED_VARIANT_CALLERS,
    "wes-v1": _UNWIRED_VARIANT_CALLERS,
}


def refuse_missing_tool(pipeline: str, data: Path) -> None:
    method = requested_method(data)
    if not method:
        return
    allowed = ALLOWED_METHODS.get(pipeline)
    blocked = BLOCKED_METHODS.get(pipeline, {})
    if method in blocked or (allowed is not None and method not in allowed):
        reason = blocked.get(method, "该工具不在天河分析脚本中。")
        raise SystemExit(f"{pipeline} 请求了 {method}，但工具缺失。{reason}作业失败，不返回占位结果。")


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


# The seed the plan shows the customer. kmeans used to hard-code 1, so the
# displayed seed was not the one that ran. main() sets this from the job.
PLAN_SEED: int | None = None
FALLBACK_SEED = 1


def resolve_plan_seed(data: Path) -> int | None:
    """Plan seed from ZS_SEED, then code/task.json, then code/seed.txt."""
    raw = os.environ.get("ZS_SEED", "").strip()
    if not raw:
        task = data / "code" / "task.json"
        if task.is_file():
            try:
                payload = json.loads(task.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                payload = None
            if isinstance(payload, dict) and payload.get("seed") not in (None, ""):
                raw = str(payload["seed"]).strip()
    if not raw:
        seed_file = data / "code" / "seed.txt"
        raw = seed_file.read_text(encoding="utf-8").strip() if seed_file.is_file() else ""
    try:
        return int(raw)
    except ValueError:
        return None


def kmeans(points: list[list[float]], k: int, seed: int | None = None) -> list[int]:
    if seed is None:
        seed = PLAN_SEED if PLAN_SEED is not None else FALLBACK_SEED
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


def read_count_matrix(path: Path) -> tuple[list[str], list[str], list[list[float]]]:
    header, rows = read_table(path)
    cols = header[1:]
    genes: list[str] = []
    matrix: list[list[float]] = []
    for row in rows:
        if not row[0].strip():
            continue
        genes.append(row[0])
        matrix.append([num(cell, 0.0) for cell in row[1 : len(cols) + 1]])
    if len(genes) < 2 or len(cols) < 2:
        raise SystemExit(f"矩阵太小：{path.name}")
    return genes, cols, matrix


def load_markers(data: Path) -> dict[str, list[str]]:
    path = geneset_dir(data) / "celltype_markers.tsv"
    if not path.is_file():
        raise SystemExit("缺少 celltype_markers.tsv。不会调用 CellTypist，也不会返回占位标签。")
    header, rows = read_table(path)
    type_i = col(header, ["celltype", "type", "label"])
    gene_i = col(header, ["gene", "marker"])
    if type_i < 0 or gene_i < 0:
        raise SystemExit("celltype_markers.tsv 需要 celltype 与 gene 列。")
    markers: dict[str, list[str]] = {}
    for row in rows:
        if not row[type_i].strip() or not row[gene_i].strip():
            continue
        markers.setdefault(row[type_i], []).append(row[gene_i].upper())
    if not markers:
        raise SystemExit("marker 表是空的。")
    return markers


def sc_annotation(data: Path, out: Path) -> list[dict]:
    src = require_input(
        data,
        ["counts.tsv", "matrix.tsv", "scrna_counts.tsv"],
        "单细胞注释需要基因×细胞计数矩阵。CellTypist / SingleR 不在本 SKU。",
    )
    markers = load_markers(data)
    genes, cells, matrix = read_count_matrix(src)
    if len(cells) < 4:
        raise SystemExit("细胞少于 4 个，无法注释。")
    ncount = [sum(matrix[i][j] for i in range(len(matrix))) for j in range(len(cells))]
    med = sorted(ncount)[len(ncount) // 2] or 1.0
    gene_at = {gene.upper(): i for i, gene in enumerate(genes)}
    used = {ctype: [gene for gene in mgenes if gene in gene_at] for ctype, mgenes in markers.items()}
    used = {ctype: mgenes for ctype, mgenes in used.items() if mgenes}
    if not used:
        raise SystemExit("marker 基因在矩阵中一个都没有。")
    body = []
    for j, cell in enumerate(cells):
        lib = ncount[j] or 1.0
        scores = []
        for ctype, mgenes in used.items():
            vals = [math.log1p(matrix[gene_at[gene]][j] / lib * med) for gene in mgenes]
            scores.append((mean(vals), ctype))
        scores.sort(key=lambda item: (-item[0], item[1]))
        best = scores[0]
        second = scores[1][0] if len(scores) > 1 else 0.0
        body.append([cell, best[1], f"{best[0]:.4f}", f"{best[0] - second:.4f}"])
    write_tsv(out / "labels.tsv", ["cell", "celltype", "score", "margin"], body)
    (out / "REPORT.md").write_text(
        f"# 单细胞 marker 注释\n\n细胞 {len(body)}。离线 marker 均值，不是 CellTypist / SingleR。\n",
        encoding="utf-8",
    )
    return [{"id": "annotation.labels", "path": "labels.tsv", "kind": "table"}]


def sc_batch(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["counts.tsv", "matrix.tsv"], "批次校正需要基因×细胞计数矩阵。")
    meta = require_input(data, ["metadata.tsv", "meta.tsv"], "批次校正需要带 batch 列的 metadata。Harmony / scVI 未安装。")
    genes, cells, matrix = read_count_matrix(src)
    header, rows = read_table(meta)
    id_i = col(header, ["cell", "barcode", "sample", "spot"])
    batch_i = col(header, ["batch"])
    if id_i < 0 or batch_i < 0:
        raise SystemExit("metadata 需要细胞 id 与 batch 列。缺 batch 列时失败，不会假装已经做过 Harmony。")
    batch_of = {row[id_i]: row[batch_i] for row in rows if row[id_i].strip()}
    keep = [j for j, cell in enumerate(cells) if batch_of.get(cell)]
    batches: dict[str, list[int]] = {}
    for j in keep:
        batches.setdefault(batch_of[cells[j]], []).append(j)
    if len(batches) < 2 or any(len(members) < 2 for members in batches.values()):
        raise SystemExit("至少需要两个批次，且每个批次至少 2 个细胞。")
    names = list(batches)
    effect = []
    corrected = []
    for gi, gene in enumerate(genes):
        values = [math.log1p(value) for value in matrix[gi]]
        global_mean = mean([values[j] for j in keep])
        batch_mean = {name: mean([values[j] for j in members]) for name, members in batches.items()}
        before = abs(batch_mean[names[0]] - batch_mean[names[1]])
        row = []
        corrected_vals = []
        for j, cell in enumerate(cells):
            batch = batch_of.get(cell)
            if batch not in batch_mean:
                row.append(f"{values[j]:.4f}")
                corrected_vals.append(values[j])
            else:
                value = values[j] - batch_mean[batch] + global_mean
                row.append(f"{value:.4f}")
                corrected_vals.append(value)
        after = abs(mean([corrected_vals[j] for j in batches[names[0]]]) - mean([corrected_vals[j] for j in batches[names[1]]]))
        effect.append([gene, f"{before:.6f}", f"{after:.6f}"])
        corrected.append([gene, *row])
    write_tsv(out / "batch_effect.tsv", ["gene", "delta_before", "delta_after"], effect)
    write_tsv(out / "corrected.tsv", ["gene", *cells], corrected)
    (out / "REPORT.md").write_text(
        f"# 批次位置校正\n\n批次 {', '.join(names)}。不是 Harmony / scVI。\n",
        encoding="utf-8",
    )
    return [
        {"id": "batch.effect", "path": "batch_effect.tsv", "kind": "table"},
        {"id": "batch.corrected", "path": "corrected.tsv", "kind": "table"},
    ]


def read_spots(text_path: Path) -> dict[str, tuple[float, float]]:
    header, rows = read_table(text_path)
    id_i = col(header, ["spot", "barcode", "cell"])
    x_i = col(header, ["x", "array_col", "x_coord"])
    y_i = col(header, ["y", "array_row", "y_coord"])
    if x_i < 0 or y_i < 0:
        raise SystemExit("坐标表需要 x 与 y 列。不会用样本序号伪造坐标。")
    if id_i < 0:
        id_i = 0
    coords: dict[str, tuple[float, float]] = {}
    for row in rows:
        x, y = num(row[x_i]), num(row[y_i])
        if not row[id_i].strip() or math.isnan(x) or math.isnan(y):
            continue
        coords[row[id_i]] = (x, y)
    return coords


def require_coords(data: Path) -> dict[str, tuple[float, float]]:
    src = require_input(
        data,
        ["coords.tsv", "coordinates.tsv", "positions.tsv", "spatial.tsv"],
        "空间分析需要坐标表（spot, x, y）。缺文件时失败，不会用样本序号伪造坐标。",
    )
    coords = read_spots(src)
    if len(coords) < 4:
        raise SystemExit(f"有效坐标只有 {len(coords)} 个，至少需要 4 个。")
    return coords


def align_spots(
    cols: list[str], matrix: list[list[float]], coords: dict[str, tuple[float, float]]
) -> tuple[list[str], list[list[float]], list[tuple[float, float]]]:
    keep = [i for i, name in enumerate(cols) if name in coords]
    if len(keep) < 4:
        raise SystemExit(f"坐标与表达矩阵匹配到的点只有 {len(keep)} 个，至少需要 4 个。")
    ids = [cols[i] for i in keep]
    sub = [[row[i] for i in keep] for row in matrix]
    points = [coords[name] for name in ids]
    return ids, sub, points


def knn_edges(points: list[tuple[float, float]], k: int = 4) -> list[tuple[int, int, float]]:
    kk = min(k, len(points) - 1)
    if kk < 1:
        raise SystemExit("点太少，无法建邻域。")
    edges = []
    for i, origin in enumerate(points):
        ranked = []
        for j, other in enumerate(points):
            if i == j:
                continue
            ranked.append((math.hypot(origin[0] - other[0], origin[1] - other[1]), j))
        ranked.sort()
        for dist, j in ranked[:kk]:
            edges.append((i, j, dist))
    return edges


def moran_i(values: list[float], edges: list[tuple[int, int, float]]) -> float:
    n = len(values)
    mu = mean(values)
    den = sum((value - mu) ** 2 for value in values)
    if den == 0 or not edges:
        return 0.0
    num = sum((values[i] - mu) * (values[j] - mu) for i, j, _dist in edges)
    return (n / len(edges)) * num / den


def geary_c(values: list[float], edges: list[tuple[int, int, float]]) -> float:
    n = len(values)
    mu = mean(values)
    den = sum((value - mu) ** 2 for value in values)
    if den == 0 or not edges:
        return 0.0
    num = sum((values[i] - values[j]) ** 2 for i, j, _dist in edges)
    return ((n - 1) / (2 * len(edges))) * num / den


def spatial_tx(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["counts.tsv", "matrix.tsv", "expression.tsv"], "空间转录组需要基因×spot 矩阵和坐标。")
    genes, cols, matrix = read_count_matrix(src)
    ids, sub, points = align_spots(cols, matrix, require_coords(data))
    edges = knn_edges(points, 4)
    qc = []
    for j, spot in enumerate(ids):
        ncount = sum(sub[i][j] for i in range(len(sub)))
        nfeature = sum(1 for i in range(len(sub)) if sub[i][j] > 0)
        qc.append([spot, points[j][0], points[j][1], f"{ncount:.0f}", nfeature])
    scored = []
    for gi, gene in enumerate(genes):
        values = [math.log1p(sub[gi][j]) for j in range(len(ids))]
        scored.append((abs(moran_i(values, edges)), gene, moran_i(values, edges), geary_c(values, edges)))
    scored.sort(reverse=True)
    write_tsv(out / "spot_qc.tsv", ["spot", "x", "y", "nCount", "nFeature"], qc)
    write_tsv(
        out / "spatial_genes.tsv",
        ["gene", "moran_i", "geary_c"],
        [[gene, f"{moran:.4f}", f"{geary:.4f}"] for _abs, gene, moran, geary in scored],
    )
    (out / "REPORT.md").write_text(
        f"# 空间转录组\n\nspot {len(ids)}，kNN 边 {len(edges)}。不是 Space Ranger。\n",
        encoding="utf-8",
    )
    return [
        {"id": "spatial.qc", "path": "spot_qc.tsv", "kind": "table"},
        {"id": "spatial.genes", "path": "spatial_genes.tsv", "kind": "table"},
    ]


def spatial_neighbors(data: Path, out: Path) -> list[dict]:
    coords = require_coords(data)
    ids = list(coords)
    points = [coords[spot] for spot in ids]
    edges = knn_edges(points, 4)
    body = [[ids[i], ids[j], "knn", f"{dist:.4f}"] for i, j, dist in edges]
    write_tsv(out / "edges.tsv", ["spot", "neighbor", "edge_type", "distance"], body)
    (out / "REPORT.md").write_text(f"# 空间邻域\n\n点 {len(ids)}，有向边 {len(edges)}。不是 Squidpy。\n", encoding="utf-8")
    return [{"id": "spatial.edges", "path": "edges.tsv", "kind": "table"}]


def spatial_stats(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["counts.tsv", "matrix.tsv", "expression.tsv"], "空间统计需要表达矩阵和坐标。")
    genes, cols, matrix = read_count_matrix(src)
    ids, sub, points = align_spots(cols, matrix, require_coords(data))
    edges = knn_edges(points, 4)
    body = []
    for gi, gene in enumerate(genes):
        values = [math.log1p(sub[gi][j]) for j in range(len(ids))]
        body.append([gene, f"{moran_i(values, edges):.4f}", f"{geary_c(values, edges):.4f}"])
    write_tsv(out / "spatial_autocorr.tsv", ["gene", "moran_i", "geary_c"], body)
    (out / "REPORT.md").write_text(f"# 空间自相关\n\n基因 {len(body)}。不是 Squidpy 置换检验。\n", encoding="utf-8")
    return [{"id": "spatial.autocorr", "path": "spatial_autocorr.tsv", "kind": "table"}]


def spatial_domains(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["counts.tsv", "matrix.tsv", "expression.tsv"], "空间结构域需要表达矩阵和坐标。")
    _genes, cols, matrix = read_count_matrix(src)
    ids, sub, points = align_spots(cols, matrix, require_coords(data))
    features = [[math.log1p(sub[gi][j]) for gi in range(len(sub))] for j in range(len(ids))]
    labels = kmeans(features, 2)
    groups: dict[int, list[float]] = {}
    for i, label in enumerate(labels):
        groups.setdefault(label, []).append(points[i][0])
    order = sorted(groups, key=lambda label: mean(groups[label]))
    rename = {label: f"domain_{i}" for i, label in enumerate(order)}
    body = [[ids[i], rename[labels[i]], points[i][0], points[i][1]] for i in range(len(ids))]
    write_tsv(out / "domains.tsv", ["spot", "domain", "x", "y"], body)
    (out / "REPORT.md").write_text("# 空间结构域\n\nk-means k=2，按平均 x 命名。不是 SpaGCN。\n", encoding="utf-8")
    return [{"id": "spatial.domains", "path": "domains.tsv", "kind": "table"}]


def spatial_comm(data: Path, out: Path) -> list[dict]:
    src = require_input(data, ["counts.tsv", "matrix.tsv", "expression.tsv"], "空间通讯需要表达矩阵、坐标和细胞类型。")
    meta = require_input(data, ["metadata.tsv", "meta.tsv"], "空间通讯需要 metadata（spot 与 celltype）。COMMOT 未安装。")
    genes, cols, matrix = read_count_matrix(src)
    ids, sub, points = align_spots(cols, matrix, require_coords(data))
    header, rows = read_table(meta)
    id_i = col(header, ["spot", "barcode", "cell"])
    type_i = col(header, ["celltype", "cell_type"])
    if id_i < 0 or type_i < 0:
        raise SystemExit("metadata 需要 spot 与 celltype 列。")
    type_of = {row[id_i]: row[type_i] for row in rows if row[id_i].strip()}
    edges = knn_edges(points, 4)
    pairs = set()
    for i, j, _dist in edges:
        a, b = type_of.get(ids[i]), type_of.get(ids[j])
        if a and b and a != b:
            pairs.add((a, b))
    if not pairs:
        raise SystemExit("不同细胞类型之间没有邻接边，无法计算空间通讯。")
    lr_path = geneset_dir(data) / "ligand_receptor.tsv"
    if not lr_path.is_file():
        raise SystemExit("缺少 ligand_receptor.tsv。不会返回占位配体受体分数。")
    lheader, lrows = read_table(lr_path)
    lig_i = col(lheader, ["ligand"])
    rec_i = col(lheader, ["receptor"])
    if lig_i < 0 or rec_i < 0:
        raise SystemExit("ligand_receptor.tsv 需要 ligand 与 receptor 列。")
    gene_at = {gene.upper(): i for i, gene in enumerate(genes)}
    by_type: dict[str, list[int]] = {}
    for i, spot in enumerate(ids):
        ctype = type_of.get(spot)
        if ctype:
            by_type.setdefault(ctype, []).append(i)

    def mean_expr(ctype: str, gene: str) -> float | None:
        gi = gene_at.get(gene.upper())
        members = by_type.get(ctype) or []
        if gi is None or not members:
            return None
        return mean([math.log1p(sub[gi][j]) for j in members])

    body = []
    for sender, receiver in pairs:
        for row in lrows:
            ligand = mean_expr(sender, row[lig_i])
            receptor = mean_expr(receiver, row[rec_i])
            if ligand is None or receptor is None:
                continue
            score = ligand * receptor
            if score <= 0:
                continue
            body.append([sender, receiver, row[lig_i], row[rec_i], f"{score:.4f}"])
    body.sort(key=lambda row: -float(row[4]))
    if not body:
        raise SystemExit("邻接类型对上没有能对上的配体受体。")
    write_tsv(out / "spatial_lr.tsv", ["sender", "receiver", "ligand", "receptor", "score"], body)
    (out / "REPORT.md").write_text(
        f"# 空间邻近通讯\n\n类型对 {len(pairs)}，分数 {len(body)}。不是 COMMOT。\n",
        encoding="utf-8",
    )
    return [{"id": "spatial.lr", "path": "spatial_lr.tsv", "kind": "table"}]


def refuse_reads(data: Path, message: str) -> None:
    folder = data / "in"
    if not folder.is_dir():
        return
    banned = (".fastq", ".fastq.gz", ".fq", ".fq.gz", ".bam", ".cram", ".sam", ".fasta", ".fa", ".fna", ".vcf", ".vcf.gz")
    for path in folder.iterdir():
        name = path.name.lower()
        if any(name.endswith(suffix) for suffix in banned) or "fastq" in name:
            raise SystemExit(message)


def sample_groups(meta: Path, group_aliases: list[str]) -> dict[str, str]:
    header, rows = read_table(meta)
    sample_i = col(header, ["sample", "id"])
    group_i = col(header, group_aliases)
    if sample_i < 0 or group_i < 0:
        raise SystemExit("metadata 需要 sample 与 group（或 guide）列。")
    groups: dict[str, str] = {}
    for row in rows:
        groups[row[sample_i]] = row[group_i]
    return groups


def matrix_welch(rows: list[list[str]], a_cols: list[int], b_cols: list[int], transform: str) -> list[list[object]]:
    body = []
    pvalues = []
    for row in rows:
        a = [num(row[i]) for i in a_cols]
        b = [num(row[i]) for i in b_cols]
        a = [value for value in a if not math.isnan(value)]
        b = [value for value in b if not math.isnan(value)]
        if len(a) < 2 or len(b) < 2:
            continue
        if transform == "log2p1":
            a = [math.log2(value + 1) for value in a]
            b = [math.log2(value + 1) for value in b]
        stat, p = welch(b, a)
        effect = mean(b) - mean(a)
        pvalues.append(p)
        body.append([row[0], f"{effect:.4f}", f"{stat:.4g}", f"{p:.3g}"])
    qvalues = benjamini(pvalues)
    for item, q in zip(body, qvalues):
        item.append(f"{q:.3g}")
    body.sort(key=lambda item: float(item[-1]))
    return body


def perturb(data: Path, out: Path) -> list[dict]:
    refuse_reads(data, "Perturb-seq 不接受 FASTQ/BAM。Cell Ranger 未接通。")
    src = require_input(data, ["counts.tsv", "expression.tsv"], "需要表达矩阵。")
    meta = find_input(data, ["metadata.tsv", "meta.tsv"])
    if meta is None:
        raise SystemExit("缺少 metadata.tsv（sample, guide）。")
    header, rows = read_table(src)
    groups = sample_groups(meta, ["guide", "perturbation", "group", "condition"])
    columns: dict[str, list[int]] = {}
    order: list[str] = []
    for index, name in enumerate(header[1:], start=1):
        group = groups.get(name, "")
        if not group:
            continue
        columns.setdefault(group, []).append(index)
        if group not in order:
            order.append(group)
    usable = [group for group in order if len(columns.get(group, [])) >= 2]
    controls = {"non-targeting", "nontargeting", "non_targeting", "control", "nt", "ctrl"}
    control = next((group for group in usable if group.lower() in controls), usable[0] if usable else "")
    guides = [group for group in usable if group != control]
    if len(guides) > 64:
        raise SystemExit(f"guide {len(guides)} 个，上限 64。")
    if not guides:
        raise SystemExit("至少需要一个对照和一个 guide，且每组至少 2 个样本。")
    body: list[list[object]] = []
    for guide in guides:
        contrasted = matrix_welch(rows, columns[control], columns[guide], "log2p1")
        for row in contrasted:
            body.append([row[0], guide, row[1], row[3], row[4]])
    write_tsv(out / "perturb_deg.tsv", ["gene", "guide", "log2FC", "pvalue", "padj"], body)
    (out / "REPORT.md").write_text(
        f"# Perturb-seq\n\n对照 {control}，guide {len(guides)} 个，行 {len(body)}。不是 Cell Ranger。\n",
        encoding="utf-8",
    )
    return [{"id": "perturb.deg", "path": "perturb_deg.tsv", "kind": "table"}]


PLOT_KINDS_ACCEPTED = {"panel", "volcano", "heatmap", "pca", "box", "survival", "bar"}


def plot_pro(data: Path, out: Path) -> list[dict]:
    """Draw publication figures with the R/Python engine in plots/render.py.

    No fallback drawing: a missing environment, a missing R package, a template
    error, or a failed QA gate raises, so the job fails and is not settled as
    a successful run. R kinds refuse before drawing unless Rscript reports
    ZS_R_STATUS ok. A zero exit that does not write the figure files is a refusal.
    """
    kind = requested_field(data, "ZS_PLOT_KIND", ["kind"]) or "panel"
    if kind not in PLOT_KINDS_ACCEPTED:
        raise SystemExit(f"图种 {kind} 不受支持。可选：{', '.join(sorted(PLOT_KINDS_ACCEPTED))}。作业失败，不返回占位图。")
    figures = out / "figures"
    figures.mkdir(parents=True, exist_ok=True)
    render = Path(__file__).resolve().parent / "plots" / "render.py"
    # The platform stages inputs under <task>/in/, like every other runner here.
    # render.py reads --data directly, so it must point at that folder.
    inputs = data / "in"
    cmd = [sys.executable, str(render), "--data", str(inputs), "--out", str(figures), "--kind", kind]
    norm = requested_field(data, "ZS_PLOT_NORM", ["norm", "normalization"])
    if norm:
        if norm not in {"log2", "cpm", "voom"}:
            raise SystemExit(f"归一化 {norm} 不受支持。可选：log2, cpm, voom。作业失败。")
        cmd += ["--norm", norm]
    for flag, env_name, keys in (
        ("--padj", "ZS_PLOT_PADJ", ["padj", "padjCutoff"]),
        ("--abs-log2fc", "ZS_PLOT_LOG2FC", ["absLog2Fc", "log2fcCutoff"]),
        ("--top-n", "ZS_PLOT_TOPN", ["topN"]),
    ):
        value = requested_field(data, env_name, keys)
        if value:
            cmd += [flag, value]
    run = subprocess.run(cmd, capture_output=True, text=True)
    sys.stdout.write(run.stdout)
    if run.returncode != 0:
        sys.stderr.write(run.stderr)
        err = run.stderr or ""
        # Keep the refusal on the first line even when the tail is long, so a
        # stub Rscript cannot be read as a successful figure.
        refusal = next((line.strip() for line in err.splitlines() if "拒绝执行" in line), "")
        tail = err[-800:]
        lead = refusal + "\n" if refusal and refusal not in tail else ""
        raise SystemExit(f"出图失败（render.py 退出码 {run.returncode}）。作业失败，不返回占位图。\n{lead}{tail}")

    outputs: list[dict] = []
    for path in sorted(figures.iterdir()):
        if path.suffix in {".pdf", ".svg", ".png"}:
            outputs.append({"id": f"plot.{path.stem}.{path.suffix[1:]}", "path": f"figures/{path.name}", "kind": "figure"})
        elif path.name.endswith(".result.tsv"):
            outputs.append({"id": f"plot.{path.name[:-11]}.table", "path": f"figures/{path.name}", "kind": "table"})
        elif path.name.endswith(".provenance.json") or path.name in {"qa.json", "render.json"}:
            outputs.append({"id": f"plot.{path.name}", "path": f"figures/{path.name}", "kind": "provenance"})
    env_dir = figures / "environment"
    if env_dir.is_dir():
        for path in sorted(env_dir.iterdir()):
            outputs.append({"id": f"plot.environment.{path.stem}", "path": f"figures/environment/{path.name}", "kind": "provenance"})
    qa = json.loads((figures / "qa.json").read_text(encoding="utf-8"))
    names = ", ".join(f["figure"] for f in qa["figures"])
    (out / "REPORT.md").write_text(
        f"# 图版\n\n图种 {kind}；已出图：{names}。每张图同时给 PDF（文字可编辑）、SVG、450 dpi PNG，并通过出版质量检查（qa.json）。\n",
        encoding="utf-8",
    )
    return outputs


def _project_nnls(signature_rows: dict[str, list[float]], matrix_rows: dict[str, list[float]], types: list[str], columns: list[str]) -> list[list[str]]:
    genes = [gene for gene in signature_rows if gene in matrix_rows]
    if len(genes) < 4 or not types or not columns:
        raise SystemExit("签名和表达共有的基因少于 4 个。")
    matrix = [signature_rows[gene] for gene in genes]
    body = []
    for index, name in enumerate(columns):
        vector = [matrix_rows[gene][index] for gene in genes]
        raw = _nnls(matrix, vector)
        total = sum(raw) or 1.0
        fractions = [value / total for value in raw]
        sse = 0.0
        for gene_i, gene in enumerate(genes):
            pred = sum(matrix[gene_i][j] * raw[j] for j in range(len(raw)))
            sse += (pred - vector[gene_i]) ** 2
        rmse = math.sqrt(sse / len(vector))
        body.append([name, *[f"{value:.4f}" for value in fractions], f"{rmse:.4f}"])
    return body


def spatial_deconv(data: Path, out: Path) -> list[dict]:
    mode = requested_field(data, "ZS_MODE", ["mode"]) or "deconv"
    if mode in BLOCKED_METHODS["spatial-deconv-v1"] or mode not in {"deconv", "mapping", "nnls", "signature", "projection"}:
        reason = BLOCKED_METHODS["spatial-deconv-v1"].get(mode, "该模式不在签名投影里。")
        raise SystemExit(f"请求了 {mode}，但工具缺失。{reason}作业失败，不返回占位结果。")
    signature = require_input(data, ["signature.tsv"], "空间签名投影需要 signature.tsv（基因 × 细胞类型）。")
    counts = require_input(
        data,
        ["counts.tsv", "matrix.tsv", "expression.tsv"],
        "空间签名投影需要 counts.tsv（基因 × spot）。没有签名时不调用 RCTD 或 SPOTlight。",
    )
    sheader, srows = read_table(signature)
    cheader, crows = read_table(counts)
    types = sheader[1:]
    spots = cheader[1:]
    sig = {row[0]: [num(cell, 0.0) for cell in row[1:]] for row in srows}
    expr = {row[0]: [num(cell, 0.0) for cell in row[1:]] for row in crows}
    body = _project_nnls(sig, expr, types, spots)
    write_tsv(out / "fractions.tsv", ["spot", *types, "rmse"], body)
    outputs = [{"id": "spatial.fractions", "path": "fractions.tsv", "kind": "table"}]
    label = "mapping" if mode == "mapping" else "deconv"
    if mode == "mapping":
        assignments = []
        for row in body:
            values = [float(cell) for cell in row[1:-1]]
            best = max(range(len(values)), key=lambda i: values[i])
            assignments.append([row[0], types[best], f"{values[best]:.4f}"])
        write_tsv(out / "assignments.tsv", ["spot", "celltype", "fraction"], assignments)
        outputs.append({"id": "spatial.assignment", "path": "assignments.tsv", "kind": "table"})
    (out / "REPORT.md").write_text(
        f"# 空间签名投影\n\n非负最小二乘，{len(body)} 个 spot，模式 {label}。不是 RCTD，也不是 SPOTlight。\n",
        encoding="utf-8",
    )
    return outputs


def cancer_cnv(data: Path, out: Path) -> list[dict]:
    src = require_input(
        data,
        ["segments.tsv", "cnv.tsv", "seg.tsv"],
        "肿瘤 CNV 需要已分段的 segments.tsv（chrom、start、end、log2）。本步骤不跑 ASCAT，也不做 NMF。",
    )
    header, rows = read_table(src)
    chrom_i = col(header, ["chrom", "chr"])
    start_i = col(header, ["start"])
    end_i = col(header, ["end"])
    log_i = col(header, ["log2", "log2ratio", "seg.mean"])
    sample_i = col(header, ["sample", "id"])
    if min(chrom_i, start_i, end_i, log_i) < 0:
        raise SystemExit("segments.tsv 需要 chrom、start、end、log2 列。")
    body = []
    for row in rows:
        start = num(row[start_i])
        end = num(row[end_i])
        log2 = num(row[log_i])
        chrom = row[chrom_i]
        if not _looks_chrom(chrom) or math.isnan(start) or math.isnan(end) or end < start or math.isnan(log2):
            continue
        klass = "focal" if abs(log2) >= 0.3 else "neutral"
        sample = row[sample_i] if sample_i >= 0 and row[sample_i] else "sample"
        body.append([sample, chrom, int(start), int(end), int(end - start), f"{log2:.4f}", klass])
    if not body:
        raise SystemExit("没有解析到 segment。本步骤不从 BAM 或 SNP 重新分段。")
    focal = [row for row in body if row[-1] == "focal"]
    write_tsv(out / "segments_class.tsv", ["sample", "chrom", "start", "end", "length", "log2", "class"], body)
    write_tsv(out / "focal.tsv", ["sample", "chrom", "start", "end", "length", "log2", "class"], focal)
    (out / "REPORT.md").write_text(
        f"# 肿瘤 CNV\n\nsegment {len(body)}，|log2|≥0.3 的 {len(focal)} 个。不跑 ASCAT，不做 NMF。\n",
        encoding="utf-8",
    )
    return [
        {"id": "cnv.segments", "path": "segments_class.tsv", "kind": "table"},
        {"id": "cnv.focal", "path": "focal.tsv", "kind": "table"},
    ]


def enhancer_gene(data: Path, out: Path) -> list[dict]:
    window = 100_000
    enh_path = require_input(
        data,
        ["enhancers.bed", "enhancers.narrowPeak", "enhancer.bed"],
        "增强子-基因连接需要 enhancers.bed 和 genes.tsv。本步骤不是 ABC。",
    )
    gene_path = require_input(data, ["genes.tsv", "gene_bodies.tsv"], "需要 genes.tsv（gene、chrom、start、end）。")
    enhancers = load_peaks(enh_path)
    header, rows = read_table(gene_path)
    gene_i = col(header, ["gene", "symbol", "name"])
    chrom_i = col(header, ["chrom", "chr"])
    start_i = col(header, ["start", "txstart"])
    end_i = col(header, ["end", "txend"])
    if min(gene_i, chrom_i, start_i, end_i) < 0:
        raise SystemExit("genes.tsv 需要 gene、chrom、start、end 列。")
    genes = []
    for row in rows:
        start = num(row[start_i])
        end = num(row[end_i])
        if not row[gene_i] or not _looks_chrom(row[chrom_i]) or math.isnan(start) or math.isnan(end) or end < start:
            continue
        genes.append({"chrom": row[chrom_i], "start": int(start), "end": int(end), "name": row[gene_i]})
    if not genes:
        raise SystemExit("genes.tsv 里没有可解析的基因区间。")
    links = []
    for enhancer in enhancers:
        for gene in genes:
            if enhancer["chrom"] != gene["chrom"]:
                continue
            if enhancer["end"] < gene["start"]:
                distance = gene["start"] - enhancer["end"]
            elif gene["end"] < enhancer["start"]:
                distance = enhancer["start"] - gene["end"]
            else:
                distance = 0
            if distance > window:
                continue
            proximity = 1 / (1 + distance / 1000)
            links.append([enhancer["name"], enhancer["chrom"], enhancer["start"], enhancer["end"], gene["name"], distance, f"{proximity:.4f}"])
    links.sort(key=lambda row: (int(row[5]), str(row[0])))
    if not links:
        raise SystemExit(f"在 {window} bp 内没有同染色体的增强子-基因对。本步骤不是 ABC。")
    write_tsv(out / "links.tsv", ["enhancer", "chrom", "start", "end", "gene", "distance_bp", "proximity"], links)
    (out / "REPORT.md").write_text(
        f"# 增强子-基因距离\n\n连接 {len(links)} 对，窗口 {window} bp。不是 ABC。\n",
        encoding="utf-8",
    )
    return [{"id": "enhancer.links", "path": "links.tsv", "kind": "table"}]

def _fmt4(value: float) -> str:
    return f"{value:.4f}" if math.isfinite(value) else ""


MARK_STATE = {
    "h3k4me3": "Promoter",
    "h3k4me2": "Promoter",
    "h3k4me1": "Enhancer",
    "h3k27ac": "Active",
    "h3k27me3": "Repressed",
    "h3k36me3": "Transcribed",
    "h3k9me3": "Heterochromatin",
}


def chromatin_state(data: Path, out: Path) -> list[dict]:
    refuse_reads(data, "染色质状态不跑 ChromHMM，也不比对 BAM/FASTQ。请上传组蛋白信号表。")
    src = require_input(
        data,
        ["signals.tsv", "histone.tsv", "marks.tsv", "chromatin.tsv"],
        "需要组蛋白信号表（chrom, start, end，以及至少一个 mark 列）。",
    )
    header, rows = read_table(src)
    chrom_i = col(header, ["chrom", "chr"])
    start_i = col(header, ["start"])
    end_i = col(header, ["end"])
    if min(chrom_i, start_i, end_i) < 0:
        raise SystemExit("信号表需要 chrom、start、end 列。")
    marks = [
        (i, name)
        for i, name in enumerate(header)
        if i not in {chrom_i, start_i, end_i} and name.lower() not in {"bin", "name", "id", "strand"}
    ]
    if len(marks) < 2:
        raise SystemExit("至少需要两列组蛋白信号。单列信号不能分成状态。")
    body = []
    for row in rows:
        start, end = num(row[start_i]), num(row[end_i])
        if not row[chrom_i] or math.isnan(start) or math.isnan(end) or end <= start:
            continue
        best_i = 0
        best_value = float("-inf")
        for order, (index, _name) in enumerate(marks):
            value = num(row[index])
            if math.isnan(value):
                continue
            if value > best_value:
                best_value = value
                best_i = order
        if not math.isfinite(best_value):
            continue
        mark = marks[best_i][1]
        state = MARK_STATE.get(mark.lower(), mark)
        body.append([row[chrom_i], int(start), int(end), state, mark, _fmt4(best_value)])
    if not body:
        raise SystemExit("没有可标注的区间。不会返回占位染色质状态。")
    write_tsv(out / "states.tsv", ["chrom", "start", "end", "state", "mark", "signal"], body)
    (out / "REPORT.md").write_text(
        "\n".join(["# 染色质状态", "", f"- bins: {len(body)}", "- 列最大值，不是 ChromHMM。", ""]),
        encoding="utf-8",
    )
    return [{"id": "chromatin.states", "path": "states.tsv", "kind": "table"}]


def _chrom_rank(chrom: str) -> tuple[int, str]:
    raw = chrom[3:] if chrom.lower().startswith("chr") else chrom
    if raw.isdigit():
        return int(raw), ""
    named = {"X": 1000, "Y": 1001, "M": 1002, "MT": 1002}
    return named.get(raw.upper(), 2000), raw.upper()


def _overlap_iv(a: dict, b: dict) -> int:
    if a["chrom"] != b["chrom"]:
        return 0
    return max(0, min(a["end"], b["end"]) - max(a["start"], b["start"]))


def _refuse_raw_reads(data: Path, message: str) -> None:
    folder = data / "in"
    if not folder.is_dir():
        return
    for path in folder.iterdir():
        if not path.is_file():
            continue
        name = path.name.lower()
        if name.endswith((".fastq", ".fq", ".fastq.gz", ".fq.gz")) or ".fastq" in name or ".fq." in name:
            raise SystemExit(message)


def _fmt(value: float, digits: int = 4) -> str:
    if isinstance(value, float) and math.isnan(value):
        return ""
    return f"{value:.{digits}f}"


_REF_GROUP = re.compile(r"^(reference|normal|ref|对照|正常)$", re.IGNORECASE)


def infercnv(data: Path, out: Path) -> list[dict]:
    counts = require_input(
        data,
        ["counts.tsv", "expression.tsv", "matrix.tsv"],
        "CNV 平滑需要基因×细胞表达矩阵和基因座表（gene, chrom, start）。本步骤不是 inferCNV，也不调用 R。",
    )
    locus = require_input(
        data,
        ["locus.tsv", "gene_loci.tsv", "loci.tsv"],
        "需要基因座表 locus.tsv（gene, chrom, start）。没有基因座不会沿染色体平滑，也不会调用 inferCNV。",
    )
    header, rows = read_table(counts)
    lheader, lrows = read_table(locus)
    gene_i = col(lheader, ["gene", "symbol"])
    chrom_i = col(lheader, ["chrom", "chr"])
    start_i = col(lheader, ["start", "pos"])
    end_i = col(lheader, ["end"])
    if min(gene_i, chrom_i, start_i) < 0:
        raise SystemExit("基因座表需要 gene、chrom、start 列。")
    places: dict[str, dict] = {}
    for row in lrows:
        start = num(row[start_i])
        end = num(row[end_i]) if end_i >= 0 and row[end_i] else start + 1
        if not row[gene_i] or not row[chrom_i] or math.isnan(start) or math.isnan(end):
            continue
        places[row[gene_i]] = {"chrom": row[chrom_i], "start": int(start), "end": int(end)}
    cells = header[1:]
    genes = []
    for row in rows:
        loc = places.get(row[0])
        if loc is None:
            continue
        genes.append({"gene": row[0], "values": [num(cell) for cell in row[1 : 1 + len(cells)]], **loc})
    genes.sort(key=lambda gene: (_chrom_rank(gene["chrom"]), gene["start"], gene["gene"]))
    if len(genes) < 3:
        raise SystemExit("能对上基因座的基因少于 3 个，无法沿染色体平滑。")
    reference: set[int] = set()
    meta = find_input(data, ["metadata.tsv", "meta.tsv"])
    if meta is not None:
        mheader, mrows = read_table(meta)
        id_i = col(mheader, ["cell", "sample", "barcode"])
        group_i = col(mheader, ["group", "condition", "reference"])
        if id_i >= 0 and group_i >= 0:
            groups = {row[id_i]: row[group_i] for row in mrows}
            for index, cell in enumerate(cells):
                if _REF_GROUP.match(groups.get(cell, "") or ""):
                    reference.add(index)
    centered = []
    for gene in genes:
        logged = [math.log1p(value) if not math.isnan(value) else float("nan") for value in gene["values"]]
        base_vals = [logged[index] for index in reference] if reference else logged
        base_vals = [value for value in base_vals if not math.isnan(value)]
        baseline = mean(base_vals)
        centered.append({**gene, "signal": [value - baseline for value in logged]})
    smoothed = []
    for index, gene in enumerate(centered):
        same = [item for item in centered if item["chrom"] == gene["chrom"]]
        at = next(pos for pos, item in enumerate(same) if item["gene"] == gene["gene"] and item["start"] == gene["start"])
        window = same[max(0, at - 1) : at + 2]
        signal = []
        for col_i in range(len(cells)):
            nums = [item["signal"][col_i] for item in window]
            signal.append(sum(nums) / len(nums))
        smoothed.append({**gene, "signal": signal})
    means = [sum(gene["signal"][col_i] for gene in smoothed) / len(smoothed) for col_i in range(len(cells))]

    def clone_of(value: float) -> str:
        if value > 0.25:
            return "gain"
        if value < -0.25:
            return "loss"
        return "neutral"

    write_tsv(
        out / "cnv_smooth.tsv",
        ["gene", "chrom", "start", "end", *cells],
        [[gene["gene"], gene["chrom"], gene["start"], gene["end"], *[_fmt(value) for value in gene["signal"]]] for gene in smoothed],
    )
    write_tsv(
        out / "clones.tsv",
        ["cell", "clone", "mean_cnv"],
        [[cell, clone_of(value), _fmt(value)] for cell, value in zip(cells, means)],
    )
    gain = sum(1 for value in means if clone_of(value) == "gain")
    (out / "REPORT.md").write_text(
        "\n".join(
            [
                "# inferCNV 肿瘤克隆",
                "",
                f"- genes: {len(smoothed)}",
                f"- cells: {len(cells)}",
                f"- reference: {len(reference)}",
                f"- gain: {gain}",
                "- engine: chromosome moving average",
                "- 不是 inferCNV，不调用 R，不跑 HMM。",
                "",
            ]
        ),
        encoding="utf-8",
    )
    return [
        {"id": "infercnv.smooth", "path": "cnv_smooth.tsv", "kind": "table"},
        {"id": "infercnv.clones", "path": "clones.tsv", "kind": "table"},
    ]


def _hic_groups(data: Path, samples: list[str]) -> tuple[str, str, list[int], list[int]] | None:
    meta = find_input(data, ["metadata.tsv", "meta.tsv"])
    if meta is None:
        return None
    header, rows = read_table(meta)
    sample_i = col(header, ["sample", "id"])
    group_i = col(header, ["group", "condition"])
    if sample_i < 0 or group_i < 0:
        raise SystemExit("metadata 需要 sample 与 group 列。")
    groups = {row[sample_i]: row[group_i] for row in rows}
    by_group: dict[str, list[int]] = {}
    for index, sample in enumerate(samples):
        group = groups.get(sample, "")
        if not group:
            continue
        by_group.setdefault(group, []).append(index)
    present = [name for name, indexes in by_group.items() if len(indexes) >= 2]
    if len(present) < 2:
        raise SystemExit("接触矩阵分组后每组至少需要 2 个样本。")
    return present[0], present[1], by_group[present[0]], by_group[present[1]]


def hic(data: Path, out: Path) -> list[dict]:
    _refuse_raw_reads(data, "Hi-C 拒绝原始 FASTQ。请上传已导出的接触表或 TAD 表，不跑 Juicer / HiC-Pro。")
    contact = find_input(data, ["contacts.tsv", "contact_matrix.tsv", "hic_matrix.tsv"])
    tad = find_input(data, ["tads.tsv", "tad.tsv", "tad_calls.tsv"])
    if contact is None and tad is None:
        raise SystemExit("Hi-C 需要已导出的 contacts.tsv 或 tads.tsv。不比对 FASTQ，也不跑 Juicer。")
    outputs: list[dict] = []
    notes: list[str] = []
    if contact is not None:
        header, rows = read_table(contact)
        if col(header, ["chrom", "chr"]) >= 0 and col(header, ["chrom2", "chr2"]) >= 0:
            chrom_i = col(header, ["chrom", "chr"])
            chrom2_i = col(header, ["chrom2", "chr2"])
            count_i = col(header, ["count", "score", "balanced"])
            sample_i = col(header, ["sample"])
            by_sample: dict[str, dict] = {}
            for row in rows:
                sample = row[sample_i] if sample_i >= 0 else "all"
                count = num(row[count_i]) if count_i >= 0 else 1.0
                if math.isnan(count):
                    continue
                slot = by_sample.setdefault(sample, {"n": 0, "total": 0.0, "cis": 0.0})
                slot["n"] += 1
                slot["total"] += count
                if row[chrom_i] and row[chrom_i] == row[chrom2_i]:
                    slot["cis"] += count
            if not by_sample:
                raise SystemExit("接触长表里没有可读的 count。")
            write_tsv(
                out / "contact_summary.tsv",
                ["sample", "n_contacts", "total", "cis_fraction"],
                [
                    [sample, slot["n"], _fmt(slot["total"], 0), f"{(slot['cis'] / slot['total']):.4f}" if slot["total"] else "0.0000"]
                    for sample, slot in by_sample.items()
                ],
            )
            notes.append(f"接触长表 {len(rows)} 行，{len(by_sample)} 个样本。")
        else:
            samples = header[1:]
            write_tsv(
                out / "contact_summary.tsv",
                ["sample", "n_bins", "total"],
                [
                    [
                        sample,
                        sum(1 for row in rows if not math.isnan(num(row[index + 1]))),
                        _fmt(sum(num(row[index + 1]) for row in rows if not math.isnan(num(row[index + 1]))), 0),
                    ]
                    for index, sample in enumerate(samples)
                ],
            )
            grouped = _hic_groups(data, samples)
            if grouped is None:
                notes.append(f"接触矩阵 {len(rows)} 个 bin、{len(samples)} 个样本。未提供分组，因此没有差异表。")
            else:
                a_name, b_name, ai, bi = grouped
                body = []
                pvalues = []
                for row in rows:
                    a = [num(row[index + 1]) for index in ai]
                    b = [num(row[index + 1]) for index in bi]
                    a = [value for value in a if not math.isnan(value)]
                    b = [value for value in b if not math.isnan(value)]
                    if len(a) < 2 or len(b) < 2:
                        continue
                    stat, p = welch(a, b)
                    pvalues.append(p)
                    body.append({"id": row[0], "mean_a": mean(a), "mean_b": mean(b), "statistic": stat, "p": p})
                if not body:
                    raise SystemExit("没有可比较的接触 bin。")
                qvalues = benjamini(pvalues)
                write_tsv(
                    out / "contact_diff.tsv",
                    ["bin", a_name, b_name, "statistic", "pvalue", "padj"],
                    [
                        [row["id"], _fmt(row["mean_a"]), _fmt(row["mean_b"]), _fmt(row["statistic"]), f"{row['p']:.3g}", f"{q:.3g}"]
                        for row, q in zip(body, qvalues)
                    ],
                )
                notes.append(f"{b_name} 相对 {a_name}，比较了 {len(body)} 个 bin。")
        outputs.append({"id": "hic.summary", "path": "contact_summary.tsv", "kind": "table"})
        if (out / "contact_diff.tsv").is_file():
            outputs.append({"id": "hic.diff", "path": "contact_diff.tsv", "kind": "table"})
    if tad is not None:
        header, rows = read_table(tad)
        chrom_i = col(header, ["chrom", "chr"])
        start_i = col(header, ["start"])
        end_i = col(header, ["end"])
        sample_i = col(header, ["sample"])
        if min(chrom_i, start_i, end_i) < 0:
            raise SystemExit("TAD 表需要 chrom、start、end。")
        by_sample: dict[str, list[dict]] = {}
        for row in rows:
            start = num(row[start_i])
            end = num(row[end_i])
            if not row[chrom_i] or math.isnan(start) or math.isnan(end) or end < start:
                continue
            sample = row[sample_i] if sample_i >= 0 and row[sample_i] else "all"
            by_sample.setdefault(sample, []).append({"chrom": row[chrom_i], "start": int(start), "end": int(end)})
        if not by_sample:
            raise SystemExit("TAD 表里没有可读区间。")
        summary_rows = []
        for sample, tads in by_sample.items():
            lengths = sorted(item["end"] - item["start"] for item in tads)
            summary_rows.append([sample, len(tads), lengths[len(lengths) // 2]])
        write_tsv(out / "tad_summary.tsv", ["sample", "n_tads", "median_bp"], summary_rows)
        outputs.append({"id": "hic.tads", "path": "tad_summary.tsv", "kind": "table"})
        names = list(by_sample)
        if len(names) >= 2:
            pair_rows = []
            for i, left_name in enumerate(names):
                for right_name in names[i + 1 :]:
                    overlap = sum(_overlap_iv(left, right) for left in by_sample[left_name] for right in by_sample[right_name])
                    len_a = sum(item["end"] - item["start"] for item in by_sample[left_name])
                    len_b = sum(item["end"] - item["start"] for item in by_sample[right_name])
                    union = len_a + len_b - overlap
                    pair_rows.append([left_name, right_name, overlap, f"{(overlap / union):.4f}" if union else "0.0000"])
            write_tsv(out / "tad_overlap.tsv", ["sample_a", "sample_b", "overlap_bp", "jaccard"], pair_rows)
            outputs.append({"id": "hic.tad_overlap", "path": "tad_overlap.tsv", "kind": "table"})
        notes.append(f"TAD {sum(len(tads) for tads in by_sample.values())} 个区间。")
    (out / "REPORT.md").write_text(
        "\n".join(["# Hi-C", "", *[f"- {note}" for note in notes], "- 不比对 FASTQ，不跑 Juicer / HiC-Pro。", ""]),
        encoding="utf-8",
    )
    return outputs


def scatac(data: Path, out: Path) -> list[dict]:
    _refuse_raw_reads(data, "scATAC 拒绝 FASTQ。请上传已汇总的 peak×细胞计数，不跑 Cell Ranger ARC。")
    folder = data / "in"
    if folder.is_dir():
        for path in folder.iterdir():
            if path.is_file() and "fragment" in path.name.lower():
                raise SystemExit("scATAC 不解析 fragments，也不跑 Cell Ranger ARC。请上传已汇总的 peak×细胞计数。")
    src = require_input(
        data,
        ["accessibility.tsv", "peak_matrix.tsv", "counts.tsv"],
        "scATAC 需要已汇总的 peak×细胞计数。不解析 fragments，也不跑 Cell Ranger ARC 或 MACS2。",
    )
    header, rows = read_table(src)
    cells = header[1:]
    if len(cells) < 2 or len(rows) < 2:
        raise SystemExit("矩阵至少需要 1 个标识列、2 个样本列和 2 行")
    peak_rows = []
    for row in rows:
        values = [num(cell) for cell in row[1 : 1 + len(cells)]]
        values = [0.0 if math.isnan(value) else value for value in values]
        open_cells = sum(1 for value in values if value > 0)
        peak_rows.append([row[0], open_cells, _fmt(sum(values) / len(values))])
    cell_rows = []
    for index, cell in enumerate(cells):
        values = []
        for row in rows:
            value = num(row[index + 1]) if index + 1 < len(row) else float("nan")
            values.append(0.0 if math.isnan(value) else value)
        cell_rows.append([cell, sum(1 for value in values if value > 0), _fmt(sum(values), 0)])
    write_tsv(out / "peak_summary.tsv", ["peak", "cells_open", "mean"], peak_rows)
    write_tsv(out / "cell_summary.tsv", ["cell", "peaks_open", "total"], cell_rows)
    (out / "REPORT.md").write_text(
        "\n".join(
            [
                "# scATAC / Multiome",
                "",
                f"- peaks: {len(rows)}",
                f"- cells: {len(cells)}",
                "- engine: peak by cell summary",
                "- 不跑 Cell Ranger ARC、MACS2 或 Signac，不解析 fragments / FASTQ。",
                "",
            ]
        ),
        encoding="utf-8",
    )
    return [
        {"id": "scatac.peaks", "path": "peak_summary.tsv", "kind": "table"},
        {"id": "scatac.cells", "path": "cell_summary.tsv", "kind": "table"},
    ]


CHI2_MEDIAN = 0.45493642311957266
GWAS_P = 5e-8


def exact_col(header: list[str], aliases: list[str]) -> int:
    folded = [cell.strip().lower().replace(" ", "").replace("_", "").replace("-", "") for cell in header]
    for alias in aliases:
        key = alias.lower().replace(" ", "").replace("_", "").replace("-", "")
        if key in folded:
            return folded.index(key)
    return -1


def as_float(value: str) -> float | None:
    text = value.strip()
    if not text or text == "." or text.lower() == "na":
        return None
    try:
        number = float(text)
    except ValueError:
        return None
    if math.isnan(number) or math.isinf(number):
        return None
    return number


def median_num(values: list[float]) -> float:
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[mid]
    return (ordered[mid - 1] + ordered[mid]) / 2


def inv_norm(p: float) -> float:
    if not 0 < p < 1:
        return float("nan")
    a = [-3.969683028665376e01, 2.209460984245205e02, -2.759285104469687e02, 1.383577518672690e02, -3.066479806614716e01, 2.506628277459239e00]
    b = [-5.447609879822406e01, 1.615858368580409e02, -1.556989798598866e02, 6.680131188771972e01, -1.328068155288572e01]
    c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e00, -2.549732539343734e00, 4.374664141464968e00, 2.938163982698783e00]
    d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e00, 3.754408661907416e00]
    plow = 0.02425

    def tail(q: float) -> float:
        num = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
        den = ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
        return num / den

    if p < plow:
        return tail(math.sqrt(-2 * math.log(p)))
    if p > 1 - plow:
        return -tail(math.sqrt(-2 * math.log(1 - p)))
    q = p - 0.5
    r = q * q
    num = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
    den = ((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1
    return num / den


def chi2_from_p(p: float) -> float:
    z = inv_norm(1 - p / 2)
    return z * z


def two_sided_p(z: float) -> float:
    return min(1.0, math.erfc(abs(z) / math.sqrt(2)))


def find_suffix(data: Path, suffixes: tuple[str, ...]) -> Path | None:
    folder = data / "in"
    if not folder.is_dir():
        return None
    hits = [path for path in folder.iterdir() if path.is_file() and path.name.lower().endswith(suffixes)]
    hits.sort(key=lambda path: path.name)
    return hits[0] if hits else None


def refuse_assembly_reads(data: Path) -> None:
    folder = data / "in"
    if not folder.is_dir():
        return
    banned = (".fastq", ".fastq.gz", ".fq", ".fq.gz", ".fasta", ".fa", ".fna")
    for path in folder.iterdir():
        name = path.name.lower()
        if any(name.endswith(suffix) for suffix in banned) or "fastq" in name:
            raise SystemExit("长读长这里只汇总已有的 BAM、PAF 或结构变异表。FASTQ/FASTA 的 de novo 组装（Flye、Canu、hifiasm）未接通。")


def summarize_paf(path: Path) -> list[list[str]]:
    rows: list[list[str]] = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        cells = line.split("\t")
        if len(cells) < 12 or cells[0].lower() in {"qname", "query"}:
            continue
        qlen = as_float(cells[1])
        target = cells[5] or "*"
        nmatch = as_float(cells[9])
        alen = as_float(cells[10])
        mapq = as_float(cells[11])
        if qlen is None or mapq is None:
            continue
        mapped = target != "*" and alen is not None and alen > 0
        identity = f"{nmatch / alen:.4f}" if mapped and nmatch is not None and alen else ""
        rows.append(["paf", cells[0], f"{qlen:g}", f"{mapq:g}", "1" if mapped else "0", target if mapped else "*", identity])
        if len(rows) > 2_000_000:
            raise SystemExit("PAF 超过 2000000 行。请拆开后再提交。")
    if not rows:
        raise SystemExit("PAF 里没有 12 列的比对行。")
    return rows


def read_bgzf(raw: bytes) -> bytes:
    chunks: list[bytes] = []
    offset = 0
    while offset < len(raw):
        if len(raw) - offset < 18:
            break
        if raw[offset:offset + 3] != b"\x1f\x8b\x08":
            raise SystemExit("BAM 不是 BGZF。不调用 samtools，也不做组装。")
        if raw[offset + 3] != 4:
            raise SystemExit("BAM 不是标准 BGZF。不调用 samtools。")
        xlen = struct.unpack_from("<H", raw, offset + 10)[0]
        bsize = None
        extra = offset + 12
        extra_end = extra + xlen
        if extra_end > len(raw):
            raise SystemExit("BAM 头不完整。")
        while extra + 4 <= extra_end:
            si1, si2 = raw[extra], raw[extra + 1]
            slen = struct.unpack_from("<H", raw, extra + 2)[0]
            if si1 == 0x42 and si2 == 0x43 and slen == 2:
                bsize = struct.unpack_from("<H", raw, extra + 4)[0]
            extra += 4 + slen
        if bsize is None:
            raise SystemExit("BAM 缺少 BGZF 的 BC 字段。不调用 samtools。")
        block_len = bsize + 1
        header_len = 12 + xlen
        cdata_len = block_len - header_len - 8
        if cdata_len < 0 or offset + block_len > len(raw):
            raise SystemExit("BAM 块被截断。")
        chunks.append(zlib.decompress(raw[offset + header_len:offset + header_len + cdata_len], -15))
        offset += block_len
    return b"".join(chunks)


def summarize_bam(path: Path) -> list[list[str]]:
    payload = read_bgzf(path.read_bytes())
    if len(payload) < 8 or payload[:4] != b"BAM\x01":
        raise SystemExit("解压后不是 BAM。不调用 samtools。")
    text_len = struct.unpack_from("<i", payload, 4)[0]
    pos = 8 + text_len
    if pos + 4 > len(payload):
        raise SystemExit("BAM 头不完整。")
    n_ref = struct.unpack_from("<i", payload, pos)[0]
    pos += 4
    refs: list[str] = []
    for _ in range(n_ref):
        if pos + 4 > len(payload):
            raise SystemExit("BAM 参考序列被截断。")
        name_len = struct.unpack_from("<i", payload, pos)[0]
        pos += 4
        name = payload[pos:pos + max(0, name_len)].split(b"\x00", 1)[0].decode("ascii", "replace")
        pos += name_len + 4
        refs.append(name)
    rows: list[list[str]] = []
    while pos + 4 <= len(payload):
        block = struct.unpack_from("<i", payload, pos)[0]
        pos += 4
        if block <= 0 or pos + block > len(payload):
            raise SystemExit("BAM 记录不完整。")
        rec = payload[pos:pos + block]
        pos += block
        if len(rec) < 32:
            raise SystemExit("BAM 记录短于固定字段。")
        ref_id = struct.unpack_from("<i", rec, 0)[0]
        bin_mq_nl = struct.unpack_from("<I", rec, 8)[0]
        flag_nc = struct.unpack_from("<I", rec, 12)[0]
        l_seq = struct.unpack_from("<i", rec, 16)[0]
        mapq = (bin_mq_nl >> 8) & 0xFF
        l_name = bin_mq_nl & 0xFF
        flag = flag_nc >> 16
        qname = rec[32:32 + l_name].split(b"\x00", 1)[0].decode("ascii", "replace")
        mapped = (flag & 0x4) == 0 and ref_id >= 0
        target = refs[ref_id] if mapped and ref_id < len(refs) else "*"
        rows.append(["bam", qname, str(l_seq), str(mapq), "1" if mapped else "0", target, ""])
        if len(rows) > 2_000_000:
            raise SystemExit("BAM 记录超过 2000000。请拆开后再提交。")
    if not rows:
        raise SystemExit("BAM 里没有比对记录。")
    return rows


def alignment_totals(rows: list[list[str]]) -> list[list[str]]:
    mapped = [row for row in rows if row[4] == "1"]
    identities = [float(row[6]) for row in mapped if row[6]]
    mapqs = [float(row[3]) for row in rows]
    mean_mapq = sum(mapqs) / len(mapqs)
    mean_identity = f"{sum(identities) / len(identities):.4f}" if identities else "NA"
    return [[str(len(rows)), str(len(mapped)), f"{mean_mapq:.4f}", mean_identity]]


def summarize_sv(path: Path) -> list[list[object]]:
    header, rows = read_table(path)
    type_i = exact_col(header, ["svtype", "type", "svclass"])
    size_i = exact_col(header, ["size", "svlen", "length"])
    start_i = exact_col(header, ["start", "pos"])
    end_i = exact_col(header, ["end", "stop"])
    if type_i < 0:
        raise SystemExit("结构变异表需要 svtype 列。不会从 BAM 呼叫 SV。")
    sizes: dict[str, list[float]] = {}
    for row in rows:
        kind = row[type_i]
        if not kind:
            continue
        size = as_float(row[size_i]) if size_i >= 0 else None
        if size is None and start_i >= 0 and end_i >= 0:
            start = as_float(row[start_i])
            end = as_float(row[end_i])
            if start is not None and end is not None:
                size = abs(end - start)
        if size is None:
            continue
        sizes.setdefault(kind, []).append(abs(size))
    if not sizes:
        raise SystemExit("结构变异表没有可用的类型和长度。")
    body = []
    for kind in sorted(sizes):
        body.append([kind, len(sizes[kind]), f"{median_num(sizes[kind]):.1f}"])
    return body


def longread(data: Path, out: Path) -> list[dict]:
    refuse_assembly_reads(data)
    paf = find_input(data, ["alignments.paf", "reads.paf", "map.paf", "align.paf"]) or find_suffix(data, (".paf",))
    bam = find_suffix(data, (".bam",))
    sv = find_input(data, ["sv.tsv", "svs.tsv", "structural_variants.tsv"])
    if paf is not None and bam is not None:
        raise SystemExit("请只提交一种比对（PAF 或 BAM）。不会把两者合成组装。")
    if paf is None and bam is None and sv is None:
        raise SystemExit("需要 PAF、BAM 或结构变异表。不会做 de novo 组装。")
    outputs: list[dict] = []
    notes: list[str] = []
    if paf is not None or bam is not None:
        rows = summarize_paf(paf) if paf is not None else summarize_bam(bam if bam is not None else paf)
        source = "paf" if paf is not None else "bam"
        write_tsv(out / "alignment_summary.tsv", ["source", "query", "qlen", "mapq", "mapped", "target", "identity"], rows[:20_000])
        totals = alignment_totals(rows)
        write_tsv(out / "alignment_totals.tsv", ["n_records", "n_mapped", "mean_mapq", "mean_identity"], totals)
        notes.append(f"{source} 记录 {totals[0][0]}，比对上 {totals[0][1]}")
        outputs.append({"id": "longread.alignments", "path": "alignment_summary.tsv", "kind": "table"})
        outputs.append({"id": "longread.totals", "path": "alignment_totals.tsv", "kind": "table"})
    if sv is not None:
        body = summarize_sv(sv)
        write_tsv(out / "sv_summary.tsv", ["svtype", "n", "median_size"], body)
        notes.append("SV 类型 " + "、".join(f"{row[0]}={row[1]}" for row in body))
        outputs.append({"id": "longread.sv", "path": "sv_summary.tsv", "kind": "table"})
    (out / "REPORT.md").write_text("# 长读长汇总\n\n" + "。".join(notes) + "。不是 de novo 组装。\n", encoding="utf-8")
    return outputs


def refuse_genotypes(data: Path) -> None:
    folder = data / "in"
    if not folder.is_dir():
        return
    banned = (".vcf", ".vcf.gz", ".bed", ".bim", ".fam", ".bgen", ".fastq", ".fq", ".fasta", ".fa")
    for path in folder.iterdir():
        name = path.name.lower()
        if any(name.endswith(suffix) for suffix in banned):
            raise SystemExit("GWAS 只接受 summary statistics 表。VCF、PLINK bed/bim/fam 和 BGEN 不会在这里做关联调用。")


def read_sumstats(path: Path) -> list[dict]:
    header, rows = read_table(path)
    snp_i = exact_col(header, ["snp", "rsid", "rs", "variant", "marker", "id"])
    p_i = exact_col(header, ["p", "pvalue", "pval"])
    beta_i = exact_col(header, ["beta", "b", "effect"])
    se_i = exact_col(header, ["se", "stderr"])
    z_i = exact_col(header, ["z", "zscore"])
    chr_i = exact_col(header, ["chr", "chrom", "chromosome"])
    pos_i = exact_col(header, ["pos", "bp", "position"])
    if snp_i < 0:
        raise SystemExit("summary statistics 需要 snp 列。")
    if p_i < 0 and z_i < 0 and not (beta_i >= 0 and se_i >= 0):
        raise SystemExit("summary statistics 需要 p，或 beta 与 se。这不是基因型矩阵。")
    parsed = []
    for row in rows:
        if not row[snp_i]:
            continue
        parsed.append({
            "snp": row[snp_i],
            "chr": row[chr_i] if chr_i >= 0 else "",
            "pos": row[pos_i] if pos_i >= 0 else "",
            "beta": as_float(row[beta_i]) if beta_i >= 0 else None,
            "se": as_float(row[se_i]) if se_i >= 0 else None,
            "p": as_float(row[p_i]) if p_i >= 0 else None,
            "z": as_float(row[z_i]) if z_i >= 0 else None,
        })
        if len(parsed) > 2_000_000:
            raise SystemExit("summary statistics 超过 2000000 行。请拆开后再提交。")
    if len(parsed) < 3:
        raise SystemExit("summary statistics 至少需要 3 个 SNP。")
    return parsed


def chi2_of(row: dict) -> float | None:
    if row["beta"] is not None and row["se"] is not None and row["se"] > 0:
        return (row["beta"] / row["se"]) ** 2
    if row["z"] is not None:
        return row["z"] ** 2
    if row["p"] is not None and 0 < row["p"] < 1:
        return chi2_from_p(row["p"])
    return None


def p_of(row: dict, chi2: float | None) -> float | None:
    if row["p"] is not None and 0 <= row["p"] <= 1:
        return row["p"]
    if chi2 is None:
        return None
    return two_sided_p(math.sqrt(chi2))


def gwas(data: Path, out: Path) -> list[dict]:
    refuse_genotypes(data)
    src = find_input(data, ["sumstats.tsv", "summary_stats.tsv", "gwas.tsv", "assoc.tsv"])
    if src is None:
        raise SystemExit("需要 summary statistics（snp 与 p，或 beta 与 se）。不是 PLINK / REGENIE / SAIGE。")
    rows = read_sumstats(src)
    scored = []
    for row in rows:
        chi2 = chi2_of(row)
        if chi2 is None or chi2 < 0:
            continue
        scored.append((row, chi2, p_of(row, chi2)))
    if len(scored) < 3:
        raise SystemExit("能算出卡方的 SNP 少于 3 个。")
    lam = median_num([item[1] for item in scored]) / CHI2_MEDIAN
    hits = [item for item in scored if item[2] is not None and item[2] < GWAS_P]
    hits.sort(key=lambda item: item[2] if item[2] is not None else 1)
    hit_rows = []
    for row, chi2, p in hits:
        hit_rows.append([
            row["snp"],
            row["chr"],
            row["pos"],
            "" if row["beta"] is None else f"{row['beta']:.4f}",
            "" if row["se"] is None else f"{row['se']:.4f}",
            f"{p:.3e}",
            f"{chi2:.4f}",
        ])
    ps = [item[2] for item in scored if item[2] is not None]
    min_p = min(ps) if ps else 1.0
    write_tsv(out / "hits.tsv", ["snp", "chr", "pos", "beta", "se", "p", "chi2"], hit_rows)
    write_tsv(out / "gwas_qc.tsv", ["n_snps", "n_hits", "lambda_gc", "min_p"], [[len(scored), len(hits), f"{lam:.4f}", f"{min_p:.3e}"]])
    (out / "REPORT.md").write_text(
        f"# GWAS 表级质控\n\n{len(scored)} 个 SNP，p<5e-8 的位点 {len(hits)} 个，lambda GC={lam:.4f}。不是全基因组关联调用器。\n",
        encoding="utf-8",
    )
    return [
        {"id": "gwas.hits", "path": "hits.tsv", "kind": "table"},
        {"id": "gwas.qc", "path": "gwas_qc.tsv", "kind": "table"},
    ]


_BASES = set("ACGTN")
_MAX_VARIANTS = 20_000


def _parse_bed(path: Path) -> list[tuple[str, int, int]]:
    intervals: list[tuple[str, int, int]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        trimmed = line.strip()
        if not trimmed or trimmed.startswith("#") or trimmed.startswith("track") or trimmed.startswith("browser"):
            continue
        parts = trimmed.split("\t")
        if len(parts) < 3:
            continue
        try:
            start = int(parts[1])
            end = int(parts[2])
        except ValueError:
            continue
        if end <= start:
            continue
        intervals.append((parts[0], start, end))
    return intervals


def _allele_kind(ref: str, alt: str) -> str:
    primary = alt.split(",")[0]
    if not ref or not primary or primary in {".", "*"} or primary.startswith("<") or ref.startswith("<"):
        return "symbolic"
    r = ref.upper()
    a = primary.upper()
    if any(base not in _BASES for base in r + a):
        return "symbolic"
    if len(r) == 1 and len(a) == 1:
        return "snv"
    return "indel"


def _is_transition(ref: str, alt: str) -> bool:
    pair = (ref + alt.split(",")[0]).upper()
    return pair in {"AG", "GA", "CT", "TC"}


def _on_target(chrom: str, pos: int, intervals: list[tuple[str, int, int]]) -> bool:
    return any(name == chrom and start < pos <= end for name, start, end in intervals)


def _list_vcfs(data: Path) -> list[Path]:
    folder = data / "in"
    if not folder.is_dir():
        return []
    return sorted(path for path in folder.iterdir() if path.is_file() and path.name.lower().endswith(".vcf"))


def _find_bed(data: Path) -> Path | None:
    bed_path = find_input(data, ["targets.bed", "intervals.bed", "capture.bed"])
    folder = data / "in"
    if bed_path is None and folder.is_dir():
        beds = sorted(path for path in folder.iterdir() if path.is_file() and path.name.lower().endswith(".bed"))
        bed_path = beds[0] if beds else None
    return bed_path


def variant_qc(data: Path, out: Path, assay: str, src: Path | None = None, *, produced: bool = False, note: str = "") -> list[dict]:
    pipeline = f"{assay}-v1"
    if src is None:
        vcfs = _list_vcfs(data)
        if len(vcfs) > 1:
            raise SystemExit(f"{pipeline} 请只提交一个 VCF。不会把多份 VCF 合成呼叫结果。")
        src = find_input(data, ["variants.vcf", "calls.vcf"]) or (vcfs[0] if vcfs else None)
    if src is None:
        raise SystemExit(f"{pipeline} 需要已呼叫的 VCF，或 FASTQ/BAM。当前没有这两类输入。不会生成占位变异。")
    bed_path = _find_bed(data)
    intervals = _parse_bed(bed_path) if bed_path is not None else []
    if bed_path is not None and not intervals:
        raise SystemExit("靶区 BED 没有可用区间。WES 的 on-target 需要 chrom、start、end。")
    if src.stat().st_size >= 2:
        with src.open("rb") as handle:
            magic = handle.read(2)
        if magic == b"\x1f\x8b":
            raise SystemExit("gzip VCF 不在这里解压。请提交未压缩的 VCF，或让 GATK/bcftools 写出未压缩 VCF。")
    header = None
    with src.open(encoding="utf-8", errors="replace") as handle:
        for line in handle:
            if line.startswith("#CHROM"):
                header = line[1:].rstrip("\n").split("\t")
                break
    if header is None:
        raise SystemExit("VCF 缺少 #CHROM 表头。不会用 BWA/GATK/bcftools 补呼叫。")
    folded = [cell.strip().lower() for cell in header]
    def idx(name: str) -> int:
        return folded.index(name) if name in folded else -1
    chrom_i, pos_i, ref_i, alt_i, filter_i = idx("chrom"), idx("pos"), idx("ref"), idx("alt"), idx("filter")
    if min(chrom_i, pos_i, ref_i, alt_i) < 0:
        raise SystemExit("VCF 需要 CHROM、POS、REF、ALT。这不是变异呼叫。")
    n_records = n_snv = n_indel = n_symbolic = n_pass = n_ts = n_tv = n_on = 0
    with src.open(encoding="utf-8", errors="replace") as handle:
        for line in handle:
            if not line.strip() or line.startswith("#"):
                continue
            cells = line.rstrip("\n").split("\t")
            chrom = cells[chrom_i] if chrom_i < len(cells) else ""
            try:
                pos = int(cells[pos_i]) if pos_i < len(cells) else 0
            except ValueError:
                continue
            ref = cells[ref_i] if ref_i < len(cells) else ""
            alt = cells[alt_i] if alt_i < len(cells) else ""
            if not chrom or pos < 1 or not ref or not alt:
                continue
            n_records += 1
            if not produced and n_records > _MAX_VARIANTS:
                raise SystemExit(f"VCF 超过 {_MAX_VARIANTS} 条。请拆开后再提交。本步骤不呼叫变异。")
            filt = cells[filter_i] if filter_i >= 0 and filter_i < len(cells) and cells[filter_i] else "."
            if filt in {"PASS", "."}:
                n_pass += 1
            kind = _allele_kind(ref, alt)
            if kind == "snv":
                n_snv += 1
                if _is_transition(ref, alt):
                    n_ts += 1
                else:
                    n_tv += 1
            elif kind == "indel":
                n_indel += 1
            else:
                n_symbolic += 1
            if intervals and _on_target(chrom, pos, intervals):
                n_on += 1
    if n_records == 0:
        if produced:
            raise SystemExit("呼叫结果里没有可用的变异记录。作业失败，不返回占位位点。")
        raise SystemExit("VCF 里没有可用的变异记录。不会用 BWA/GATK/bcftools 补呼叫。")
    titv = "NA" if n_tv == 0 else f"{n_ts / n_tv:.4f}"
    n_on_target = "NA" if not intervals else str(n_on)
    fraction = "NA" if not intervals else f"{n_on / n_records:.4f}"
    write_tsv(
        out / "variant_qc.tsv",
        ["assay", "n_records", "n_snv", "n_indel", "n_symbolic", "n_pass", "n_ts", "n_tv", "titv", "n_on_target", "on_target_fraction"],
        [[assay, n_records, n_snv, n_indel, n_symbolic, n_pass, n_ts, n_tv, titv, n_on_target, fraction]],
    )
    captured = "没有靶区 BED，不算 on-target" if n_on_target == "NA" else f"靶区内 {n_on_target} 条（{fraction}）"
    if produced:
        body = f"# {assay.upper()} 变异呼叫\n\n{note}\n\n{n_records} 条：SNV {n_snv}、indel {n_indel}，Ti/Tv {titv}。{captured}。\n"
    else:
        body = f"# {assay.upper()} VCF 汇总\n\n{n_records} 条：SNV {n_snv}、indel {n_indel}，Ti/Tv {titv}。{captured}。不是 BWA/GATK/bcftools 呼叫。\n"
    (out / "REPORT.md").write_text(body, encoding="utf-8")
    outputs = [{"id": f"{assay}.qc", "path": "variant_qc.tsv", "kind": "table"}]
    if produced:
        outputs.insert(0, {"id": f"{assay}.calls", "path": "calls.vcf", "kind": "file"})
        outputs.append({"id": f"{assay}.stages", "path": "stages.tsv", "kind": "table"})
    return outputs


_SAMTOOLS_FALLBACK = "/vol8/appsoftware/samtools-1.18/samtools/bin/samtools"
_ALIGN_METHODS = {"bwa", "bwa-mem", "bwamem", "bwa-mem2", "bwamem2"}
_GERMLINE_GATK = {"gatk", "haplotypecaller", "gatk-haplotypecaller"}
_SOMATIC_METHODS = {"mutect", "mutect2"}
_SUMMARY_METHODS = {"", "vcf", "summary", "qc"}
_FASTQ_MATES = (
    ("_r1.fastq.gz", "r1"),
    ("_r2.fastq.gz", "r2"),
    ("_r1.fq.gz", "r1"),
    ("_r2.fq.gz", "r2"),
    ("_1.fastq.gz", "r1"),
    ("_2.fastq.gz", "r2"),
    ("_1.fq.gz", "r1"),
    ("_2.fq.gz", "r2"),
    ("_r1.fastq", "r1"),
    ("_r2.fastq", "r2"),
    ("_r1.fq", "r1"),
    ("_r2.fq", "r2"),
    ("_1.fastq", "r1"),
    ("_2.fastq", "r2"),
    ("_1.fq", "r1"),
    ("_2.fq", "r2"),
    (".fastq.gz", "r1"),
    (".fq.gz", "r1"),
    (".fastq", "r1"),
    (".fq", "r1"),
)


def _norm_method(method: str) -> str:
    return method.replace("_", "-")


def _cpus() -> str:
    try:
        return str(max(1, int(os.environ.get("ZS_CPUS", "1"))))
    except ValueError:
        return "1"


# Scatter policy, measured on Tianhe ft_test (docs/tianhe-plot-pro-validation.md).
# Mirrors src/lib/hpc/parallelism.ts: each shard pays a fixed start-up cost, so a
# shard count only pays while efficiency W / (W + K * t0) stays above the floor.
_SHARD_FIXED_COST_SEC = 25.0
_MIN_SCATTER_EFFICIENCY = 0.6
_SHARD_THREADS = 4
_MAX_SHARDS = 8
# Bases a single HaplotypeCaller thread-equivalent covers per second on aarch64
# without native PairHMM (E. coli: 4.6 Mb in 106 s on 4 cores, so ~11 kb/s per core).
_HC_BASES_PER_CORE_SEC = 11000.0


def _read_fai(fai: Path) -> list[tuple[str, int]]:
    contigs: list[tuple[str, int]] = []
    for line in fai.read_text(encoding="utf-8").splitlines():
        parts = line.split("\t")
        if len(parts) >= 2 and parts[1].isdigit():
            contigs.append((parts[0], int(parts[1])))
    return contigs


def _balance_contigs(contigs: list[tuple[str, int]], k: int) -> list[list[tuple[str, int]]]:
    """Longest-first packing into k shards, refined by moves and swaps until the largest shard stops shrinking."""
    k = max(1, min(k, len(contigs)))
    bins: list[list[tuple[str, int]]] = [[] for _ in range(k)]
    for contig in sorted(contigs, key=lambda c: -c[1]):
        min(bins, key=lambda b: sum(c[1] for c in b)).append(contig)

    def score() -> tuple[int, int]:
        totals = [sum(c[1] for c in b) for b in bins]
        return max(totals), sum(t * t for t in totals)

    def improve_once() -> bool:
        current = score()
        for x in range(k):
            for y in range(k):
                if x == y:
                    continue
                for i in range(len(bins[x])):
                    a = bins[x].pop(i)
                    bins[y].append(a)
                    if score() < current:
                        return True
                    bins[y].pop()
                    bins[x].insert(i, a)
                    for j in range(len(bins[y])):
                        b = bins[y][j]
                        bins[x][i], bins[y][j] = b, a
                        if score() < current:
                            return True
                        bins[x][i], bins[y][j] = a, b
        return False

    while improve_once():
        pass
    return [b for b in bins if b]

def _scatter_shards(contigs: list[tuple[str, int]], cpus: int) -> int:
    """How many HaplotypeCaller shards to run at once inside this allocation."""
    override = os.environ.get("ZS_HC_SHARDS", "").strip()
    if override.isdigit() and int(override) >= 1:
        return max(1, min(int(override), len(contigs), cpus))
    if os.environ.get("ZS_HC_SCATTER", "1").strip().lower() in {"0", "false", "no"}:
        return 1
    fit = min(_MAX_SHARDS, max(1, cpus // _SHARD_THREADS), len(contigs))
    work = sum(length for _, length in contigs) / (_HC_BASES_PER_CORE_SEC * _SHARD_THREADS)
    best = 1
    for k in range(2, fit + 1):
        if work / (work + k * _SHARD_FIXED_COST_SEC) < _MIN_SCATTER_EFFICIENCY:
            break
        best = k
    return best


# Cross-node tier. One node already splits its contigs four ways, so a second node
# only pays when each node's share is still far larger than the per-job cost: the
# scheduler hop plus the start-up cost of every shard on it. The user's QOS allows
# 20 submitted jobs, 8 running, 8 nodes, and this leader job holds one of each.
#
# Measured helper start-up on an idle cluster was ~30 s (queue wait 0). The default
# still reserves 150 s for busy-queue wait that has not been measured; operators can
# lower it with ZS_HC_NODE_QUEUE_SEC=0 (idle) or set ZS_HC_NODE_COST_SEC outright.
_NODE_STARTUP_SEC = 30.0
_NODE_QUEUE_WAIT_SEC = float(os.environ.get("ZS_HC_NODE_QUEUE_SEC", "150") or "150")
_NODE_FIXED_COST_SEC = float(
    os.environ.get("ZS_HC_NODE_COST_SEC", "") or (_NODE_STARTUP_SEC + _NODE_QUEUE_WAIT_SEC)
)
# Stricter than the in-node floor: a helper can wait in the queue while the leader waits for it,
# and each one spends a scarce submit slot, so a node must clearly pay for itself.
_MIN_NODE_EFFICIENCY = 0.75
_QOS_MAX_SUBMITTED = 20
_QOS_MAX_NODES = 8
_FANOUT_POLL_SEC = int(os.environ.get("ZS_FANOUT_POLL_SEC", "15") or "15")


def _node_fanout(contigs: list[tuple[str, int]], cpus: int, free_slots: int) -> int:
    """How many nodes (leader included) to spread HaplotypeCaller over."""
    override = os.environ.get("ZS_HC_NODES", "").strip()
    if override.isdigit() and int(override) >= 1:
        return max(1, min(int(override), len(contigs), _QOS_MAX_NODES))
    if os.environ.get("ZS_HC_FANOUT", "1").strip().lower() in {"0", "false", "no"}:
        return 1
    threads = max(1, min(cpus, _SHARD_THREADS * _MAX_SHARDS))
    work = sum(length for _, length in contigs) / (_HC_BASES_PER_CORE_SEC * threads)
    ceiling = max(1, min(_QOS_MAX_NODES, len(contigs), free_slots + 1))
    cost = _NODE_FIXED_COST_SEC
    best = 1
    for n in range(2, ceiling + 1):
        if work / (work + (n - 1) * cost) < _MIN_NODE_EFFICIENCY:
            break
        best = n
    return best


def _free_submit_slots() -> int:
    """Submit slots this user still has, read from the scheduler; 0 when it cannot be read."""
    # Login nodes differ: ln2 has `yhq`, ln3 only `yhqueue`. Compute nodes use the same names.
    script = (
        "if command -v yhqueue >/dev/null 2>&1; then yhqueue -h; "
        "elif command -v yhq >/dev/null 2>&1; then yhq -h; else exit 3; fi 2>/dev/null | wc -l"
    )
    try:
        listed = subprocess.run(["bash", "-c", script], capture_output=True, text=True, timeout=30, check=False)
        if listed.returncode != 0:
            return 0
        return max(0, _QOS_MAX_SUBMITTED - int(listed.stdout.strip() or "0") - 2)
    except (OSError, ValueError, subprocess.SubprocessError):
        return 0


def _native_pairhmm_dir() -> str | None:
    """Directory holding the aarch64 libgkl_pairhmm.so, or None when the Java PairHMM must be used.

    GATK 4.3 bundles that library for x86 only, so on aarch64 it silently runs the Java PairHMM.
    env.sh exports ZS_GKL_NATIVE_DIR after checking that the replacement in
    pipelines/tianhe/native/gkl_aarch64 is built; ZS_GKL_NATIVE=0 forces the Java path.
    """
    if os.environ.get("ZS_GKL_NATIVE", "1").strip().lower() in {"0", "false", "no"}:
        return None
    path = os.environ.get("ZS_GKL_NATIVE_DIR", "").strip()
    if path and Path(path, "libgkl_pairhmm.so").is_file() and Path(path, "libgkl_utils.so").is_file():
        return path
    return None


def _native_sw_available(native_dir: str) -> bool:
    """True when the aarch64 libgkl_smithwaterman.so drop-in sits next to PairHMM."""
    return Path(native_dir, "libgkl_smithwaterman.so").is_file()


def _hc_command(caller_bin: str, fasta: Path, bam: Path, out: Path, *, pairhmm_threads: int | None = None) -> list:
    """HaplotypeCaller argv. With the native PairHMM present it is selected explicitly, so a library that
    fails to load stops the job ("Machine does not support AVX PairHMM") instead of quietly running Java.

    `pairhmm_threads` is how many OpenMP threads that single HaplotypeCaller process may use. Concurrent
    shards on one node pass `_SHARD_THREADS` so they do not oversubscribe; a lone process uses all
    allocated CPUs. GATK's default is 4 when the flag is omitted.
    """
    args = [caller_bin]
    native = _native_pairhmm_dir()
    if native:
        args.extend(["--java-options", f"-Djava.library.path={native}"])
    args.extend(["HaplotypeCaller", "-R", str(fasta), "-I", str(bam), "-O", str(out)])
    if native:
        args.extend(["-pairHMM", "AVX_LOGLESS_CACHING"])
        threads = pairhmm_threads
        if threads is None:
            try:
                threads = max(1, int(os.environ.get("ZS_CPUS", "1")))
            except ValueError:
                threads = 1
        args.extend(["--native-pair-hmm-threads", str(max(1, int(threads)))])
        if _native_sw_available(native):
            # Explicit AVX path so a missing/broken SW library fails closed instead of silently using Java.
            args.extend(["--smith-waterman", "AVX_ENABLED"])
    return args


def _node_calls(groups: list[list[tuple[str, int]]], caller_bin: str, fasta: Path, bam: Path, parts: list[Path]) -> str:
    """Commands for one node: its contig groups run concurrently, and any failure fails the node."""
    lines = ["set -u", "pids=()"]
    for group, part in zip(groups, parts):
        # Each concurrent shard gets `_SHARD_THREADS` PairHMM threads so OpenMP does not oversubscribe.
        args = _hc_command(caller_bin, fasta, bam, part, pairhmm_threads=_SHARD_THREADS)
        for name, _ in group:
            args.extend(["-L", name])
        lines.append(_quote(args) + " &")
        lines.append("pids+=($!)")
    lines.extend(["rc=0", 'for p in "${pids[@]}"; do wait "$p" || rc=1; done', "exit $rc"])
    return "\n".join(lines) + "\n"


def _fanout_script(node_groups: list[list[list[tuple[str, int]]]], node_parts: list[list[Path]], caller_bin: str,
                   fasta: Path, bam: Path, logs: Path, cpus: int, queue: str, wall: str) -> str:
    """Leader script: submit one single-node helper per extra node, run node 0 here, wait for every helper.

    Helper scripts are real files, so GATK arguments never go through shell escaping. Every helper is
    cancelled when the leader exits, so a failure here never leaves jobs running on the cluster.
    """
    logs.mkdir(parents=True, exist_ok=True)
    ids = logs / "helper_ids.txt"
    ids_q = shlex.quote(str(ids))
    lines = ["set -u", f": > {ids_q}"]
    for index in range(1, len(node_groups)):
        helper = logs / f"helper{index}.sh"
        helper.write_text("#!/bin/bash\n" + _node_calls(node_groups[index], caller_bin, fasta, bam, node_parts[index]), encoding="utf-8")
        helper.chmod(0o755)
        out_log = shlex.quote(str(logs / f"helper{index}.out"))
        lines.append(
            f"id=$(yhbatch -N 1 -n {cpus} -p {shlex.quote(queue)} -t {shlex.quote(wall)} --export=ALL "
            f"--job-name zs-hc-{index} -o {out_log} {shlex.quote(str(helper))} "
            "| awk '/Submitted batch job/{print $4}')"
        )
        lines.append('[ -n "$id" ] || { echo "helper submit failed" >&2; exit 1; }')
        lines.append(f'echo "$id {index}" >> {ids_q}')
    lines.append(f'cleanup() {{ while read -r id _; do yhcancel "$id" >/dev/null 2>&1 || true; done < {ids_q}; }}')
    lines.append("trap cleanup EXIT")
    lines.append("(\n" + _node_calls(node_groups[0], caller_bin, fasta, bam, node_parts[0]) + ") || exit 1")
    lines.append(
        "while read -r id idx; do\n"
        "  while true; do\n"
        '    st=$(yhacct -j "$id" --format=State -X -P -n 2>/dev/null | head -1)\n'
        '    case "$st" in\n'
        "      COMPLETED) break;;\n"
        '      FAILED*|CANCELLED*|TIMEOUT*|NODE_FAIL*|OUT_OF_MEMORY*) echo "helper $idx job $id ended $st" >&2; exit 1;;\n'
        f"      *) sleep {_FANOUT_POLL_SEC};;\n"
        "    esac\n"
        "  done\n"
        f"done < {ids_q}"
    )
    lines.append("trap - EXIT")
    return "\n".join(lines)


def _executable(candidate: str) -> str | None:
    if not candidate:
        return None
    path = Path(candidate)
    if path.is_file() and os.access(path, os.X_OK):
        return str(path)
    return shutil.which(candidate)


def _tool(env_names: tuple[str, ...], names: tuple[str, ...], extras: tuple[str, ...] = ()) -> str | None:
    for env_name in env_names:
        found = _executable(os.environ.get(env_name, ""))
        if found:
            return found
    for extra in extras:
        found = _executable(extra)
        if found:
            return found
    for name in names:
        found = shutil.which(name)
        if found:
            return found
    return None


def _quote(args: list[str]) -> str:
    return " ".join(shlex.quote(part) for part in args)


def _run_shell(script: str) -> None:
    print(script, flush=True)
    completed = subprocess.run(["bash", "-o", "pipefail", "-c", script], check=False)
    if completed.returncode != 0:
        raise SystemExit(f"命令失败（exit {completed.returncode}）。没有写出成功报告，也不返回占位位点。")


def _require_output(path: Path | None) -> None:
    if path is None:
        return
    if not path.is_file() or path.stat().st_size <= 0:
        raise SystemExit(f"步骤没有生成 {path.name}。作业失败，不返回占位位点。")


def _write_stages(out: Path, stages: list[dict]) -> None:
    lines = ["stage\ttool\tcommand"]
    for stage in stages:
        command = str(stage["command"]).replace("\t", "\\t")
        lines.append(f"{stage['stage']}\t{stage['tool']}\t{command}")
    (out / "stages.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")


def _reject_unsupported_read(name: str, pipeline: str) -> None:
    lower = name.lower()
    if lower.endswith(".cram"):
        raise SystemExit(f"{pipeline} 不读 CRAM。请提供 FASTQ 或已比对 BAM。作业失败，不返回占位位点。")
    if lower.endswith(".ubam"):
        raise SystemExit(f"{pipeline} 不读未比对 uBAM。请提供 FASTQ 或已比对 BAM。作业失败，不返回占位位点。")
    if lower.endswith(".sam") and not lower.endswith(".bai"):
        raise SystemExit(f"{pipeline} 不读 SAM。请提供 FASTQ 或 BAM。作业失败，不返回占位位点。")


def _sample_role(key: str) -> str:
    if re.search(r"(^|[._-])(tumor|tumour)($|[._-])", key):
        return "tumor"
    if re.search(r"(^|[._-])normal($|[._-])", key):
        return "normal"
    return ""


def _sanitize_sm(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("._-")
    return cleaned or "sample"


def _add_sample(samples: dict[str, dict], key: str, pipeline: str, bam: Path | None = None, fastq: Path | None = None, mate: str = "") -> None:
    if not key:
        raise SystemExit(f"{pipeline} 无法从文件名得到样本名。")
    slot = samples.setdefault(key, {"key": key, "r1": None, "r2": None, "bam": None})
    if bam is not None:
        if slot["bam"] is not None or slot["r1"] is not None or slot["r2"] is not None:
            raise SystemExit(f"{pipeline} 样本 {key} 同时有 FASTQ 和 BAM，或有重复 BAM。请只保留一种输入。")
        slot["bam"] = bam
        return
    field = "r2" if mate == "r2" else "r1"
    if slot["bam"] is not None or slot[field] is not None:
        raise SystemExit(f"{pipeline} 样本 {key} 的 {field} 重复，或和 BAM 混在一起。")
    slot[field] = fastq


def _collect_samples(data: Path, pipeline: str) -> list[dict]:
    folder = data / "in"
    if not folder.is_dir():
        return []
    samples: dict[str, dict] = {}
    for path in sorted(folder.iterdir(), key=lambda item: item.name):
        if not path.is_file() or path.name.startswith("."):
            continue
        _reject_unsupported_read(path.name, pipeline)
        lower = path.name.lower()
        if lower.endswith(".bam"):
            _add_sample(samples, lower[: -len(".bam")], pipeline, bam=path)
            continue
        for suffix, mate in _FASTQ_MATES:
            if lower.endswith(suffix):
                _add_sample(samples, lower[: -len(suffix)], pipeline, fastq=path, mate=mate)
                break
    return list(samples.values())


def _somatic_requested(data: Path, method: str) -> bool:
    if method in _SOMATIC_METHODS:
        return True
    mode = requested_field(data, "ZS_VARIANT_MODE", ["mode", "variantMode", "callMode"]).replace("_", "-")
    return mode in {"somatic", "tumor-normal", "tumour-normal", "mutect", "mutect2"}


def _classify_samples(data: Path, pipeline: str, method: str, samples: list[dict]) -> tuple[list[dict], bool]:
    prepared = []
    for slot in samples:
        if slot["r2"] is not None and slot["r1"] is None:
            raise SystemExit(f"{pipeline} 只有 R2，没有 R1：{slot['key']}。")
        role = _sample_role(slot["key"])
        sm = role if role in {"tumor", "normal"} else _sanitize_sm(slot["key"] or "sample")
        prepared.append({**slot, "role": role, "sm": sm})
    tumors = [item for item in prepared if item["role"] == "tumor"]
    normals = [item for item in prepared if item["role"] == "normal"]
    other = [item for item in prepared if item["role"] == ""]
    somatic = _somatic_requested(data, method) or bool(tumors or normals)
    if somatic:
        if len(tumors) != 1 or len(normals) != 1 or other:
            raise SystemExit(
                f"{pipeline} 的肿瘤/正常需要恰好一个 tumor 和一个 normal（FASTQ 或 BAM）。"
                "不会做 tumor-only Mutect2，也不把多对样本合成一次呼叫。"
            )
        return tumors + normals, True
    if len(prepared) > 1:
        raise SystemExit(f"{pipeline} 一次只接受一个胚系样本，或一对肿瘤/正常。")
    return prepared, False


def _select_aligner(method: str, bwa: str | None, mem2: str | None, prefixes: list[dict]) -> tuple[str, str, str]:
    def has(kind: str) -> bool:
        return any(kind in item.get("kinds", []) for item in prefixes)

    wants_mem2 = method in {"bwa-mem2", "bwamem2"}
    wants_bwa = method in {"bwa", "bwa-mem", "bwamem"}
    if wants_mem2:
        if not mem2 or not has("mem2"):
            raise SystemExit("请求了 BWA-MEM2，但可执行文件或 MEM2 索引缺失。不会改用 BWA。作业失败，不返回占位位点。")
        return "bwa-mem2", mem2, "mem2"
    if wants_bwa:
        if not bwa or not has("bwa"):
            raise SystemExit("请求了 BWA-MEM，但 bwa 或经典 BWA 索引缺失。作业失败，不返回占位位点。")
        return "bwa", bwa, "bwa"
    if mem2 and has("mem2"):
        return "bwa-mem2", mem2, "mem2"
    if bwa and has("bwa"):
        return "bwa", bwa, "bwa"
    if not bwa and not mem2:
        raise SystemExit("未找到 BWA-MEM2 或 BWA-MEM。FASTQ 无法比对。作业失败，不返回占位位点。")
    raise SystemExit("FASTQ 需要 BWA 索引（经典 .amb/.bwt/.sa 或 BWA-MEM2 .0123/.bwt.2bit.64）。manifest 的 bwa 未指向完整索引。作业失败，不返回占位位点。")


def _choose_prefix(prefixes: list[dict], kind: str) -> str:
    matches = [item for item in prefixes if kind in item.get("kinds", [])]
    if len(matches) == 1:
        return str(matches[0]["prefix"])
    if not matches:
        raise SystemExit(f"FASTQ 需要 BWA 索引（{kind}）。manifest 的 bwa 未指向完整索引。作业失败，不返回占位位点。")
    raise SystemExit("BWA 索引前缀多于一个。请在 manifest 的 bwa 字段写明一个前缀。作业失败，不返回占位位点。")


def _select_caller(method: str, somatic: bool, gatk: str | None, bcftools: str | None) -> tuple[str, str]:
    if somatic:
        if method in _GERMLINE_GATK or method == "bcftools":
            raise SystemExit("已声明肿瘤/正常。不会用 HaplotypeCaller 或 bcftools 代替 Mutect2。作业失败，不返回占位位点。")
        if not gatk:
            raise SystemExit("已声明肿瘤/正常，需要 GATK Mutect2。bcftools 不能代替体细胞呼叫。作业失败，不返回占位位点。")
        return "mutect2", gatk
    if method in _GERMLINE_GATK:
        if not gatk:
            raise SystemExit("请求了 GATK，但未找到 gatk。不会改用 bcftools。作业失败，不返回占位位点。")
        return "haplotypecaller", gatk
    if method == "bcftools":
        if not bcftools:
            raise SystemExit("请求了 bcftools，但未找到 bcftools。作业失败，不返回占位位点。")
        return "bcftools", bcftools
    if gatk:
        return "haplotypecaller", gatk
    if bcftools:
        return "bcftools", bcftools
    raise SystemExit("未找到 GATK，也没有可回退的 bcftools。未点名 GATK 时才允许 bcftools 回退。作业失败，不返回占位位点。")


def _load_refs(data: Path) -> dict:
    from reference import variant_refs_for_data

    try:
        return variant_refs_for_data(data)
    except SystemExit as exc:
        message = str(exc)
        if "BWA" not in message and "GATK" not in message:
            message += " FASTQ/BAM 呼叫需要这份参考里的 FASTA；FASTQ 还需要 BWA 索引。不会返回占位位点。"
        raise SystemExit(message) from exc


def _bam_sm(samtools: str, bam: Path) -> str:
    completed = subprocess.run([samtools, "view", "-H", str(bam)], capture_output=True, text=True, check=False)
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()
        raise SystemExit(f"samtools view -H 失败，无法读取 {bam.name} 的 @RG SM。{detail}作业失败，不返回占位位点。")
    names = []
    for line in completed.stdout.splitlines():
        if not line.startswith("@RG"):
            continue
        for field in line.split("\t"):
            if field.startswith("SM:") and field[3:]:
                names.append(field[3:])
    unique = sorted(set(names))
    if len(unique) != 1:
        raise SystemExit(f"{bam.name} 需要恰好一个 @RG SM，Mutect2 的 -normal 才能对上。作业失败，不返回占位位点。")
    return unique[0]


def _align_script(aligner: str, cpus: str, sm: str, prefix: str, r1: Path, r2: Path | None, samtools: str, dest: Path) -> str:
    # bwa and bwa-mem2 reject a read group containing literal TAB bytes
    # ("replace with escaped tabs: \t") and exit before writing a header, so the
    # separators must reach them as the two characters backslash-t.
    align = [aligner, "mem", "-t", cpus, "-R", f"@RG\\tID:{sm}\\tSM:{sm}\\tPL:ILLUMINA", prefix]
    if str(r1).lower().endswith(".gz"):
        reads = "<(gzip -dc " + shlex.quote(str(r1)) + ")"
        if r2 is not None:
            reads += " <(gzip -dc " + shlex.quote(str(r2)) + ")"
    else:
        reads = shlex.quote(str(r1))
        if r2 is not None:
            reads += " " + shlex.quote(str(r2))
    sort = [samtools, "sort", "-@", cpus, "-o", str(dest), "-"]
    return "set -o pipefail; " + _quote(align) + " " + reads + " | " + _quote(sort)


def _call_variants(data: Path, out: Path, assay: str, pipeline: str, method: str, samples: list[dict], somatic: bool) -> list[dict]:
    needs_align = any(sample["bam"] is None for sample in samples)
    if not needs_align and method in _ALIGN_METHODS:
        raise SystemExit(f"{pipeline} 请求了 {method}，但输入是已比对 BAM。不会假装重新比对。")
    bwa = _tool(("BWA", "BWA_MEM"), ("bwa",))
    mem2 = _tool(("BWA_MEM2",), ("bwa-mem2",))
    if needs_align and method in {"bwa-mem2", "bwamem2"} and not mem2:
        raise SystemExit("请求了 BWA-MEM2，但未找到 bwa-mem2。不会改用 BWA。作业失败，不返回占位位点。")
    if needs_align and method in {"bwa", "bwa-mem", "bwamem"} and not bwa:
        raise SystemExit("请求了 BWA-MEM，但未找到 bwa。作业失败，不返回占位位点。")
    if needs_align and not bwa and not mem2:
        raise SystemExit("未找到 BWA-MEM2 或 BWA-MEM。FASTQ 无法比对。作业失败，不返回占位位点。")
    samtools = _tool(("SAMTOOLS",), ("samtools",), (_SAMTOOLS_FALLBACK,))
    if not samtools:
        raise SystemExit("未找到 samtools。BWA 比对结果无法排序索引。作业失败，不返回占位位点。")
    gatk = _tool(("GATK",), ("gatk",))
    bcftools = _tool(("BCFTOOLS",), ("bcftools",))
    if somatic and not gatk:
        raise SystemExit("已声明肿瘤/正常，需要 GATK Mutect2。bcftools 不能代替体细胞呼叫。作业失败，不返回占位位点。")
    if method in _GERMLINE_GATK and not gatk:
        raise SystemExit("请求了 GATK，但未找到 gatk。不会改用 bcftools。作业失败，不返回占位位点。")
    if not gatk and not bcftools and not somatic:
        raise SystemExit("未找到 GATK，也没有可回退的 bcftools。未点名 GATK 时才允许 bcftools 回退。作业失败，不返回占位位点。")
    refs = _load_refs(data)
    fasta = Path(refs["fasta"])
    prefixes = list(refs["prefixes"])
    aligner_name = ""
    aligner_bin = ""
    prefix = ""
    if needs_align:
        aligner_name, aligner_bin, kind = _select_aligner(method, bwa, mem2, prefixes)
        prefix = _choose_prefix(prefixes, kind)
    caller, caller_bin = _select_caller(method, somatic, gatk, bcftools)
    bed = _find_bed(data)
    intervals = _parse_bed(bed) if bed is not None else []
    if bed is not None and not intervals:
        raise SystemExit("靶区 BED 没有可用区间。WES 的 on-target 需要 chrom、start、end。")
    use_bed = assay == "wes" and bed is not None
    cpus = _cpus()
    work = data / "work"
    work.mkdir(parents=True, exist_ok=True)
    if somatic:
        for sample in samples:
            if sample["bam"] is not None:
                sample["sm"] = _bam_sm(samtools, sample["bam"])
    stages: list[dict] = []
    bam_of: dict[str, Path] = {}
    for sample in samples:
        dest = work / f"{sample['sm']}.bam"
        bam_of[sample["sm"]] = dest
        if sample["bam"] is None:
            script = _align_script(aligner_bin, cpus, sample["sm"], prefix, sample["r1"], sample["r2"], samtools, dest)
            stages.append({"stage": "align", "tool": aligner_name, "command": script, "expect": dest})
        else:
            sort = [samtools, "sort", "-@", cpus, "-o", str(dest), str(sample["bam"])]
            stages.append({"stage": "sort", "tool": "samtools", "command": _quote(sort), "expect": dest})
        index = [samtools, "index", str(dest)]
        stages.append({"stage": "index", "tool": "samtools", "command": _quote(index), "expect": Path(str(dest) + ".bai")})
    fai = Path(str(fasta) + ".fai")
    if not fai.is_file():
        stages.append({"stage": "faidx", "tool": "samtools", "command": _quote([samtools, "faidx", str(fasta)]), "expect": fai})
    dict_path = fasta.with_suffix(".dict")
    if caller != "bcftools" and not dict_path.is_file():
        stages.append({
            "stage": "dict",
            "tool": "gatk",
            "command": _quote([caller_bin, "CreateSequenceDictionary", "-R", str(fasta), "-O", str(dict_path)]),
            "expect": dict_path,
        })
    vcf = work / "calls.vcf"
    ordered = [bam_of[sample["sm"]] for sample in samples]
    shard_note = ""
    if caller == "haplotypecaller":
        if not fai.is_file() and not os.environ.get("ZS_WGS_DRY_RUN", "").strip().lower() in {"1", "true", "yes"}:
            # Contig lengths decide the shard plan, and a first run has no .fai yet.
            # faidx is the same step the stage list would run next, so run it now.
            _run_shell(_quote([samtools, "faidx", str(fasta)]))
            stages = [s for s in stages if s["stage"] != "faidx"]
        contigs = _read_fai(fai) if fai.is_file() else []
        shards = 1
        nodes = 1
        if not (use_bed and bed is not None) and contigs:
            shards = _scatter_shards(contigs, int(cpus))
            forced = os.environ.get("ZS_HC_NODES", "").strip().isdigit()
            if shards > 1 or forced:
                nodes = _node_fanout(contigs, int(cpus), _free_submit_slots() if not forced else _QOS_MAX_NODES)
        if nodes > 1:
            node_groups_flat = _balance_contigs(contigs, nodes)
            nodes = len(node_groups_flat)
            node_groups = [_balance_contigs(g, max(1, min(shards, len(g)))) for g in node_groups_flat]
            node_parts: list[list[Path]] = []
            serial = 0
            for groups_of_node in node_groups:
                row = []
                for _ in groups_of_node:
                    row.append(work / f"calls.shard{serial}.vcf")
                    serial += 1
                node_parts.append(row)
            wall = os.environ.get("ZS_TIME_HMS", "01:00:00")
            script = _fanout_script(node_groups, node_parts, caller_bin, fasta, ordered[0], work / "fanout",
                                    int(cpus), os.environ.get("ZS_QUEUE", "ft_test"), wall)
            flat_parts = [p for row in node_parts for p in row]
            stages.append({"stage": "call", "tool": "gatk", "command": script, "expect": flat_parts[-1]})
            merge = [caller_bin, "MergeVcfs", "-O", str(vcf)]
            for part in flat_parts:
                merge.extend(["-I", str(part)])
            stages.append({"stage": "merge", "tool": "gatk", "command": _quote(merge), "expect": vcf})
            spans = "; ".join(
                f"节点{i}: " + ", ".join(f"{len(g)} contig/{sum(c[1] for c in g):,} bp" for g in node)
                for i, node in enumerate(node_groups)
            )
            shard_note = f"HaplotypeCaller 跨 {nodes} 个节点并行（{spans}），再用 MergeVcfs 合并。"
        elif shards > 1:
            groups = _balance_contigs(contigs, shards)
            parts: list[Path] = []
            lines = ["set -u", "pids=()"]
            for index, group in enumerate(groups):
                part = work / f"calls.shard{index}.vcf"
                parts.append(part)
                args = _hc_command(caller_bin, fasta, ordered[0], part, pairhmm_threads=_SHARD_THREADS)
                for name, _ in group:
                    args.extend(["-L", name])
                lines.append(_quote(args) + " &")
                lines.append("pids+=($!)")
            lines.extend(["rc=0", 'for p in "${pids[@]}"; do wait "$p" || rc=1; done', "exit $rc"])
            stages.append({"stage": "call", "tool": "gatk", "command": "\n".join(lines), "expect": parts[-1]})
            merge = [caller_bin, "MergeVcfs", "-O", str(vcf)]
            for part in parts:
                merge.extend(["-I", str(part)])
            stages.append({"stage": "merge", "tool": "gatk", "command": _quote(merge), "expect": vcf})
            spans = ", ".join(f"{len(g)} contig/{sum(c[1] for c in g):,} bp" for g in groups)
            shard_note = f"HaplotypeCaller 按 contig 分成 {len(groups)} 个并行分片（{spans}），再用 MergeVcfs 合并。"
        else:
            command_args = _hc_command(
                caller_bin, fasta, ordered[0], vcf, pairhmm_threads=max(1, int(cpus))
            )
            if use_bed and bed is not None:
                command_args.extend(["-L", str(bed)])
            stages.append({"stage": "call", "tool": "gatk", "command": _quote(command_args), "expect": vcf})
    elif caller == "mutect2":
        by_role = {sample["role"]: sample for sample in samples}
        tumor = by_role["tumor"]
        normal = by_role["normal"]
        command_args = [
            caller_bin, "Mutect2", "-R", str(fasta),
            "-I", str(bam_of[tumor["sm"]]), "-I", str(bam_of[normal["sm"]]),
            "-normal", normal["sm"], "-O", str(vcf),
        ]
        if use_bed and bed is not None:
            command_args.extend(["-L", str(bed)])
        stages.append({"stage": "call", "tool": "gatk", "command": _quote(command_args), "expect": vcf})
    else:
        mpileup = [caller_bin, "mpileup", "-f", str(fasta), "-Ou"]
        if use_bed and bed is not None:
            mpileup.extend(["-R", str(bed)])
        mpileup.append(str(ordered[0]))
        call = [caller_bin, "call", "-mv", "-Ov", "-o", str(vcf)]
        stages.append({
            "stage": "call",
            "tool": "bcftools",
            "command": "set -o pipefail; " + _quote(mpileup) + " | " + _quote(call),
            "expect": vcf,
        })
    if os.environ.get("ZS_WGS_DRY_RUN", "").strip().lower() in {"1", "true", "yes"}:
        _write_stages(out, stages)
        print("演练停止，未执行比对或呼叫，没有变异结果。")
        raise SystemExit(2)
    for stage in stages:
        print(f"--- {stage['stage']} {stage['tool']} ---", flush=True)
        _run_shell(str(stage["command"]))
        _require_output(stage.get("expect"))
    if needs_align:
        called = f"比对：{aligner_name} mem（{prefix}）。"
    else:
        called = "输入是已比对 BAM，未重新比对。"
    called += "排序索引：samtools。"
    if caller == "haplotypecaller":
        called += "呼叫：GATK HaplotypeCaller。" + shard_note
    elif caller == "mutect2":
        called += "呼叫：GATK Mutect2（肿瘤/正常）。"
    else:
        if method == "bcftools":
            called += "呼叫：bcftools call（本次点名 bcftools）。"
        else:
            called += "呼叫：bcftools call。GATK 不在环境中，且本次没有点名 GATK，按文档回退到 bcftools。点名 GATK 或 Mutect2 时不会回退。"
    called += f"参考：{refs['species']}/{refs['build']}。"
    if assay == "wes" and bed is not None:
        called += f"靶区 BED：{bed.name}，已传给呼叫器，并据此计算 on-target。"
    elif assay == "wes":
        called += "没有靶区 BED，WES 呼叫未限制区间，不算 on-target。"
    shutil.copyfile(vcf, out / "calls.vcf")
    _write_stages(out, stages)
    return variant_qc(data, out, assay, src=out / "calls.vcf", produced=True, note=called)


def variant_entry(data: Path, out: Path, assay: str) -> list[dict]:
    pipeline = f"{assay}-v1"
    method = _norm_method(requested_method(data))
    samples = _collect_samples(data, pipeline)
    prepared, somatic = _classify_samples(data, pipeline, method, samples)
    if prepared and _list_vcfs(data):
        raise SystemExit(f"{pipeline} 同时有已呼叫 VCF 和 FASTQ/BAM。请只提交一种输入。不会把已有 VCF 当成这次呼叫的结果。")
    if prepared:
        return _call_variants(data, out, assay, pipeline, method, prepared, somatic)
    if method not in _SUMMARY_METHODS:
        raise SystemExit(f"{pipeline} 请求了 {method}，但目录里没有 FASTQ 或 BAM。已呼叫 VCF 不会被重新呼叫。")
    return variant_qc(data, out, assay)


def wgs(data: Path, out: Path) -> list[dict]:
    return variant_entry(data, out, "wgs")


def wes(data: Path, out: Path) -> list[dict]:
    return variant_entry(data, out, "wes")


def protein_design(data: Path, out: Path) -> list[dict]:
    from gpu_infer import run_pipeline

    return run_pipeline("protein-design-v1", data, out, write_report_file=True)


def sc_foundation(data: Path, out: Path) -> list[dict]:
    from gpu_infer import run_pipeline

    return run_pipeline("sc-foundation-v1", data, out, write_report_file=True)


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
    "sc-annotation-v1": sc_annotation,
    "sc-batch-v1": sc_batch,
    "spatial-tx-v1": spatial_tx,
    "spatial-neighbors-v1": spatial_neighbors,
    "spatial-stats-v1": spatial_stats,
    "spatial-domains-v1": spatial_domains,
    "spatial-comm-v1": spatial_comm,
    "perturb-seq-v1": perturb,
    "spatial-deconv-v1": spatial_deconv,
    "cancer-cnv-v1": cancer_cnv,
    "enhancer-gene-v1": enhancer_gene,
    "chromatin-state-v1": chromatin_state,
    "infercnv-v1": infercnv,
    "hic-v1": hic,
    "scatac-multiome-v1": scatac,
    "longread-v1": longread,
    "gwas-v1": gwas,
    "wgs-v1": wgs,
    "wes-v1": wes,
    "protein-design-v1": protein_design,
    "sc-foundation-v1": sc_foundation,
}

import host_offload

host_offload.bind(globals())
RUNNERS.update(host_offload.HOST_RUNNERS)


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
    refuse_missing_tool(chosen, data)
    runner = RUNNERS.get(chosen)
    if runner is None:
        raise SystemExit(f"{chosen} 没有天河分析脚本。生产环境不会返回占位结果。")
    global PLAN_SEED
    PLAN_SEED = resolve_plan_seed(data)
    outputs = runner(data, out)
    scipy_version = ""
    if _scipy_hypergeom is not None:
        try:
            import scipy  # type: ignore

            scipy_version = str(scipy.__version__)
        except Exception:  # pragma: no cover - version probe only
            scipy_version = "unknown"
    manifest = {
        "pipelineId": chosen,
        "runner": "tianhe-yh",
        "python": sys.version.split()[0],
        "scipy": _scipy_hypergeom is not None,
        "scipyVersion": scipy_version,
        # The seed that kmeans really used: the plan seed when shipped, else the legacy constant.
        "seed": PLAN_SEED if PLAN_SEED is not None else FALLBACK_SEED,
        "seedSource": "plan" if PLAN_SEED is not None else "fallback-constant",
        "outputs": outputs,
    }
    (out / "outputs.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    lines = ["id\tpath\tkind\tbytes\tsha256"]
    for item in outputs:
        path = out / item["path"]
        digest = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else ""
        lines.append(
            f"{item['id']}\t{item['path']}\t{item['kind']}\t{path.stat().st_size if path.is_file() else 0}\t{digest}"
        )
    (out / "MANIFEST.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"pipeline={chosen} outputs={len(outputs)} scipy={scipy_version or False}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main(sys.argv))
    except BrokenPipeError:
        raise SystemExit(0)
