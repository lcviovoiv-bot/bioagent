"""Tianhe runners for analyses that used to execute inside the production Next.js process.

Each function reads staged files under ``data/in`` and writes real tables (and, for
plot-agent, an SVG whose coordinates come from those tables). Nothing here invents
a placeholder result. Network-only SKUs are intentionally absent: the compute
nodes have no route to PubMed, UniProt, GEO, ClinVar, PDB, AlphaFold, or openFDA.
"""

from __future__ import annotations

import ast
import math
import os
import re
from pathlib import Path

_NS: dict = {}

READ_NAME = re.compile(r"\.(fastq|fq|bam|cram|sam|vcf)(\.gz)?$", re.I)
IUPAC = {
    "A": "A",
    "C": "C",
    "G": "G",
    "T": "T",
    "U": "T",
    "R": "AG",
    "Y": "CT",
    "S": "GC",
    "W": "AT",
    "K": "GT",
    "M": "AC",
    "B": "CGT",
    "D": "AGT",
    "H": "ACT",
    "V": "ACG",
    "N": "ACGT",
}
AA = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG"
BASE = "TCAG"
PLOT_AGENT_KINDS = {"volcano", "bar", "scatter", "ma_plot"}


def bind(ns: dict) -> None:
    _NS.update(ns)


def _fn(name: str):
    fn = _NS.get(name)
    if fn is None:
        raise SystemExit(f"天河分析尚未绑定 {name}")
    return fn


def _report(out: Path, title: str, body: str) -> None:
    (out / "REPORT.md").write_text(f"# {title}\n\n{body.rstrip()}\n", encoding="utf-8")


def _inputs(data: Path) -> list[Path]:
    folder = data / "in"
    if not folder.is_dir():
        return []
    return [path for path in folder.iterdir() if path.is_file()]


def _refuse_reads(data: Path, message: str) -> None:
    for path in _inputs(data):
        if READ_NAME.search(path.name):
            raise SystemExit(message)


def _fasta_records(path: Path) -> list[tuple[str, str]]:
    records: list[tuple[str, str]] = []
    name = ""
    chunks: list[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith(">"):
            if name or chunks:
                records.append((name or "seq", "".join(chunks)))
            name = line[1:].split()[0] or "seq"
            chunks = []
        else:
            chunks.append(line.strip())
    if name or chunks:
        records.append((name or "seq", "".join(chunks)))
    return records


def _dna(seq: str) -> str:
    return re.sub(r"[^ACGT]", "", seq.upper().replace("U", "T"))


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(cur[-1] + 1, prev[j] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _revcomp(seq: str) -> str:
    table = str.maketrans("ACGT", "TGCA")
    return seq.translate(table)[::-1]


def _mean(xs: list[float]) -> float:
    return sum(xs) / len(xs) if xs else 0.0


def _shannon(counts: list[float]) -> float:
    total = sum(counts)
    if total <= 0:
        return 0.0
    entropy = 0.0
    for count in counts:
        if count <= 0:
            continue
        p = count / total
        entropy -= p * math.log2(p)
    return entropy


def _simpson(counts: list[float]) -> float:
    total = sum(counts)
    if total <= 0:
        return 0.0
    return 1 - sum((count / total) ** 2 for count in counts)


def _protocol_index() -> Path:
    env = os.environ.get("BIOGENIUS_PROTOCOL_INDEX", "").strip()
    candidates = [Path(env)] if env else []
    here = Path(__file__).resolve()
    candidates += [here.parent / "protocols" / "index.tsv", here.parents[2] / "data" / "protocols" / "index.tsv"]
    for path in candidates:
        if path.is_file():
            return path
    raise SystemExit("离线方案索引不在计算节点上。不会改去抓取网站。")


def _task_text(data: Path, keys: list[str]) -> str:
    return str(_fn("requested_field")(data, "ZS_METHOD", keys) or "")


def physiology(data: Path, out: Path) -> list[dict]:
    rhythm = _fn("find_input")(data, ["rhythm.tsv"])
    groups = _fn("find_input")(data, ["groups.tsv"])
    if rhythm is None and groups is None:
        raise SystemExit("生理分析需要 rhythm.tsv（hour, value）或 groups.tsv（group, value）。")
    outputs: list[dict] = []
    notes: list[str] = []
    if rhythm is not None:
        header, rows = _fn("read_table")(rhythm)
        hi = _fn("col")(header, ["hour", "time"])
        vi = _fn("col")(header, ["value", "signal"])
        if hi < 0 or vi < 0:
            raise SystemExit("rhythm.tsv 需要 hour 与 value 列。")
        time = [_fn("num")(row[hi]) for row in rows]
        value = [_fn("num")(row[vi]) for row in rows]
        if any(math.isnan(n) for n in time + value):
            raise SystemExit("rhythm.tsv 的 hour 与 value 必须是数字。")
        if len(time) < 8:
            raise SystemExit("余弦节律拟合至少需要 8 个时间点。")
        omega = 2 * math.pi / 24
        cos = [math.cos(omega * t) for t in time]
        sin = [math.sin(omega * t) for t in time]
        n = float(len(time))
        xtx = [
            [n, sum(cos), sum(sin)],
            [sum(cos), sum(c * c for c in cos), sum(c * s for c, s in zip(cos, sin))],
            [sum(sin), sum(s * c for s, c in zip(sin, cos)), sum(s * s for s in sin)],
        ]
        xty = [sum(value), sum(c * y for c, y in zip(cos, value)), sum(s * y for s, y in zip(sin, value))]
        beta = _solve3(xtx, xty)
        mesor, amplitude = beta[0], math.hypot(beta[1], beta[2])
        phase = math.atan2(-beta[2], beta[1])
        y_mean = _mean(value)
        sst = sum((v - y_mean) ** 2 for v in value) or 1.0
        sse = sum((v - (mesor + beta[1] * math.cos(omega * t) + beta[2] * math.sin(omega * t))) ** 2 for t, v in zip(time, value))
        r2 = 1 - sse / sst
        _fn("write_tsv")(
            out / "cosinor.tsv",
            ["mesor", "amplitude", "phase", "r2", "period"],
            [[f"{mesor:.4f}", f"{amplitude:.4f}", f"{phase:.4f}", f"{r2:.4f}", "24"]],
        )
        notes.append(f"余弦节律（周期 24）R²={r2:.3f}，振幅 {amplitude:.3f}，中值 {mesor:.3f}。")
        outputs.append({"id": "physiology.cosinor", "path": "cosinor.tsv", "kind": "table"})
    if groups is not None:
        header, rows = _fn("read_table")(groups)
        gi = _fn("col")(header, ["group"])
        vi = _fn("col")(header, ["value", "signal"])
        if gi < 0 or vi < 0:
            raise SystemExit("groups.tsv 需要 group 与 value 列。")
        buckets: dict[str, list[float]] = {}
        for row in rows:
            value = _fn("num")(row[vi])
            if row[gi] and not math.isnan(value):
                buckets.setdefault(row[gi], []).append(value)
        names = [name for name in buckets if len(buckets[name]) >= 2]
        if len(names) < 2:
            raise SystemExit("分组比较至少需要 2 组，每组至少 2 个观测。")
        a, b = names[0], names[1]
        diff = _mean(buckets[b]) - _mean(buckets[a])
        _t, p = _fn("welch")(buckets[b], buckets[a])
        _fn("write_tsv")(
            out / "anova.tsv",
            ["a", "b", "diff", "p", "padj"],
            [[a, b, f"{diff:.4f}", f"{p:.3e}", f"{p:.3e}"]],
        )
        notes.append(f"分组 {b} 相对 {a}，差值 {diff:.3f}，Welch p={p:.3e}。")
        outputs.append({"id": "physiology.anova", "path": "anova.tsv", "kind": "table"})
    _fn("write_tsv")(out / "result.tsv", ["note"], [[note] for note in notes])
    outputs.append({"id": "physiology.result", "path": "result.tsv", "kind": "table"})
    _report(out, "生理信号", " ".join(notes) + " 固定 24 h 余弦回归，分组用 Welch。不是影像分割。")
    return outputs


def _solve3(a: list[list[float]], b: list[float]) -> list[float]:
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(3):
        div = m[col][col] or 1e-12
        for c in range(col, 4):
            m[col][c] /= div
        for r in range(3):
            if r == col:
                continue
            factor = m[r][col]
            for c in range(col, 4):
                m[r][c] -= factor * m[col][c]
    return [m[0][3], m[1][3], m[2][3]]


def tf_motif(data: Path, out: Path) -> list[dict]:
    fasta = _fn("require_input")(data, ["sequences.fasta", "sequences.fa"], "motif 扫描需要 sequences.fasta 和 motifs.tsv。")
    motifs = _fn("require_input")(data, ["motifs.tsv"], "motif 扫描需要 motifs.tsv（name, iupac）。")
    records = [(name, _dna(seq)) for name, seq in _fasta_records(fasta)]
    total = sum(len(seq) for _name, seq in records)
    if len(records) > 500 or total > 200_000:
        raise SystemExit(f"序列合计 {total} bp、{len(records)} 条，超过上限（500 条或 200000 bp）。这不是全基因组 HOMER。")
    header, rows = _fn("read_table")(motifs)
    ni = _fn("col")(header, ["name", "motif", "id"])
    mi = _fn("col")(header, ["iupac", "pattern"])
    if ni < 0 or mi < 0:
        raise SystemExit("motifs.tsv 需要 name 与 iupac 列。")
    if len(rows) > 32:
        raise SystemExit("motif 超过 32 个。")
    hits: list[list[object]] = []
    for row in rows:
        pattern = (row[mi] or "").upper().replace("U", "T")
        if len(pattern) > 40:
            raise SystemExit(f"motif {row[ni]} 长 {len(pattern)} bp，上限 40。")
        if len(pattern) < 4:
            raise SystemExit("motif 至少 4 bp。")
        for name, seq in records:
            hits.extend(_scan(row[ni], name, seq, pattern, "+"))
            for hit in _scan(row[ni], name, _revcomp(seq), pattern, "-"):
                pos = len(seq) - int(hit[2]) - len(pattern) + 2
                hits.append([hit[0], hit[1], pos, "-", hit[4]])
    _fn("write_tsv")(out / "hits.tsv", ["motif", "sequence", "pos", "strand", "match"], hits)
    _report(out, "转录因子 motif", f"扫描 {len(records)} 条序列、{len(rows)} 个 IUPAC motif，命中 {len(hits)} 处。不是 HOMER。")
    return [{"id": "motif.hits", "path": "hits.tsv", "kind": "table"}]


def _scan(motif: str, seq_id: str, seq: str, pattern: str, strand: str) -> list[list[object]]:
    hits = []
    for i in range(0, len(seq) - len(pattern) + 1):
        if all(seq[i + k] in IUPAC.get(pattern[k], "") for k in range(len(pattern))):
            hits.append([motif, seq_id, i + 1, strand, seq[i : i + len(pattern)]])
    return hits


def crispr_edit(data: Path, out: Path) -> list[dict]:
    return _crispr(data, out, "CRISPR 编辑结局")


def _crispr(data: Path, out: Path, title: str) -> list[dict]:
    ref_path = _fn("require_input")(data, ["reference.fasta", "reference.fa"], "需要 reference.fasta 和 clones.tsv。")
    clones_path = _fn("require_input")(data, ["clones.tsv"], "需要 clones.tsv（id, sequence）。")
    records = _fasta_records(ref_path)
    if not records:
        raise SystemExit("reference.fasta 里没有序列。")
    ref = _dna(records[0][1])
    if len(ref) > 500:
        raise SystemExit(f"参考序列 {len(ref)} bp，超过 500 bp。长扩增子不在这个入口计算。")
    header, rows = _fn("read_table")(clones_path)
    ii = _fn("col")(header, ["id", "clone", "name"])
    si = _fn("col")(header, ["sequence", "seq", "read"])
    if ii < 0 or si < 0:
        raise SystemExit("clones.tsv 需要 id 与 sequence 列。")
    if len(rows) > 64:
        raise SystemExit(f"克隆 {len(rows)} 条，上限 64。")
    body = []
    counts = {"unedited": 0, "substitution": 0, "indel": 0}
    for row in rows:
        seq = _dna(row[si] or "")
        if len(seq) > 500:
            raise SystemExit(f"克隆 {row[ii]} 长 {len(seq)} bp，超过 500 bp。")
        dist = _levenshtein(ref, seq) if seq else len(ref)
        if dist == 0:
            kind = "unedited"
        elif len(seq) == len(ref):
            kind = "substitution"
        else:
            kind = "indel"
        counts[kind] += 1
        body.append([row[ii], kind, str(dist)])
    _fn("write_tsv")(out / "edits.tsv", ["id", "kind", "distance"], body)
    _report(
        out,
        title,
        f"参考 {len(ref)} bp，克隆 {len(body)} 条：未编辑 {counts['unedited']}，替换 {counts['substitution']}，indel {counts['indel']}。编辑距离分类，不是全基因组脱靶。",
    )
    return [{"id": "crispr.edits", "path": "edits.tsv", "kind": "table"}]


def bioengineering(data: Path, out: Path) -> list[dict]:
    mode = _task_text(data, ["mode", "analysis", "kind"])
    if mode and mode not in {"crispr", "edit", "outcome", "edits"}:
        raise SystemExit("生物工程只复用短扩增子编辑结局。钙成像、迁移、释药、肌纤维、神经轨迹和全细胞 ODE 已拒绝。")
    return _crispr(data, out, "生物工程编辑结局")


def tcr_bcr(data: Path, out: Path) -> list[dict]:
    _refuse_reads(data, "TCR/BCR 只接受已导出的克隆型表。不接受 FASTQ / BAM。")
    src = _fn("require_input")(data, ["clones.tsv", "clonotypes.tsv", "repertoire.tsv"], "需要克隆型表（sample, clone, count）。")
    header, rows = _fn("read_table")(src)
    si = _fn("col")(header, ["sample", "id"])
    ci = _fn("col")(header, ["clone", "cdr3", "clonotype"])
    ni = _fn("col")(header, ["count", "reads", "frequency", "n"])
    if si < 0 or ci < 0 or ni < 0:
        raise SystemExit("克隆型表需要 sample、clone、count 列。")
    by_sample: dict[str, dict[str, float]] = {}
    for row in rows:
        count = _fn("num")(row[ni])
        if not row[si] or not row[ci] or math.isnan(count) or count < 0:
            continue
        clones = by_sample.setdefault(row[si], {})
        clones[row[ci]] = clones.get(row[ci], 0) + count
    if not by_sample:
        raise SystemExit("没有可用的克隆型计数。")
    body = []
    for sample, clones in by_sample.items():
        counts = list(clones.values())
        total = sum(counts) or 1
        top = max(clones.items(), key=lambda item: item[1])
        body.append([sample, str(len(clones)), str(int(total)), top[0], f"{top[1] / total:.4f}", f"{_shannon(counts):.4f}", f"{_simpson(counts):.4f}"])
    _fn("write_tsv")(out / "diversity.tsv", ["sample", "n_clones", "total", "top_clone", "top_fraction", "shannon", "simpson"], body)
    _report(out, "TCR/BCR 组库", f"{len(body)} 个样本的克隆型频率、Shannon 与 Simpson。不是 MiXCR。")
    return [{"id": "tcr.diversity", "path": "diversity.tsv", "kind": "table"}]


def metagenome(data: Path, out: Path) -> list[dict]:
    _refuse_reads(data, "宏基因组这里只接受物种丰度表。FASTQ 组装未接通。")
    src = _fn("require_input")(data, ["abundance.tsv", "taxa.tsv", "otu.tsv"], "需要物种丰度表。")
    header, rows = _fn("read_table")(src)
    samples = header[1:]
    if len(rows) > 20_000 or len(samples) > 200:
        raise SystemExit(f"丰度表 {len(rows)} × {len(samples)}，上限 20000 × 200。")
    matrix = []
    taxa = []
    for row in rows:
        vals = [_fn("num")(cell, 0.0) for cell in row[1 : len(samples) + 1]]
        if not row[0]:
            continue
        taxa.append(row[0])
        matrix.append([0.0 if math.isnan(v) else max(0.0, v) for v in vals])
    totals = [sum(matrix[i][j] for i in range(len(matrix))) or 1.0 for j in range(len(samples))]
    relative = []
    for i, taxon in enumerate(taxa):
        for j, sample in enumerate(samples):
            relative.append([taxon, sample, f"{matrix[i][j] / totals[j]:.6f}"])
    diversity = []
    for j, sample in enumerate(samples):
        counts = [matrix[i][j] for i in range(len(matrix))]
        top_i = max(range(len(counts)), key=lambda i: counts[i]) if counts else 0
        diversity.append([sample, f"{_shannon(counts):.4f}", taxa[top_i], f"{counts[top_i] / totals[j]:.4f}"])
    _fn("write_tsv")(out / "relative.tsv", ["taxon", "sample", "relative"], relative)
    _fn("write_tsv")(out / "diversity.tsv", ["sample", "shannon", "top_taxon", "top_fraction"], diversity)
    _report(out, "宏基因组丰度", f"{len(samples)} 个样本、{len(taxa)} 个分类单元的相对丰度与 Shannon。不是 Kraken 或 HUMAnN。")
    return [
        {"id": "metagenome.relative", "path": "relative.tsv", "kind": "table"},
        {"id": "metagenome.diversity", "path": "diversity.tsv", "kind": "table"},
    ]


def tumor_mut(data: Path, out: Path) -> list[dict]:
    _refuse_reads(data, "肿瘤突变套餐只汇总已经给出的突变表。已呼叫 VCF 请提交 wgs-v1 或 wes-v1。")
    src = _fn("require_input")(data, ["mutations.tsv", "maf.tsv", "variants.tsv"], "需要突变表（sample, gene, class）。")
    header, rows = _fn("read_table")(src)
    si = _fn("col")(header, ["sample", "tumor", "id"])
    gi = _fn("col")(header, ["gene", "hugo", "symbol"])
    ci = _fn("col")(header, ["class", "variant_class", "consequence", "type"])
    if si < 0 or gi < 0 or ci < 0:
        raise SystemExit("突变表需要 sample、gene、class 列。")
    by_class: dict[str, int] = {}
    by_gene: dict[str, int] = {}
    by_sample: dict[str, int] = {}
    used = 0
    for row in rows:
        if not row[si] or not row[gi] or not row[ci]:
            continue
        used += 1
        by_class[row[ci]] = by_class.get(row[ci], 0) + 1
        by_gene[row[gi]] = by_gene.get(row[gi], 0) + 1
        by_sample[row[si]] = by_sample.get(row[si], 0) + 1
    if used < 1:
        raise SystemExit("突变表没有完整的 sample/gene/class 行。")
    gene_rows = sorted(by_gene.items(), key=lambda item: (-item[1], item[0]))
    _fn("write_tsv")(out / "by_class.tsv", ["class", "n"], [[name, str(count)] for name, count in by_class.items()])
    _fn("write_tsv")(out / "by_gene.tsv", ["gene", "n"], [[name, str(count)] for name, count in gene_rows])
    _fn("write_tsv")(out / "by_sample.tsv", ["sample", "n"], [[name, str(count)] for name, count in by_sample.items()])
    _report(out, "肿瘤突变汇总", f"汇总 {used} 条突变、{len(by_gene)} 个基因。出现最多的基因是 {gene_rows[0][0]}。不重新比对，不给用药建议。")
    return [
        {"id": "tumor.class", "path": "by_class.tsv", "kind": "table"},
        {"id": "tumor.gene", "path": "by_gene.tsv", "kind": "table"},
        {"id": "tumor.sample", "path": "by_sample.tsv", "kind": "table"},
    ]


def bacterial(data: Path, out: Path) -> list[dict]:
    _refuse_reads(data, "细菌基因组注释和 FASTQ 未接通。这里只接受生长曲线或菌落计数表。")
    growth = _fn("find_input")(data, ["growth.tsv", "od.tsv"])
    if growth is not None:
        header, rows = _fn("read_table")(growth)
        si = _fn("col")(header, ["sample", "culture", "id"])
        ti = _fn("col")(header, ["time_h", "time", "hour"])
        oi = _fn("col")(header, ["od", "od600", "value"])
        if si < 0 or ti < 0 or oi < 0:
            raise SystemExit("growth.tsv 需要 sample、time_h、od 列。")
        series: dict[str, list[tuple[float, float]]] = {}
        for row in rows:
            t = _fn("num")(row[ti])
            od = _fn("num")(row[oi])
            if row[si] and not math.isnan(t) and not math.isnan(od) and od > 0:
                series.setdefault(row[si], []).append((t, od))
        body = []
        for sample, points in series.items():
            if len(points) < 3:
                continue
            points.sort()
            xs = [t for t, _od in points]
            ys = [math.log2(od) for _t, od in points]
            mx, my = _mean(xs), _mean(ys)
            num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
            den = sum((x - mx) ** 2 for x in xs)
            slope = num / den if den else 0
            doubling = f"{1 / slope:.4f}" if slope > 0 else ""
            body.append([sample, doubling, str(len(points))])
        if not body:
            raise SystemExit("每个培养至少需要 3 个 OD>0 的时间点。")
        _fn("write_tsv")(out / "growth_fit.tsv", ["sample", "doubling_h", "n"], body)
        _report(out, "生长曲线", f"{len(body)} 条生长曲线已拟合倍增时间（小时）。对 log2(OD) 对时间做线性回归。")
        return [{"id": "bacterial.growth", "path": "growth_fit.tsv", "kind": "table"}]
    colonies = _fn("require_input")(data, ["colonies.tsv", "counts.tsv"], "需要 growth.tsv 或 colonies.tsv。")
    header, rows = _fn("read_table")(colonies)
    gi = _fn("col")(header, ["group", "condition", "sample"])
    ci = _fn("col")(header, ["count", "cfu", "value"])
    if gi < 0 or ci < 0:
        raise SystemExit("colonies.tsv 需要 group 与 count 列。")
    buckets: dict[str, list[float]] = {}
    for row in rows:
        value = _fn("num")(row[ci])
        if row[gi] and not math.isnan(value):
            buckets.setdefault(row[gi], []).append(value)
    names = [name for name in buckets if len(buckets[name]) >= 2]
    if len(names) < 2:
        raise SystemExit("菌落计数至少需要两组、每组 2 个数值。")
    diff = _mean(buckets[names[1]]) - _mean(buckets[names[0]])
    _t, p = _fn("welch")(buckets[names[1]], buckets[names[0]])
    _fn("write_tsv")(out / "colonies.tsv", ["group_a", "group_b", "diff", "pvalue"], [[names[0], names[1], f"{diff:.4f}", f"{p:.3e}"]])
    _report(out, "菌落计数", f"{names[1]} 相对 {names[0]}，差值 {diff:.3f}，p={p:.3e}。")
    return [{"id": "bacterial.colonies", "path": "colonies.tsv", "kind": "table"}]


def cell_free(data: Path, out: Path) -> list[dict]:
    _refuse_reads(data, "无细胞表达只比较产量表。不做序列设计。")
    src = _fn("require_input")(data, ["yields.tsv", "expression.tsv", "table.tsv"], "需要产量表（condition, yield）。")
    header, rows = _fn("read_table")(src)
    ci = _fn("col")(header, ["condition", "group", "sample"])
    yi = _fn("col")(header, ["yield", "value", "ug", "rlu"])
    if ci < 0 or yi < 0:
        raise SystemExit("产量表需要 condition 与 yield 列。")
    buckets: dict[str, list[float]] = {}
    for row in rows:
        value = _fn("num")(row[yi])
        if row[ci] and not math.isnan(value):
            buckets.setdefault(row[ci], []).append(value)
    names = [name for name in buckets if len(buckets[name]) >= 2]
    if len(names) < 2:
        raise SystemExit("至少两个条件，每个条件至少 2 个产量。")
    diff = _mean(buckets[names[1]]) - _mean(buckets[names[0]])
    _t, p = _fn("welch")(buckets[names[1]], buckets[names[0]])
    _fn("write_tsv")(out / "yields_compare.tsv", ["condition_a", "condition_b", "diff", "pvalue"], [[names[0], names[1], f"{diff:.4f}", f"{p:.3e}"]])
    _report(out, "无细胞产量", f"{names[1]} 相对 {names[0]} 的产量差 {diff:.3f}，p={p:.3e}。Welch，先出现的条件作为对照。")
    return [{"id": "cellfree.welch", "path": "yields_compare.tsv", "kind": "table"}]


def heritability(data: Path, out: Path) -> list[dict]:
    mode = _task_text(data, ["method", "tool"])
    if mode and mode not in {"ols", "table"}:
        raise SystemExit(f"请求了 {mode}。遗传度这里只对用户给出的 LD score 做最小二乘，不下载参考 LD，也不是 ldsc / GCTA。")
    _refuse_reads(data, "遗传度这里不读 VCF 或基因型。")
    stats = _fn("require_input")(data, ["sumstats.tsv", "summary_stats.tsv", "gwas.tsv"], "需要 summary statistics。")
    scores = _fn("require_input")(data, ["ldscores.tsv", "ld_scores.tsv", "ldscore.tsv"], "缺少离线 LD score 表。不会下载 1000 Genomes LD。")
    sheader, srows = _fn("read_table")(stats)
    lheader, lrows = _fn("read_table")(scores)
    snp_i = _fn("col")(sheader, ["snp", "rsid", "id"])
    z_i = _fn("col")(sheader, ["z", "zscore"])
    n_i = _fn("col")(sheader, ["n", "neff"])
    l_snp = _fn("col")(lheader, ["snp", "rsid", "id"])
    l2_i = _fn("col")(lheader, ["ldscore", "lds", "l2", "ld"])
    if snp_i < 0 or l_snp < 0 or l2_i < 0 or n_i < 0 or z_i < 0:
        raise SystemExit("summary statistics 需要 snp、z、n；LD score 表需要 snp 与 ldscore。")
    l2_of = {}
    for row in lrows:
        value = _fn("num")(row[l2_i])
        if row[l_snp] and not math.isnan(value) and value >= 0:
            l2_of[row[l_snp]] = value
    points = []
    for row in srows:
        l2 = l2_of.get(row[snp_i])
        z = _fn("num")(row[z_i])
        n = _fn("num")(row[n_i])
        if l2 is None or math.isnan(z) or math.isnan(n) or n <= 0:
            continue
        points.append((l2, z * z, n))
    if len(points) < 4:
        raise SystemExit("同时有 LD score、卡方和样本量的 SNP 少于 4 个。")
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    mx, my = _mean(xs), _mean(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    if sxx == 0:
        raise SystemExit("LD score 没有变异，无法估计斜率。")
    slope = sxy / sxx
    intercept = my - slope * mx
    ns = sorted(p[2] for p in points)
    n_med = ns[len(ns) // 2]
    h2 = (slope * len(points)) / n_med
    _fn("write_tsv")(
        out / "h2.tsv",
        ["h2", "intercept", "slope", "n_snps", "n", "m"],
        [[f"{h2:.4f}", f"{intercept:.4f}", f"{slope:.4f}", str(len(points)), f"{n_med:.0f}", str(len(points))]],
    )
    _report(out, "表级遗传度", f"对上 {len(points)} 个 SNP。h2={h2:.4f}，截距={intercept:.4f}。卡方来自 z²，对用户给出的 LD score 做最小二乘。不是 ldsc。")
    return [{"id": "heritability.h2", "path": "h2.tsv", "kind": "table"}]


def protocols_lookup(data: Path, out: Path) -> list[dict]:
    mode = _task_text(data, ["method", "tool"])
    if mode and mode not in {"index", "offline"}:
        raise SystemExit("实验方案检索只查仓库内离线索引。抓取网页未接通。")
    query_path = _fn("find_input")(data, ["query.txt", "protocol_query.txt"])
    query = ""
    if query_path is not None:
        query = next((line.strip() for line in query_path.read_text(encoding="utf-8").splitlines() if line.strip() and not line.startswith("#")), "")
    if not query:
        raise SystemExit("需要查询词（query.txt）。空查询不会返回整库。")
    if re.search(r"crawl|scrape|wget|curl|protocols\.io|https?://", query, re.I):
        raise SystemExit("实验方案检索只查仓库内离线索引。抓取网页未接通。")
    index = _protocol_index()
    header, rows = _fn("read_table")(index)
    id_i = _fn("col")(header, ["id"])
    title_i = _fn("col")(header, ["title"])
    source_i = _fn("col")(header, ["source"])
    key_i = _fn("col")(header, ["keywords"])
    summary_i = _fn("col")(header, ["summary"])
    if id_i < 0 or title_i < 0:
        raise SystemExit("离线方案索引缺少 id 或 title。")
    tokens = query.lower().split()
    hits = []
    for row in rows:
        haystack = " ".join(row[i] if i >= 0 else "" for i in (id_i, title_i, key_i, summary_i)).lower()
        if all(token in haystack for token in tokens):
            hits.append(row)
    if not hits:
        raise SystemExit("离线索引没有命中。不会抓取 protocols.io，也不返回占位方案。")
    hits.sort(key=lambda row: row[id_i])
    body = [[row[id_i], row[title_i] if title_i >= 0 else "", row[source_i] if source_i >= 0 else "", row[summary_i] if summary_i >= 0 else ""] for row in hits]
    _fn("write_tsv")(out / "protocols.tsv", ["id", "title", "source", "summary"], body)
    _report(out, "离线方案", f"离线索引命中 {len(body)} 条：{'、'.join(row[0] for row in body)}。")
    return [{"id": "protocols.hits", "path": "protocols.tsv", "kind": "table"}]


def tme_immune(data: Path, out: Path) -> list[dict]:
    mode = _task_text(data, ["method", "tool"])
    blocked = {"cibersort", "cibersortx", "xcell", "epic", "quantiseq", "mcp-counter"}
    if mode in blocked:
        raise SystemExit(f"请求了 {mode}。本步骤只用离线免疫签名，不调用该服务，也不返回假的细胞比例。")
    counts = _fn("require_input")(data, ["counts.tsv", "expression.tsv", "matrix.tsv"], "免疫刻画需要基因×样本表达矩阵。")
    uploaded = _fn("find_input")(data, ["signatures.tsv", "immune_signatures.tsv"])
    sig_path = uploaded or (_fn("geneset_dir")(data) / "immune_signatures.tsv")
    if not sig_path.is_file():
        raise SystemExit("缺少免疫签名表。不会调用 CIBERSORTx。")
    sheader, srows = _fn("read_table")(sig_path)
    sig_i = _fn("col")(sheader, ["signature", "set", "celltype"])
    gene_i = _fn("col")(sheader, ["gene", "symbol"])
    if sig_i < 0 or gene_i < 0:
        raise SystemExit("免疫签名表需要 signature 与 gene 列。")
    signatures: dict[str, list[str]] = {}
    for row in srows:
        if row[sig_i] and row[gene_i]:
            signatures.setdefault(row[sig_i], []).append(row[gene_i].upper())
    cheader, crows = _fn("read_table")(counts)
    samples = cheader[1:]
    gene_at = {row[0].upper(): [_fn("num")(cell, 0.0) for cell in row[1 : len(samples) + 1]] for row in crows if row[0]}
    used = {name: [gene for gene in genes if gene in gene_at] for name, genes in signatures.items()}
    used = {name: genes for name, genes in used.items() if genes}
    if "Cytotoxic" not in used or "TAM" not in used:
        raise SystemExit("矩阵里对不上 Cytotoxic 或 TAM 签名基因。")
    names = list(used)
    body = []
    for j, sample in enumerate(samples):
        scores = []
        for name in names:
            genes = used[name]
            scores.append(sum(math.log1p(max(0.0, gene_at[gene][j])) for gene in genes) / len(genes))
        cyto = scores[names.index("Cytotoxic")]
        tam = scores[names.index("TAM")]
        body.append([sample, *[f"{score:.4f}" for score in scores], "immune_hot" if cyto >= tam else "immune_cold"])
    _fn("write_tsv")(out / "immune_phenotype.tsv", ["sample", *names, "phenotype"], body)
    hot = sum(1 for row in body if row[-1] == "immune_hot")
    _report(out, "免疫签名", f"{len(body)} 个样本里 {hot} 个 immune_hot。比较 Cytotoxic 与 TAM 的 log1p 均值。不是 CIBERSORTx。")
    return [{"id": "tme.phenotype", "path": "immune_phenotype.tsv", "kind": "table"}]


def synbio_circuit(data: Path, out: Path) -> list[dict]:
    mode = _task_text(data, ["mode", "analysis", "kind"])
    if mode and re.search(r"simul|sbml|circuit|optim|barcode", mode):
        raise SystemExit("合成生物学回路这里只统计短序列的 GC 和密码子。仿真和密码子优化已拒绝。")
    for path in _inputs(data):
        if re.search(r"\.(sbml|xml|fastq|fq|bam|gb)(\.gz)?$", path.name, re.I):
            raise SystemExit(f"不接受 {path.name}。")
    fasta = _fn("find_input")(data, ["sequences.fasta", "sequences.fa"])
    table = _fn("find_input")(data, ["sequences.tsv"])
    if fasta is None and table is None:
        raise SystemExit("需要 sequences.fasta 或 sequences.tsv。")
    if fasta is not None and table is not None:
        raise SystemExit("请只提交一种序列文件。")
    if fasta is not None:
        records = _fasta_records(fasta)
    else:
        header, rows = _fn("read_table")(table)
        ii = _fn("col")(header, ["id", "name"])
        si = _fn("col")(header, ["sequence", "seq"])
        if ii < 0 or si < 0:
            raise SystemExit("sequences.tsv 需要 id 与 sequence 列。")
        records = [(row[ii] or "seq", row[si] or "") for row in rows]
    if len(records) > 32:
        raise SystemExit(f"序列 {len(records)} 条，上限 32。")
    per_seq = []
    counts: dict[str, int] = {}
    total = 0
    used = 0
    for name, raw in records:
        seq = raw.upper().replace("U", "T").replace(" ", "")
        if not re.fullmatch(r"[ACGTN]+", seq or "X"):
            raise SystemExit(f"序列 {name} 不是 DNA。")
        if len(seq) > 900:
            raise SystemExit(f"序列 {name} 长 {len(seq)} bp，上限 900。")
        total += len(seq)
        ambiguous = 0
        for i in range(0, len(seq) - 2, 3):
            codon = seq[i : i + 3]
            if "N" in codon:
                ambiguous += 1
                continue
            counts[codon] = counts.get(codon, 0) + 1
            used += 1
        gc = sum(1 for base in seq if base in "GC")
        denom = len(seq.replace("N", "")) or 1
        per_seq.append([name, str(len(seq)), f"{gc / denom:.4f}", str(len(seq) // 3), str(ambiguous)])
    if total > 8000:
        raise SystemExit(f"序列合计 {total} bp，上限 8000。")
    if not used:
        raise SystemExit("没有完整的无歧义密码子。")
    codon_rows = [[codon, _codon_aa(codon), str(count), f"{count / used:.4f}"] for codon, count in sorted(counts.items())]
    _fn("write_tsv")(out / "sequence_stats.tsv", ["id", "length", "gc", "codons", "ambiguous_codons"], per_seq)
    _fn("write_tsv")(out / "codons.tsv", ["codon", "aa", "count", "fraction"], codon_rows)
    _report(out, "短序列密码子", f"{len(records)} 条短 DNA，合计 {total} bp，统计了 {used} 个密码子。不是密码子优化。")
    return [
        {"id": "synbio.sequences", "path": "sequence_stats.tsv", "kind": "table"},
        {"id": "synbio.codons", "path": "codons.tsv", "kind": "table"},
    ]


def _codon_aa(codon: str) -> str:
    try:
        return AA[BASE.index(codon[0]) * 16 + BASE.index(codon[1]) * 4 + BASE.index(codon[2])]
    except ValueError:
        return ""


def liquid_handler(data: Path, out: Path) -> list[dict]:
    mode = _task_text(data, ["execute", "hardware", "run"])
    if mode in {"1", "true", "yes", "run", "execute"}:
        raise SystemExit("液体工作站只检查 Python 语法。不会执行脚本，也不会连接硬件。")
    src = _fn("require_input")(data, ["protocol.py"], "需要 protocol.py。")
    text = src.read_text(encoding="utf-8")
    if "\0" in text:
        raise SystemExit("protocol.py 不是文本。")
    if len(text) > 32_000:
        raise SystemExit("脚本超过 32000 字符。已拒绝，不会送到工作站。")
    try:
        tree = ast.parse(text)
    except SyntaxError as exc:
        raise SystemExit(f"Python 语法无效：line {exc.lineno}: {exc.msg}。脚本未执行。") from exc
    calls: list[str] = []

    class Visitor(ast.NodeVisitor):
        def visit_Call(self, node: ast.Call) -> None:
            calls.append(_dotted(node.func))
            self.generic_visit(node)

    Visitor().visit(tree)
    hardware = [name for name in calls if re.search(r"aspirat|dispens|pick_up|drop_tip|serial|usb|robot", name, re.I)]
    _fn("write_tsv")(
        out / "syntax.tsv",
        ["check", "detail"],
        [["syntax", "ok"], ["executed", "no"], ["hardware", ",".join(hardware) if hardware else "none"]],
    )
    _report(out, "移液脚本语法", f"语法通过。硬件调用字样 {len(hardware)} 处，这些调用没有执行。")
    return [{"id": "liquid.syntax", "path": "syntax.tsv", "kind": "table"}]


def _dotted(node: ast.AST) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = _dotted(node.value)
        return f"{base}.{node.attr}" if base else node.attr
    if isinstance(node, ast.Call):
        return _dotted(node.func)
    return ""


def pathology_image(data: Path, out: Path) -> list[dict]:
    mode = _task_text(data, ["mode", "method", "tool"])
    if mode and re.search(r"weight|nnunet|gpu|slide|wsi|segment", mode):
        raise SystemExit("病理影像这里只统计小型数值 mask。切片和分割权重已拒绝。")
    for path in _inputs(data):
        if re.search(r"\.(svs|ndpi|tif|tiff|png|jpe?g|bmp|pt|onnx|ckpt|pth|h5)(\.gz)?$", path.name, re.I):
            raise SystemExit(f"不接受 {path.name}。不读取全切片图像。")
    mask = _fn("require_input")(data, ["mask.tsv", "measurements.tsv"], "需要 mask.tsv。")
    grid = _numeric_grid(mask.read_text(encoding="utf-8"), 256)
    positive = sum(1 for row in grid for value in row if value > 0)
    total = sum(value for row in grid for value in row)
    cells = len(grid) * len(grid[0])
    _fn("write_tsv")(
        out / "mask_stats.tsv",
        ["rows", "cols", "positive", "fraction", "sum"],
        [[str(len(grid)), str(len(grid[0])), str(positive), f"{positive / cells:.6f}", f"{total:.4f}"]],
    )
    _report(out, "病理 mask", f"mask {len(grid)} × {len(grid[0])}，阳性像素 {positive}。大于 0 计为阳性。不是 nnU-Net。")
    return [{"id": "pathology.mask", "path": "mask_stats.tsv", "kind": "table"}]


def _numeric_grid(text: str, limit: int) -> list[list[float]]:
    lines = [line.strip() for line in text.splitlines() if line.strip() and not line.startswith("#")]
    rows = [line.split() for line in lines]
    if not rows:
        raise SystemExit("mask 是空的。")
    if all(all(_is_num(cell) for cell in row) for row in rows) and len({len(row) for row in rows}) == 1:
        grid = [[float(cell) for cell in row] for row in rows]
    else:
        width = len(rows[0]) - 1
        if width < 1:
            raise SystemExit("mask.tsv 需要数值网格。")
        grid = []
        for row in rows[1:]:
            if len(row) < width + 1:
                continue
            grid.append([float(cell) if _is_num(cell) else float("nan") for cell in row[1 : width + 1]])
    if not grid or len(grid) > limit or len(grid[0]) > limit:
        raise SystemExit(f"mask 超过 {limit}×{limit}。")
    return grid


def _is_num(cell: str) -> bool:
    try:
        float(cell)
        return True
    except ValueError:
        return False


def bioimaging_seg(data: Path, out: Path) -> list[dict]:
    for path in _inputs(data):
        if re.search(r"\.(nii|dcm|png|jpe?g|tiff?|svs)(\.gz)?$", path.name, re.I):
            raise SystemExit(f"不解析 {path.name}。阈值原型只接受不超过 64×64 的 image.tsv。")
    mode = _task_text(data, ["method", "tool"]) or "threshold"
    if mode != "threshold":
        raise SystemExit("没有 GPU 权重。本进程不调用 nnU-Net，也不做配准。若只要小图阈值原型，请设 method=threshold。")
    src = _fn("require_input")(data, ["image.tsv", "pixels.tsv", "intensity.tsv"], "阈值原型需要 image.tsv。")
    header, rows = _fn("read_table")(src)
    xi = _fn("col")(header, ["x"])
    yi = _fn("col")(header, ["y"])
    vi = _fn("col")(header, ["intensity", "value", "gray", "signal"])
    if xi >= 0 and yi >= 0 and vi >= 0:
        grid = _grid_from_points(rows, xi, yi, vi)
    else:
        grid = _numeric_grid(src.read_text(encoding="utf-8"), 64)
    finite = [value for row in grid for value in row if not math.isnan(value)]
    if len(finite) < 4:
        raise SystemExit("可用像素少于 4 个。")
    finite_sorted = sorted(finite)
    mid = len(finite_sorted) // 2
    threshold = finite_sorted[mid] if len(finite_sorted) % 2 else (finite_sorted[mid - 1] + finite_sorted[mid]) / 2
    mask_rows = []
    foreground = 0
    for y, row in enumerate(grid):
        cells = [str(y)]
        for value in row:
            on = 1 if not math.isnan(value) and value >= threshold else 0
            foreground += on
            cells.append(str(on))
        mask_rows.append(cells)
    _fn("write_tsv")(out / "mask.tsv", ["y", *[f"x{i}" for i in range(len(grid[0]))]], mask_rows)
    _fn("write_tsv")(
        out / "mask_stats.tsv",
        ["width", "height", "threshold", "foreground", "fraction"],
        [[str(len(grid[0])), str(len(grid)), f"{threshold:.4f}", str(foreground), f"{foreground / len(finite):.4f}"]],
    )
    _report(out, "阈值原型", f"{len(grid[0])}×{len(grid)} 的强度表里，{foreground} 个像素不低于阈值 {threshold:.4f}。这是阈值原型，不是 nnU-Net，未加载权重。")
    return [
        {"id": "bioimaging.mask", "path": "mask.tsv", "kind": "table"},
        {"id": "bioimaging.stats", "path": "mask_stats.tsv", "kind": "table"},
    ]


def _grid_from_points(rows, xi, yi, vi):
    points = []
    for row in rows:
        x, y, value = int(float(row[xi])), int(float(row[yi])), _fn("num")(row[vi])
        points.append((x, y, value))
    width = max(p[0] for p in points) + 1
    height = max(p[1] for p in points) + 1
    if width > 64 or height > 64:
        raise SystemExit(f"强度图 {width}×{height}，上限 64×64。")
    grid = [[float("nan")] * width for _ in range(height)]
    for x, y, value in points:
        grid[y][x] = value
    return grid


def plot_agent(data: Path, out: Path) -> list[dict]:
    kind = _fn("requested_field")(data, "ZS_PLOT_KIND", ["kind"]) or "volcano"
    if kind not in PLOT_AGENT_KINDS and kind not in {"", "volcano"}:
        raise SystemExit(
            f"图种 {kind} 不在天河 plot-agent 入口。支持 volcano、bar、scatter、ma_plot。"
            "发表级 R 图版请提交 plot-pro-v1。不返回占位图。"
        )
    src = _fn("require_input")(data, ["table.tsv", "deg.tsv", "bars.tsv"], "出图需要 table.tsv 或 deg.tsv。")
    header, rows = _fn("read_table")(src)
    gene_i = 0
    fc_i = _fn("col")(header, ["log2fc", "log2foldchange", "logfc"])
    padj_i = _fn("col")(header, ["padj", "fdr", "qvalue"])
    if fc_i < 0 or padj_i < 0:
        value_i = _fn("col")(header, ["value", "n", "count"])
        if value_i < 0:
            raise SystemExit("表格需要 log2FC 与 padj，或 name 与 value。")
        body = []
        for row in rows[:40]:
            value = _fn("num")(row[value_i] if value_i < len(row) else "")
            if row and not math.isnan(value):
                body.append((row[0], value))
        svg = _bar_svg(body)
        (out / "figure.svg").write_text(svg, encoding="utf-8")
        _fn("write_tsv")(out / "figure.tsv", ["name", "value"], [[name, f"{value:.4f}"] for name, value in body])
        _report(out, "柱状图", f"按表中 {len(body)} 个数值画出柱状图。坐标来自输入，不是占位图。")
        return [
            {"id": "plot.figure", "path": "figure.svg", "kind": "figure"},
            {"id": "plot.table", "path": "figure.tsv", "kind": "table"},
        ]
    points = []
    for row in rows:
        fc = _fn("num")(row[fc_i] if fc_i < len(row) else "")
        padj = _fn("num")(row[padj_i] if padj_i < len(row) else "")
        if math.isnan(fc) or math.isnan(padj) or padj <= 0:
            continue
        points.append((row[gene_i], fc, -math.log10(min(padj, 1))))
    if len(points) < 3:
        raise SystemExit("可用于火山图的行少于 3。不返回占位图。")
    svg = _volcano_svg(points)
    (out / "volcano.svg").write_text(svg, encoding="utf-8")
    _fn("write_tsv")(out / "volcano.tsv", ["gene", "log2FC", "neglog10padj"], [[g, f"{fc:.4f}", f"{nlp:.4f}"] for g, fc, nlp in points])
    _report(out, "火山图", f"用 {len(points)} 个基因的 log2FC 与 -log10(padj) 画出 SVG。坐标来自输入。发表级 PDF 请用 plot-pro-v1。")
    return [
        {"id": "plot.volcano", "path": "volcano.svg", "kind": "figure"},
        {"id": "plot.table", "path": "volcano.tsv", "kind": "table"},
    ]


def _volcano_svg(points: list[tuple[str, float, float]]) -> str:
    width, height, pad = 640, 480, 48
    xs = [p[1] for p in points]
    ys = [p[2] for p in points]
    xmin, xmax = min(xs + [-1]), max(xs + [1])
    ymin, ymax = 0.0, max(ys + [1])

    def sx(x: float) -> float:
        return pad + (x - xmin) / (xmax - xmin or 1) * (width - 2 * pad)

    def sy(y: float) -> float:
        return height - pad - (y - ymin) / (ymax - ymin or 1) * (height - 2 * pad)

    circles = []
    for _gene, fc, nlp in points:
        color = "#b91c1c" if fc >= 1 and nlp >= -math.log10(0.05) else "#1d4ed8" if fc <= -1 and nlp >= -math.log10(0.05) else "#64748b"
        circles.append(f'<circle cx="{sx(fc):.1f}" cy="{sy(nlp):.1f}" r="3.2" fill="{color}"/>')
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">'
        f'<rect width="100%" height="100%" fill="#ffffff"/>'
        f'<line x1="{pad}" y1="{height - pad}" x2="{width - pad}" y2="{height - pad}" stroke="#334155"/>'
        f'<line x1="{pad}" y1="{pad}" x2="{pad}" y2="{height - pad}" stroke="#334155"/>'
        f'<text x="{width / 2:.0f}" y="28" text-anchor="middle" font-family="sans-serif" font-size="16">volcano</text>'
        + "".join(circles)
        + "</svg>\n"
    )


def _bar_svg(rows: list[tuple[str, float]]) -> str:
    width, height, pad = 640, 420, 40
    peak = max((abs(value) for _name, value in rows), default=1) or 1
    bars = []
    if rows:
        slot = (width - 2 * pad) / len(rows)
        for i, (_name, value) in enumerate(rows):
            h = abs(value) / peak * (height - 2 * pad)
            x = pad + i * slot + 4
            y = height - pad - h
            bars.append(f'<rect x="{x:.1f}" y="{y:.1f}" width="{max(2, slot - 8):.1f}" height="{h:.1f}" fill="#0f766e"/>')
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}">'
        f'<rect width="100%" height="100%" fill="#ffffff"/>' + "".join(bars) + "</svg>\n"
    )


def bulk_rnaseq(data: Path, out: Path) -> list[dict]:
    _refuse_reads(data, "counts 差异分析不接受 FASTQ。全流程请提交 bulk-rnaseq-fastq-v1。")
    counts = _fn("require_input")(data, ["counts.tsv"], "需要 counts.tsv。")
    meta = _fn("require_input")(data, ["metadata.tsv", "meta.tsv"], "需要 metadata.tsv（sample, group）。")
    cheader, crows = _fn("read_table")(counts)
    samples = cheader[1:]
    if len(samples) < 4:
        raise SystemExit("counts 至少需要 4 个样本列。")
    matrix = []
    genes = []
    for row in crows:
        if not row[0]:
            continue
        genes.append(row[0])
        matrix.append([max(0.0, _fn("num")(cell, 0.0)) for cell in row[1 : len(samples) + 1]])
    mheader, mrows = _fn("read_table")(meta)
    si = _fn("col")(mheader, ["sample", "id"])
    gi = _fn("col")(mheader, ["group", "condition"])
    if si < 0 or gi < 0:
        raise SystemExit("metadata 需要 sample 与 group 列。")
    group_of = {row[si]: row[gi] for row in mrows if row[si]}
    order = []
    for sample in samples:
        group = group_of.get(sample)
        if group and group not in order:
            order.append(group)
    if len(order) < 2:
        raise SystemExit("metadata 至少需要两个分组。")
    ctrl, treat = order[0], order[1]
    treat_idx = [i for i, sample in enumerate(samples) if group_of.get(sample) == treat]
    ctrl_idx = [i for i, sample in enumerate(samples) if group_of.get(sample) == ctrl]
    if len(treat_idx) < 2 or len(ctrl_idx) < 2:
        raise SystemExit("每个分组至少 2 个样本。")
    geo = []
    for j in range(len(samples)):
        logs = [math.log(matrix[i][j] + 1) for i in range(len(genes))]
        geo.append(math.exp(_mean(logs)))
    ref = math.exp(_mean([math.log(g + 1e-9) for g in geo]))
    size = [g / ref if ref else 1 for g in geo]
    body = []
    pvalues = []
    for i, gene in enumerate(genes):
        norm = [matrix[i][j] / size[j] for j in range(len(samples))]
        treat_vals = [norm[j] for j in treat_idx]
        ctrl_vals = [norm[j] for j in ctrl_idx]
        mt, mc = _mean(treat_vals), _mean(ctrl_vals)
        log2fc = math.log2((mt + 0.1) / (mc + 0.1))
        _t, p = _fn("welch")(treat_vals, ctrl_vals)
        pvalues.append(p)
        body.append([gene, (mt + mc) / 2, log2fc, p])
    padj = _fn("benjamini")(pvalues)
    ranked = sorted(
        [[row[0], f"{row[1]:.3f}", f"{row[2]:.4f}", f"{row[3]:.3e}", f"{padj[i]:.3e}"] for i, row in enumerate(body)],
        key=lambda row: float(row[4]),
    )
    _fn("write_tsv")(out / "deg.tsv", ["gene", "baseMean", "log2FC", "pvalue", "padj"], ranked)
    points = []
    for row in ranked:
        padj_v = float(row[4])
        if padj_v > 0:
            points.append((row[0], float(row[2]), -math.log10(min(padj_v, 1))))
    (out / "volcano.svg").write_text(_volcano_svg(points), encoding="utf-8")
    sig = sum(1 for row in ranked if float(row[4]) < 0.05 and abs(float(row[2])) >= 1)
    _report(out, "Bulk RNA-seq counts", f"对照 {ctrl}，处理 {treat}，基因 {len(ranked)}，|log2FC|≥1 且 padj<0.05 的基因 {sig}。size-factor 后做 Welch。不是 FASTQ 比对。")
    (out / "report.md").write_text((out / "REPORT.md").read_text(encoding="utf-8"), encoding="utf-8")
    return [
        {"id": "bulk.deg", "path": "deg.tsv", "kind": "table"},
        {"id": "bulk.volcano", "path": "volcano.svg", "kind": "figure"},
    ]


def _prefix_new(out: Path, before: set[str], prefix: str) -> list[dict]:
    outputs = []
    for path in list(out.iterdir()):
        if not path.is_file() or path.name in before or path.name == "REPORT.md":
            continue
        dest = out / f"{prefix}__{path.name}"
        path.rename(dest)
        outputs.append({"id": f"{prefix}.{dest.stem}", "path": dest.name, "kind": "table"})
    return outputs


def _snapshot(out: Path) -> set[str]:
    return {path.name for path in out.iterdir() if path.is_file()} if out.is_dir() else set()


def ngs_analysis(data: Path, out: Path) -> list[dict]:
    assay = _task_text(data, ["assay", "kind", "pipeline"])
    if re.search(r"rna|fastq|scrna|单细胞", assay):
        raise SystemExit("RNA / FASTQ / 单细胞请直接提交 bulk-rnaseq-v1、bulk-rnaseq-fastq-v1 或 scrna-seq-v1。")
    if any(READ_NAME.search(path.name) and re.search(r"fastq|fq", path.name, re.I) for path in _inputs(data)):
        raise SystemExit("检测到 FASTQ。比对请直接提交 bulk-rnaseq-fastq-v1。")
    child = ""
    reason = ""
    if re.search(r"wes|外显子", assay) and not re.search(r"wgs|全基因组", assay):
        child, reason = "wes-v1", "assay"
    elif re.search(r"wgs|wes|variant|mutect|germline|somatic|外显子|全基因组", assay):
        child, reason = "wgs-v1", "assay"
    elif re.search(r"chip|cut&tag|cuttag", assay) or _fn("find_input")(data, ["peaks.narrowPeak", "peaks.bed", "chip.narrowPeak", "peaks.broadPeak"]):
        child, reason = "chipseq-v1", "peaks"
    elif _fn("find_input")(data, ["beta.tsv"]) or re.search(r"methyl|wgbs|rrbs", assay):
        child, reason = "methylation-v1", "beta"
    elif _fn("find_input")(data, ["mirna.tsv"]) or re.search(r"mirna|smallrna", assay):
        child, reason = "mirna-seq-v1", "mirna"
    elif _fn("find_input")(data, ["accessibility.tsv"]) or re.search(r"atac", assay):
        child, reason = "atac-bulk-v1", "accessibility"
    if not child:
        raise SystemExit("没有可路由的已接通 SKU。支持峰表、ATAC、miRNA、甲基化 beta，以及已呼叫 VCF 的 WGS/WES。")
    runner = _NS.get(child.replace("-v1", "").replace("-", "_"))
    # analysis.py function names are not the sku ids. Dispatch explicitly.
    dispatch = {
        "chipseq-v1": "chipseq",
        "atac-bulk-v1": "atac",
        "mirna-seq-v1": "mirna",
        "methylation-v1": "methylation",
        "wgs-v1": "wgs",
        "wes-v1": "wes",
    }
    child_fn = _NS.get(dispatch[child])
    if child_fn is None:
        raise SystemExit(f"{child} 没有天河分析函数。")
    produced = child_fn(data, out)
    _fn("write_tsv")(out / "route.tsv", ["child", "reason", "executed"], [[child, reason, "yes"]])
    _report(out, "NGS 编排", f"路由到 {child}（依据 {reason}），并在天河上执行同一结果。生产机不改跑这张表。")
    return [{"id": "ngs.route", "path": "route.tsv", "kind": "table"}, *produced]


def st_agent(data: Path, out: Path) -> list[dict]:
    blob = _task_text(data, ["method", "tool"])
    if re.search(r"rctd|spotlight|cell2location|spatial-r|deconv|spaceranger|squidpy", blob):
        raise SystemExit("st-agent 不调用 spatial-r、RCTD、SPOTlight 或 Space Ranger。")
    steps = [
        ("spatial-tx-v1", "spatial_tx"),
        ("spatial-neighbors-v1", "spatial_neighbors"),
        ("spatial-stats-v1", "spatial_stats"),
        ("spatial-domains-v1", "spatial_domains"),
        ("spatial-comm-v1", "spatial_comm"),
    ]
    outputs: list[dict] = []
    done = []
    for sku, name in steps:
        fn = _NS.get(name)
        if fn is None:
            raise SystemExit(f"st-agent 缺少已上线步骤 {sku}。不会跳过。")
        outputs.extend(fn(data, out))
        done.append(sku)
    _fn("write_tsv")(out / "workflow.tsv", ["step", "sku", "status"], [[str(i + 1), sku, "ok"] for i, sku in enumerate(done)])
    _report(out, "空间工作流", f"已按顺序完成 {' → '.join(done)}。任一步失败则整单失败。")
    return [*outputs, {"id": "st.workflow", "path": "workflow.tsv", "kind": "table"}]


def spatial_agent(data: Path, out: Path) -> list[dict]:
    method = _task_text(data, ["method", "tool"])
    if method and method not in {"local", "experts"}:
        raise SystemExit(f"spatial-agent-v1 请求了 {method}。只编排已上线的空间专家，不调用 st-agent 或未接通的反卷积。")
    steps = [
        ("spatial-tx-v1", "spatial_tx", "tx"),
        ("spatial-neighbors-v1", "spatial_neighbors", "neighbors"),
        ("spatial-stats-v1", "spatial_stats", "stats"),
        ("spatial-domains-v1", "spatial_domains", "domains"),
        ("spatial-comm-v1", "spatial_comm", "comm"),
    ]
    outputs: list[dict] = []
    for sku, name, prefix in steps:
        fn = _NS.get(name)
        if fn is None:
            raise SystemExit(f"{sku} 不是已上线的空间专家。")
        before = _snapshot(out)
        fn(data, out)
        outputs.extend(_prefix_new(out, before, prefix))
    _fn("write_tsv")(
        out / "delegation.tsv",
        ["role", "id", "status"],
        [["hub", "spatial-agent-v1", "ran"], *[["expert", sku, "ran"] for sku, _name, _prefix in steps], ["excluded", "st-agent-v1", "refused"], ["excluded", "spatial-deconv-v1", "refused"]],
    )
    _report(out, "空间专家编排", "已在天河上调用质控、邻域、自相关、结构域和邻近通讯。不调用 st-agent，也不调用反卷积。")
    return [*outputs, {"id": "spatial-agent.delegation", "path": "delegation.tsv", "kind": "table"}]


def sc_cellagent(data: Path, out: Path) -> list[dict]:
    blob = _task_text(data, ["method", "tool", "mode"])
    if re.search(r"llm|openai|deepseek|language|gpt", blob):
        raise SystemExit("CellAgent 语言模型未接通。不会调用大模型，不返回占位标签。本步骤只转发 sc-annotation。")
    fn = _NS.get("sc_annotation")
    if fn is None:
        raise SystemExit("sc-annotation-v1 没有天河分析函数。CellAgent 不会改用占位注释。")
    before = _snapshot(out)
    fn(data, out)
    outputs = _prefix_new(out, before, "cellagent")
    _fn("write_tsv")(out / "workflow.tsv", ["step", "sku", "status"], [["1", "sc-annotation-v1", "ok"]])
    _report(out, "CellAgent", "只转发天河上的 sc-annotation 离线 marker 打分。不请求语言模型。")
    return [*outputs, {"id": "cellagent.workflow", "path": "workflow.tsv", "kind": "table"}]


def tooluniverse_bus(data: Path, out: Path) -> list[dict]:
    src = _fn("require_input")(data, ["routes.tsv", "route.tsv"], "工具总线需要 routes.tsv（edge、sku）。")
    header, rows = _fn("read_table")(src)
    edge_i = _fn("col")(header, ["edge", "name"])
    sku_i = _fn("col")(header, ["sku", "pipeline"])
    cred_i = _fn("col")(header, ["cred", "credential", "needs"])
    if edge_i < 0 or sku_i < 0:
        raise SystemExit("routes.tsv 需要 edge 与 sku 列。")
    if not rows or len(rows) > 8:
        raise SystemExit("路由表需要 1 到 8 条边。")
    dispatch = {
        "sc-annotation-v1": "sc_annotation",
        "sc-batch-v1": "sc_batch",
        "enrichment-v1": "enrichment",
        "scrna-seq-v1": "scrna",
        "tme-immune-v1": "tme_immune",
        "proteomics-v1": "proteomics",
    }
    outputs: list[dict] = []
    done = []
    seen = set()
    for row in rows:
        edge, sku = (row[edge_i] or "").strip(), (row[sku_i] or "").strip()
        cred = (row[cred_i] or "none").strip().lower() if cred_i >= 0 else "none"
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", edge):
            raise SystemExit(f"边名「{edge[:40]}」不合法。")
        if edge in seen:
            raise SystemExit(f"边 {edge} 重复。")
        seen.add(edge)
        if sku == "tooluniverse-bus-v1":
            raise SystemExit(f"边 {edge} 不能再调用工具总线。")
        if cred and cred not in {"none", "offline"}:
            raise SystemExit(f"边 {edge}（{sku}）需要凭证 {cred}。缺凭证的边失败，不跳过，不写占位结果。")
        fn = _NS.get(dispatch.get(sku, ""))
        if fn is None:
            raise SystemExit(f"边 {edge} 的 {sku} 没有已注册的天河 runner。不改走占位分析。")
        before = _snapshot(out)
        fn(data, out)
        for item in _prefix_new(out, before, edge):
            item["id"] = f"bus.{edge}.{item['id']}"
            outputs.append(item)
        done.append([edge, sku, "ok"])
    _fn("write_tsv")(out / "routes_result.tsv", ["edge", "sku", "status"], done)
    _report(out, "工具总线", f"已完成 {len(done)} 条已注册边。不是 Scanpy。缺凭证的边失败。")
    return [*outputs, {"id": "bus.routes", "path": "routes_result.tsv", "kind": "table"}]


# --- tiny stoichiometric FBA (bounded simplex). No COBRApy. ---

_EPS = 1e-8
_BOUND = 10_000


def _element_blocks(xml: str, name: str) -> list[tuple[dict[str, str], str]]:
    pattern = re.compile(rf"<(?:[\w.-]+:)?{name}(?![\w:-])([^>]*)>", re.I)
    out = []
    pos = 0
    while True:
        match = pattern.search(xml, pos)
        if not match:
            break
        raw = match.group(1) or ""
        self_closing = bool(re.search(r"/\s*$", raw))
        attr_text = re.sub(r"/\s*$", "", raw) if self_closing else raw
        attrs = {m.group(1): (m.group(2) if m.group(2) is not None else m.group(3)) for m in re.finditer(r"([A-Za-z_][\w:.-]*)\s*=\s*(?:\"([^\"]*)\"|'([^']*)')", attr_text)}
        if self_closing:
            out.append((attrs, ""))
            pos = match.end()
            continue
        rest = xml[match.end() :]
        close = re.search(rf"</(?:[\w.-]+:)?{name}\s*>", rest, re.I)
        if not close:
            return []
        out.append((attrs, rest[: close.start()]))
        pos = match.end() + close.end()
    return out


def _attr(bag: dict[str, str], name: str) -> str | None:
    for key, value in bag.items():
        local = key.split(":")[-1]
        if local == name:
            return value
    return None


def fba_metabolic(data: Path, out: Path) -> list[dict]:
    mode = _task_text(data, ["mode", "analysis", "kind"])
    if re.search(r"perturb|signal|ode|dimer|renin|cobra|knock|simul", mode):
        raise SystemExit("通量平衡只解小型化学计量 SBML。信号网络、扰动、基因敲除和 COBRApy 未接通。")
    if os.environ.get("BIOGENIUS_FBA_LP", "1") == "0":
        raise SystemExit("简单 LP 求解器未启用（BIOGENIUS_FBA_LP=0）。已拒绝，不会返回占位通量。")
    src = _fn("require_input")(data, ["model.sbml", "model.xml"], "需要 model.sbml。")
    xml = src.read_text(encoding="utf-8")
    if "<![CDATA[" in xml or re.search(r"<(rateRule|algebraicRule|assignmentRule|event|constraint)\b", xml, re.I):
        raise SystemExit("SBML 含速率规则或事件。这类模型已拒绝。")
    species = []
    for attrs, _inner in _element_blocks(xml, "species"):
        sid = _attr(attrs, "id")
        if not sid:
            raise SystemExit("SBML species 缺少 id。")
        species.append((sid, bool(re.match(r"^(true|1)$", _attr(attrs, "boundaryCondition") or "", re.I))))
    reactions = []
    for attrs, inner in _element_blocks(xml, "reaction"):
        rid = _attr(attrs, "id")
        if not rid:
            raise SystemExit("SBML reaction 缺少 id。")
        stoich: dict[str, float] = {}
        for sign, block_name in ((-1, "listOfReactants"), (1, "listOfProducts")):
            for _battrs, block in _element_blocks(inner, block_name):
                for ref_attrs, _ref_inner in _element_blocks(block, "speciesReference"):
                    sid = _attr(ref_attrs, "species")
                    coef = float(_attr(ref_attrs, "stoichiometry") or "1")
                    if sid:
                        stoich[sid] = stoich.get(sid, 0) + sign * coef
        lower = _attr(attrs, "lowerFluxBound")
        upper = _attr(attrs, "upperFluxBound")
        if lower is None or upper is None:
            raise SystemExit(f"反应 {rid} 缺少有限上下界。不会改用动力学仿真。")
        reactions.append((rid, float(lower), float(upper), stoich))
    objectives: dict[str, float] = {}
    for attrs, _inner in _element_blocks(xml, "fluxObjective"):
        rid = _attr(attrs, "reaction")
        coef = float(_attr(attrs, "coefficient") or "0")
        if rid:
            objectives[rid] = objectives.get(rid, 0) + coef
    if len(reactions) > 12 or len(species) > 24:
        raise SystemExit("模型超过上限（12 个反应、24 个物种）。基因组规模 FBA 已拒绝。")
    internal = [sid for sid, boundary in species if not boundary]
    if len(internal) > 8:
        raise SystemExit("内部代谢物超过 8 个。")
    if not any(objectives.values()):
        raise SystemExit("SBML 没有通量目标。不会默认一个生物量反应。")
    ids = [rid for rid, _lo, _hi, _st in reactions]
    c = [objectives.get(rid, 0.0) for rid in ids]
    lower = [lo for _rid, lo, _hi, _st in reactions]
    upper = [hi for _rid, _lo, hi, _st in reactions]
    index = {sid: i for i, sid in enumerate(internal)}
    S = [[0.0] * len(reactions) for _ in internal]
    known = {sid for sid, _b in species}
    for j, (_rid, _lo, _hi, stoich) in enumerate(reactions):
        for sid, coef in stoich.items():
            if sid not in known:
                raise SystemExit(f"反应引用了未知物种 {sid}。")
            if sid in index:
                S[index[sid]][j] += coef
    solved = _solve_fba(S, c, lower, upper)
    if solved[0] != "optimal":
        raise SystemExit(f"简单 LP 未能求解（{solved[0]}）。不会返回占位通量。")
    rows = [[rid, f"{solved[2][i]:.6f}", f"{lower[i]:.4f}", f"{upper[i]:.4f}", str(c[i])] for i, rid in enumerate(ids)]
    _fn("write_tsv")(out / "fluxes.tsv", ["reaction", "flux", "lower", "upper", "objective"], rows)
    _fn("write_tsv")(out / "objective.tsv", ["objective", "status", "reactions"], [[f"{solved[1]:.6f}", solved[0], str(len(ids))]])
    _report(out, "小型通量平衡", f"有界线性规划已解出，目标值 {solved[1]:.4f}，反应 {len(ids)} 个。不是 COBRApy。")
    return [
        {"id": "fba.fluxes", "path": "fluxes.tsv", "kind": "table"},
        {"id": "fba.objective", "path": "objective.tsv", "kind": "table"},
    ]


def _pivot(tab: list[list[float]], basis: list[int], enter: int, leave: int) -> None:
    row = tab[leave]
    piv = row[enter]
    width = len(row)
    for j in range(width):
        row[j] /= piv
    for i, line in enumerate(tab):
        if i == leave:
            continue
        factor = line[enter]
        if abs(factor) <= _EPS:
            continue
        for j in range(width):
            line[j] -= factor * row[j]
    basis[leave] = enter


def _optimize(tab: list[list[float]], basis: list[int], cost: list[float], limit: int) -> str:
    m = len(tab)
    n_all = len(cost)
    for _ in range(500):
        enter = -1
        for j in range(limit):
            dual = sum(cost[basis[i]] * tab[i][j] for i in range(m))
            if cost[j] - dual > _EPS:
                enter = j
                break
        if enter < 0:
            return "optimal"
        leave = -1
        best = math.inf
        for i in range(m):
            col = tab[i][enter]
            if col <= _EPS:
                continue
            ratio = tab[i][n_all] / col
            if ratio < best - 1e-12:
                best = ratio
                leave = i
        if leave < 0:
            return "unbounded"
        _pivot(tab, basis, enter, leave)
    return "failed"


def _solve_fba(S: list[list[float]], c: list[float], lower: list[float], upper: list[float]) -> tuple[str, float, list[float]]:
    n = len(c)
    for j in range(n):
        if not math.isfinite(lower[j]) or not math.isfinite(upper[j]) or upper[j] < lower[j] - _EPS:
            return "failed", 0.0, []
        if abs(lower[j]) > _BOUND or abs(upper[j]) > _BOUND:
            return "failed", 0.0, []
    var_idx = [j for j in range(n) if upper[j] - lower[j] > 1e-9]
    b_met = []
    for i in range(len(S)):
        b_met.append(-sum(S[i][j] * lower[j] for j in range(n)))
    svar = [[row[j] for j in var_idx] for row in S]
    reduced = _independent(svar, b_met)
    if reduced is None:
        return "infeasible", 0.0, []
    nv = len(var_idx)
    rows = []
    rhs = []
    for i, body in enumerate(reduced[0]):
        row = [0.0] * (nv * 2)
        for k in range(nv):
            row[k] = body[k]
        rows.append(row)
        rhs.append(reduced[1][i])
    for k in range(nv):
        row = [0.0] * (nv * 2)
        row[k] = 1
        row[nv + k] = 1
        rows.append(row)
        rhs.append(upper[var_idx[k]] - lower[var_idx[k]])
    cost = [0.0] * (nv * 2)
    for k in range(nv):
        cost[k] = c[var_idx[k]]
    base = sum(c[j] * lower[j] for j in range(n))
    solved = _simplex_max(rows, rhs, cost)
    if solved[0] != "optimal":
        return solved[0], 0.0, []
    flux = lower[:]
    for k in range(nv):
        flux[var_idx[k]] = lower[var_idx[k]] + solved[1][k]
    return "optimal", base + solved[2], flux


def _independent(rows: list[list[float]], rhs: list[float]):
    if not rows:
        return [], []
    n = len(rows[0])
    aug = [row[:] + [rhs[i]] for i, row in enumerate(rows)]
    m = len(aug)
    rank = 0
    for col in range(n):
        if rank >= m:
            break
        pivot_at = -1
        best = 1e-8
        for i in range(rank, m):
            mag = abs(aug[i][col])
            if mag > best:
                best = mag
                pivot_at = i
        if pivot_at < 0:
            continue
        aug[rank], aug[pivot_at] = aug[pivot_at], aug[rank]
        div = aug[rank][col]
        for j in range(col, n + 1):
            aug[rank][j] /= div
        for i in range(m):
            if i == rank:
                continue
            factor = aug[i][col]
            if abs(factor) <= 1e-10:
                continue
            for j in range(col, n + 1):
                aug[i][j] -= factor * aug[rank][j]
        rank += 1
    kept, kept_b = [], []
    for i in range(m):
        body = aug[i][:n]
        bi = aug[i][n]
        if all(abs(value) <= 1e-8 for value in body):
            if abs(bi) > 1e-6:
                return None
            continue
        kept.append(body)
        kept_b.append(bi)
    return kept, kept_b


def _simplex_max(A: list[list[float]], b: list[float], c: list[float]):
    m = len(A)
    n = len(c)
    if m == 0:
        return ("unbounded", [], 0.0) if any(value > _EPS for value in c) else ("optimal", [0.0] * n, 0.0)
    rows = [row[:] for row in A]
    rhs = b[:]
    for i in range(m):
        if rhs[i] < -_EPS:
            rhs[i] *= -1
            for j in range(n):
                rows[i][j] *= -1
    n_all = n + m
    tab = []
    basis = []
    for i in range(m):
        line = [0.0] * (n_all + 1)
        for j in range(n):
            line[j] = rows[i][j]
        line[n + i] = 1
        line[n_all] = rhs[i]
        tab.append(line)
        basis.append(n + i)
    phase1 = [0.0] * n_all
    for j in range(n, n_all):
        phase1[j] = -1
    phase = _optimize(tab, basis, phase1, n_all)
    if phase != "optimal":
        return phase, [], 0.0
    art = sum(phase1[basis[i]] * tab[i][n_all] for i in range(m))
    if art < -1e-6:
        return "infeasible", [], 0.0
    for i in range(m):
        if basis[i] < n:
            continue
        if abs(tab[i][n_all]) > 1e-6:
            return "infeasible", [], 0.0
        enter = next((j for j in range(n) if abs(tab[i][j]) > _EPS), -1)
        if enter < 0:
            return "failed", [], 0.0
        _pivot(tab, basis, enter, i)
    phase2 = [0.0] * n_all
    for j in range(n):
        phase2[j] = c[j]
    done = _optimize(tab, basis, phase2, n)
    if done != "optimal":
        return done, [], 0.0
    x = [0.0] * n
    objective = 0.0
    for i in range(m):
        basic = basis[i]
        if basic < n:
            x[basic] = tab[i][n_all]
        objective += phase2[basic] * tab[i][n_all]
    return "optimal", x, objective


HOST_RUNNERS = {
    "physiology-v1": physiology,
    "tf-motif-v1": tf_motif,
    "crispr-edit-v1": crispr_edit,
    "bioengineering-v1": bioengineering,
    "tcr-bcr-v1": tcr_bcr,
    "metagenome-v1": metagenome,
    "tumor-mut-pack-v1": tumor_mut,
    "bacterial-genome-v1": bacterial,
    "cell-free-tx-v1": cell_free,
    "heritability-v1": heritability,
    "protocols-lookup-v1": protocols_lookup,
    "tme-immune-v1": tme_immune,
    "synbio-circuit-v1": synbio_circuit,
    "lab-liquid-handler-v1": liquid_handler,
    "pathology-image-v1": pathology_image,
    "bioimaging-seg-v1": bioimaging_seg,
    "plot-agent-v1": plot_agent,
    "bulk-rnaseq-v1": bulk_rnaseq,
    "ngs-analysis-v1": ngs_analysis,
    "st-agent-v1": st_agent,
    "spatial-agent-v1": spatial_agent,
    "sc-cellagent-v1": sc_cellagent,
    "tooluniverse-bus-v1": tooluniverse_bus,
    "fba-metabolic-v1": fba_metabolic,
}
