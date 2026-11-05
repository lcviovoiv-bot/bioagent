"""FASTQ upstream for chipseq-v1, atac-bulk-v1, methylation-v1 and hic-v1 on Tianhe.

When in/ holds reads, the step aligns, removes duplicates and produces the table
the existing downstream analysis already reads, then hands over to it:

    chipseq-v1     bowtie2 -> samtools fixmate/sort/markdup -r -> MAPQ>=30 -> MACS3 callpeak
                   -> peaks.narrowPeak (or broadPeak) -> peak summary
    atac-bulk-v1   bowtie2 -X 2000 -> markdup -r -> drop chrM, MAPQ>=30 -> MACS3 per sample
                   -> merged consensus peaks -> counts per peak -> log2 CPM -> Welch + BH
    methylation-v1 Bismark align -> bismark dedup (not for RRBS) -> bismark extract
                   -> CpG coverage -> beta matrix (min coverage in every sample) -> Welch + DMR
    hic-v1         bwa mem -SP5M -> pairtools parse/sort/dedup -> cooler cload
                   -> contacts per million (cis by default) -> summary / diff; juicer_tools pre -> .hic

Tools come from the micromamba env named by ZS_NGS_UP_BIN (env.sh), never from
PATH guesses, so a missing tool fails the job instead of running another one.
Reads are not delivered back: out/ gets the tables, peaks, .cool/.hic and QC.
"""

from __future__ import annotations

import gzip
import math
import os
import re
import shlex
import shutil
import subprocess
from pathlib import Path

READ_SUFFIXES = (".fastq.gz", ".fq.gz", ".fastq", ".fq")
_CONTROL = re.compile(r"(^|[._-])(input|control|ctrl|igg)($|[._-]|\d)", re.IGNORECASE)
_MITO = {"chrM", "chrMT", "MT", "M", "Mito", "mitochondrion_genome", "ChrM", "chrmt"}

# MACS3 effective genome sizes it ships presets for; other species use 85% of the assembly.
_MACS_GSIZE = {"human": "hs", "mouse": "mm", "fly": "dm", "worm": "ce"}

TABLE_INPUTS = {
    "chipseq-v1": ["peaks.narrowpeak", "peaks.bed", "chip.narrowpeak", "peaks.broadpeak"],
    "atac-bulk-v1": ["accessibility.tsv", "atac_counts.tsv", "counts.tsv"],
    "methylation-v1": ["beta.tsv", "methylation.tsv", "cpg_beta.tsv"],
    "hic-v1": ["contacts.tsv", "contact_matrix.tsv", "hic_matrix.tsv", "tads.tsv", "tad.tsv", "tad_calls.tsv"],
}


def _analysis():
    import analysis  # noqa: PLC0415 - analysis registers itself in sys.modules before calling us

    return analysis


def has_reads(data: Path) -> bool:
    folder = data / "in"
    if not folder.is_dir():
        return False
    for path in folder.iterdir():
        if not path.is_file():
            continue
        name = path.name.lower()
        if name.endswith(READ_SUFFIXES) or name.endswith(".bam"):
            return True
    return False


def _refuse_mixed(data: Path, pipeline: str) -> None:
    folder = data / "in"
    tables = {name for name in TABLE_INPUTS.get(pipeline, [])}
    present = [p.name for p in folder.iterdir() if p.is_file() and p.name.lower() in tables]
    if present:
        raise SystemExit(
            f"{pipeline} 同时收到测序读段和下游表（{', '.join(present)}）。请只提交一种输入："
            "FASTQ 走上游比对，表格走下游分析。不会把上传的表当成这次比对的结果。"
        )


def _ngs_bin() -> Path:
    raw = os.environ.get("ZS_NGS_UP_BIN", "").strip()
    if not raw:
        raise SystemExit("上游比对需要 ngs_up 环境（ZS_NGS_UP_BIN 未设置）。作业失败，不返回占位结果。")
    path = Path(raw)
    if not path.is_dir():
        raise SystemExit(f"ngs_up 环境不存在：{path}。作业失败，不返回占位结果。")
    return path


def _bin(name: str) -> str:
    path = _ngs_bin() / name
    if not (path.is_file() and os.access(path, os.X_OK)):
        raise SystemExit(f"ngs_up 环境缺少 {name}（{path}）。作业失败，不返回占位结果。")
    return str(path)


def _q(args: list[str]) -> str:
    return " ".join(shlex.quote(str(part)) for part in args)


def _shell(script: str, stages: list[dict], stage: str, tool: str) -> None:
    """Run with ngs_up first on PATH and without the center's LD_LIBRARY_PATH.

    run_task.sh prepends center libraries to LD_LIBRARY_PATH; that wins over the
    env's RUNPATH and can load a mismatched htslib or libstdc++ into these tools.
    """
    stages.append({"stage": stage, "tool": tool, "command": script})
    env = dict(os.environ)
    env.pop("LD_LIBRARY_PATH", None)
    env["PATH"] = f"{_ngs_bin()}:{env.get('PATH', '')}"
    print(f"[{stage}] {script}", flush=True)
    done = subprocess.run(["bash", "-o", "pipefail", "-c", script], env=env, check=False)
    if done.returncode != 0:
        raise SystemExit(f"{stage} 失败（exit {done.returncode}）。作业失败，不写成功报告，也不返回占位结果。")


def _require(path: Path, what: str) -> Path:
    if not path.is_file() or path.stat().st_size <= 0:
        raise SystemExit(f"{what} 没有生成 {path.name}。作业失败，不返回占位结果。")
    return path


def _threads() -> int:
    return int(_analysis()._cpus())


def _param(data: Path, env_name: str, keys: list[str], default: str = "") -> str:
    value = _analysis().requested_field(data, env_name, keys)
    return value if value else default


def _reads_cat(path: Path) -> str:
    return f"<(gzip -dc {shlex.quote(str(path))})" if str(path).lower().endswith(".gz") else shlex.quote(str(path))


# ---------------------------------------------------------------- references


def load_refs(data: Path) -> dict:
    from reference import ngs_refs_for_data

    return ngs_refs_for_data(data)


def _chrom_sizes(refs: dict, work: Path) -> Path:
    fai = Path(refs["fai"])
    dest = work / "chrom.sizes"
    with fai.open(encoding="utf-8") as src, dest.open("w", encoding="utf-8") as out:
        for line in src:
            parts = line.split("\t")
            if len(parts) >= 2:
                out.write(f"{parts[0]}\t{parts[1]}\n")
    return dest


def _gsize(data: Path, refs: dict) -> str:
    explicit = _param(data, "ZS_GENOME_SIZE", ["genomeSize", "gsize"])
    if explicit:
        return explicit
    preset = _MACS_GSIZE.get(str(refs.get("species", "")).lower())
    if preset:
        return preset
    total = 0
    with Path(refs["fai"]).open(encoding="utf-8") as src:
        for line in src:
            parts = line.split("\t")
            if len(parts) >= 2 and parts[1].isdigit():
                total += int(parts[1])
    return str(int(total * 0.85))


# ---------------------------------------------------------------- samples


def _samples(data: Path, pipeline: str, allow_bam: bool, need_pairs: bool = False) -> list[dict]:
    a = _analysis()
    samples = a._collect_samples(data, pipeline)
    if not samples:
        raise SystemExit(f"{pipeline} 没有在 in/ 找到 FASTQ。")
    for slot in samples:
        if slot["bam"] is not None and not allow_bam:
            raise SystemExit(f"{pipeline} 的上游只接收 FASTQ。已比对 BAM（{slot['key']}）请改交 FASTQ。")
        if slot["r2"] is not None and slot["r1"] is None:
            raise SystemExit(f"{pipeline} 只有 R2，没有 R1：{slot['key']}。")
        if need_pairs and slot["bam"] is None and slot["r2"] is None:
            raise SystemExit(f"{pipeline} 需要双端 FASTQ（_R1/_R2）。单端 {slot['key']} 无法确定接触对。")
        slot["name"] = a._sanitize_sm(slot["key"])
        slot["paired"] = slot["r2"] is not None
    names = [slot["name"] for slot in samples]
    if len(set(names)) != len(names):
        raise SystemExit(f"{pipeline} 样本名重复：{names}。")
    return samples


def _metadata_names(data: Path, samples: list[dict], required: bool, pipeline: str) -> Path | None:
    """Rename samples to the spelling used in metadata.tsv (file stems are lowercased)."""
    a = _analysis()
    meta = a.find_input(data, ["metadata.tsv", "meta.tsv"])
    if meta is None:
        if required:
            raise SystemExit(f"{pipeline} 需要 metadata.tsv（sample, group），sample 写 FASTQ 文件名去掉 _R1/_R2 后的部分。")
        return None
    header, rows = a.read_table(meta)
    sample_i = a.col(header, ["sample", "id"])
    names = {row[sample_i if sample_i >= 0 else 0].strip().lower(): row[sample_i if sample_i >= 0 else 0].strip() for row in rows}
    missing = []
    for slot in samples:
        hit = names.get(slot["key"]) or names.get(slot["name"].lower())
        if hit:
            slot["name"] = hit
        else:
            missing.append(slot["key"])
    if missing and required:
        raise SystemExit(f"metadata.tsv 里没有这些样本：{', '.join(missing)}。sample 列需要与 FASTQ 文件名对应。")
    return meta


def _derived(data: Path, files: dict[str, Path], meta: Path | None) -> Path:
    root = data / "work" / "upstream" / "derived"
    if root.exists():
        shutil.rmtree(root)
    (root / "in").mkdir(parents=True)
    for name, src in files.items():
        shutil.copyfile(src, root / "in" / name)
    if meta is not None:
        shutil.copyfile(meta, root / "in" / "metadata.tsv")
    if (data / "code").is_dir():
        shutil.copytree(data / "code", root / "code")
    return root


# ---------------------------------------------------------------- alignment (bowtie2)


def _bowtie2_dedup(slot: dict, refs: dict, work: Path, logs: Path, stages: list[dict], max_insert: int,
                   drop_mito: bool) -> dict:
    samtools = _bin("samtools")
    threads = str(_threads())
    name = slot["name"]
    raw_dedup = work / f"{name}.dedup.bam"
    final = work / f"{name}.final.bam"
    bt2_log = logs / f"{name}.bowtie2.log"
    dup_log = logs / f"{name}.markdup.txt"
    if slot["bam"] is not None:
        head = _q([samtools, "sort", "-n", "-@", threads, "-u", str(slot["bam"])])
        tool = "samtools"
    else:
        if not refs.get("bowtie2"):
            raise SystemExit(f"{refs['species']}/{refs['build']} 没有 bowtie2 索引。作业失败，不返回占位结果。")
        args = [_bin("bowtie2"), "-p", threads, "--very-sensitive", "-x", refs["bowtie2"]]
        if slot["paired"]:
            args += ["-X", str(max_insert), "--no-mixed", "--no-discordant"]
            reads = f"-1 {_reads_cat(slot['r1'])} -2 {_reads_cat(slot['r2'])}"
        else:
            reads = f"-U {_reads_cat(slot['r1'])}"
        head = f"{_q(args)} {reads} 2> {shlex.quote(str(bt2_log))}"
        tool = "bowtie2"
    script = (
        f"{head} | {_q([samtools, 'fixmate', '-m', '-u', '-', '-'])}"
        f" | {_q([samtools, 'sort', '-@', threads, '-u', '-T', str(work / (name + '.sorttmp')), '-'])}"
        f" | {_q([samtools, 'markdup', '-r', '-@', threads, '-f', str(dup_log), '-', str(raw_dedup)])}"
        f" && {_q([samtools, 'index', '-@', threads, str(raw_dedup)])}"
    )
    _shell(script, stages, f"align+dedup {name}", f"{tool}+samtools markdup")
    _require(raw_dedup, f"{name} 去重")
    keep = ["-q", "30", "-F", "0x904"] + (["-f", "2"] if slot["paired"] else [])
    script = _q([samtools, "view", "-@", threads, "-b", *keep, "-o", str(final), str(raw_dedup)])
    if drop_mito:
        sizes = [line.split("\t")[:2] for line in Path(refs["fai"]).read_text(encoding="utf-8").splitlines() if line]
        bed = work / f"{name}.keep.bed"
        bed.write_text("".join(f"{chrom}\t0\t{length}\n" for chrom, length in sizes if chrom not in _MITO), encoding="utf-8")
        script = _q([samtools, "view", "-@", threads, "-b", *keep, "-L", str(bed), "-o", str(final), str(raw_dedup)])
    script += f" && {_q([samtools, 'index', str(final)])}"
    _shell(script, stages, f"filter {name}", "samtools view")
    _require(final, f"{name} 过滤")
    return {
        "bam": final,
        "qc": _align_qc(name, bt2_log if slot["bam"] is None else None, dup_log, final, samtools),
    }


def _count_reads(samtools: str, bam: Path) -> int:
    env = dict(os.environ)
    env.pop("LD_LIBRARY_PATH", None)
    done = subprocess.run([samtools, "view", "-c", str(bam)], capture_output=True, text=True, env=env, check=False)
    if done.returncode != 0:
        raise SystemExit(f"samtools view -c 失败：{bam.name}。")
    return int(done.stdout.strip() or 0)


def _align_qc(name: str, bt2_log: Path | None, dup_log: Path, final: Path, samtools: str) -> dict:
    total = rate = ""
    if bt2_log is not None and bt2_log.is_file():
        text = bt2_log.read_text(encoding="utf-8", errors="replace")
        m = re.search(r"^(\d+) reads; of these", text, re.M)
        total = m.group(1) if m else ""
        m = re.search(r"([\d.]+)% overall alignment rate", text)
        rate = m.group(1) if m else ""
    dup = ""
    if dup_log.is_file():
        text = dup_log.read_text(encoding="utf-8", errors="replace")
        reads = re.search(r"^READ:\s*(\d+)", text, re.M)
        dups = re.search(r"^DUPLICATE TOTAL:\s*(\d+)", text, re.M)
        if reads and dups and int(reads.group(1)) > 0:
            dup = f"{100.0 * int(dups.group(1)) / int(reads.group(1)):.2f}"
    return {"sample": name, "input_reads": total, "alignment_rate_pct": rate, "duplicate_pct": dup,
            "final_reads": _count_reads(samtools, final)}


def _write_align_qc(out: Path, rows: list[dict], extra: list[str] | None = None) -> None:
    a = _analysis()
    cols = ["sample", "input_reads", "alignment_rate_pct", "duplicate_pct", "final_reads", *(extra or [])]
    a.write_tsv(out / "alignment_qc.tsv", cols, [[row.get(c, "") for c in cols] for row in rows])


def _macs_version() -> str:
    env = dict(os.environ)
    env.pop("LD_LIBRARY_PATH", None)
    done = subprocess.run([_bin("macs3"), "--version"], capture_output=True, text=True, env=env, check=False)
    return (done.stdout or done.stderr).strip()


# ---------------------------------------------------------------- chipseq-v1


def chipseq(data: Path, out: Path, downstream) -> list[dict]:
    pipeline = "chipseq-v1"
    _refuse_mixed(data, pipeline)
    method = _analysis()._norm_method(_analysis().requested_method(data))
    refs = load_refs(data)
    samples = _samples(data, pipeline, allow_bam=True)
    work = data / "work" / "upstream"
    logs = out / "logs"
    work.mkdir(parents=True, exist_ok=True)
    logs.mkdir(parents=True, exist_ok=True)
    stages: list[dict] = []
    treat, ctrl, qc = [], [], []
    for slot in samples:
        result = _bowtie2_dedup(slot, refs, work, logs, stages, max_insert=1000, drop_mito=False)
        qc.append({**result["qc"], "role": "control" if _CONTROL.search(slot["key"]) else "treatment"})
        (ctrl if _CONTROL.search(slot["key"]) else treat).append((slot, result["bam"]))
    if not treat:
        raise SystemExit("ChIP/CUT&Tag 需要至少一个处理样本。文件名带 input/control/igg 的被当作对照。")
    _write_align_qc(out, qc, ["role"])
    broad = _param(data, "ZS_PEAK_MODE", ["peakMode", "peak_mode"]) == "broad"
    # Uploaded BAMs carry no mate information here, so they are read as single-end by MACS3.
    paired = all(slot["paired"] for slot, _ in treat + ctrl)
    qvalue = _param(data, "ZS_QVALUE", ["qvalue", "q"], "0.05")
    macs_dir = work / "macs3"
    args = [_bin("macs3"), "callpeak", "-t", *[str(bam) for _, bam in treat]]
    if ctrl:
        args += ["-c", *[str(bam) for _, bam in ctrl]]
    args += ["-f", "BAMPE" if paired else "BAM", "-g", _gsize(data, refs), "-n", "chip", "--outdir", str(macs_dir),
             "-q", qvalue, "--keep-dup", "all"]
    if broad:
        args += ["--broad", "--broad-cutoff", "0.1"]
    _shell(_q(args) + f" 2> {shlex.quote(str(logs / 'macs3.log'))}", stages, "callpeak", "MACS3")
    peaks = _require(macs_dir / ("chip_peaks.broadPeak" if broad else "chip_peaks.narrowPeak"), "MACS3 callpeak")
    if not any(line.strip() for line in peaks.read_text(encoding="utf-8").splitlines()):
        raise SystemExit("MACS3 在 q<{} 下没有调用出峰。作业失败，不返回空峰表。".format(qvalue))
    peak_name = "peaks.broadPeak" if broad else "peaks.narrowPeak"
    shutil.copyfile(peaks, out / peak_name)
    _analysis()._write_stages(out, stages)
    derived = _derived(data, {peak_name: peaks}, None)
    via = "（请求的 MACS2 由 MACS3 执行，callpeak 算法相同）" if method == "macs2" else ""
    info = {
        "engine": (
            f"上游：bowtie2 --very-sensitive → samtools markdup -r → MAPQ≥30 → {_macs_version()} callpeak"
            f"（{'BAMPE' if paired else 'BAM'}，{'broad' if broad else 'narrow'}，q<{qvalue}，"
            f"处理 {len(treat)} 个、对照 {len(ctrl)} 个）{via}"
        ),
        "lines": [f"参考：{refs['species']}/{refs['build']}", "对比对后的读段没有做峰注释到基因。"],
    }
    outputs = downstream(derived, out, upstream=info)
    return [
        {"id": "chipseq.peaks_raw", "path": peak_name, "kind": "bed"},
        {"id": "chipseq.alignment_qc", "path": "alignment_qc.tsv", "kind": "table"},
        {"id": "chipseq.stages", "path": "stages.tsv", "kind": "table"},
        *outputs,
    ]


# ---------------------------------------------------------------- atac-bulk-v1


def atac(data: Path, out: Path, downstream) -> list[dict]:
    pipeline = "atac-bulk-v1"
    a = _analysis()
    _refuse_mixed(data, pipeline)
    refs = load_refs(data)
    samples = _samples(data, pipeline, allow_bam=True)
    meta = _metadata_names(data, samples, required=True, pipeline=pipeline)
    work = data / "work" / "upstream"
    logs = out / "logs"
    work.mkdir(parents=True, exist_ok=True)
    logs.mkdir(parents=True, exist_ok=True)
    stages: list[dict] = []
    qc, bams = [], []
    gsize = _gsize(data, refs)
    qvalue = _param(data, "ZS_QVALUE", ["qvalue", "q"], "0.05")
    peak_files = []
    for slot in samples:
        result = _bowtie2_dedup(slot, refs, work, logs, stages, max_insert=2000, drop_mito=True)
        bams.append((slot["name"], result["bam"]))
        args = [_bin("macs3"), "callpeak", "-t", str(result["bam"]), "-g", gsize, "-n", slot["name"],
                "--outdir", str(work / "macs3"), "-q", qvalue, "--keep-dup", "all"]
        if slot["paired"]:
            args += ["-f", "BAMPE"]
        else:
            args += ["-f", "BAM", "--nomodel", "--shift", "-100", "--extsize", "200"]
        _shell(_q(args) + f" 2> {shlex.quote(str(logs / (slot['name'] + '.macs3.log')))}", stages,
               f"callpeak {slot['name']}", "MACS3")
        peak = _require(work / "macs3" / f"{slot['name']}_peaks.narrowPeak", f"{slot['name']} MACS3")
        n_peaks = sum(1 for line in peak.read_text(encoding="utf-8").splitlines() if line.strip())
        qc.append({**result["qc"], "peaks": n_peaks})
        peak_files.append(peak)
    _write_align_qc(out, qc, ["peaks"])
    consensus = out / "consensus_peaks.bed"
    bedtools = _bedtools()
    cat = " ".join(shlex.quote(str(p)) for p in peak_files)
    _shell(
        f"cut -f1-3 {cat} | LC_ALL=C sort -k1,1 -k2,2n | {_q([bedtools, 'merge', '-i', '-'])} > {shlex.quote(str(consensus))}",
        stages, "consensus peaks", "bedtools merge",
    )
    _require(consensus, "共识峰")
    counts_raw = work / "multicov.tsv"
    _shell(
        f"{_q([bedtools, 'multicov', '-q', '30', '-bams', *[str(b) for _, b in bams], '-bed', str(consensus)])} > {shlex.quote(str(counts_raw))}",
        stages, "count reads per peak", "bedtools multicov",
    )
    names = [name for name, _ in bams]
    rows = []
    totals = [0] * len(names)
    for line in counts_raw.read_text(encoding="utf-8").splitlines():
        parts = line.split("\t")
        if len(parts) < 3 + len(names):
            continue
        values = [int(x) for x in parts[3 : 3 + len(names)]]
        rows.append((f"{parts[0]}:{parts[1]}-{parts[2]}", values))
        totals = [t + v for t, v in zip(totals, values)]
    if not rows:
        raise SystemExit("共识峰上没有计数。作业失败。")
    a.write_tsv(out / "accessibility_counts.tsv", ["peak", *names], [[pid, *vals] for pid, vals in rows])
    a.write_tsv(
        out / "accessibility.tsv",
        ["peak", *names],
        [[pid, *[f"{math.log2(v * 1e6 / t + 1) if t else 0.0:.4f}" for v, t in zip(vals, totals)]] for pid, vals in rows],
    )
    a._write_stages(out, stages)
    derived = _derived(data, {"accessibility.tsv": out / "accessibility.tsv"}, meta)
    info = {
        "engine": (
            f"上游：bowtie2 -X 2000 → samtools markdup -r → 去 chrM、MAPQ≥30 → {_macs_version()} 逐样本 callpeak"
            f" → 合并共识峰 {len(rows)} 个 → bedtools multicov → log2 CPM → Welch + BH"
        ),
        "lines": [f"参考：{refs['species']}/{refs['build']}", "差异检验用 log2 CPM 上的 Welch，不是 DESeq2/DiffBind。"],
    }
    outputs = downstream(derived, out, upstream=info)
    return [
        {"id": "atac.consensus_peaks", "path": "consensus_peaks.bed", "kind": "bed"},
        {"id": "atac.counts", "path": "accessibility_counts.tsv", "kind": "table"},
        {"id": "atac.log2cpm", "path": "accessibility.tsv", "kind": "table"},
        {"id": "atac.alignment_qc", "path": "alignment_qc.tsv", "kind": "table"},
        {"id": "atac.stages", "path": "stages.tsv", "kind": "table"},
        *outputs,
    ]


def _bedtools() -> str:
    try:
        return _bin("bedtools")
    except SystemExit:
        found = shutil.which("bedtools")
        if not found:
            raise SystemExit("未找到 bedtools（ngs_up 或 PATH）。作业失败。")
        return found


# ---------------------------------------------------------------- methylation-v1


def methylation(data: Path, out: Path, downstream) -> list[dict]:
    pipeline = "methylation-v1"
    a = _analysis()
    _refuse_mixed(data, pipeline)
    refs = load_refs(data)
    if not refs.get("bismark"):
        raise SystemExit(f"{refs['species']}/{refs['build']} 没有 Bismark 索引。作业失败，不返回占位结果。")
    samples = _samples(data, pipeline, allow_bam=False)
    meta = _metadata_names(data, samples, required=True, pipeline=pipeline)
    library = _param(data, "ZS_METH_LIBRARY", ["library", "libraryType", "protocol"], "wgbs")
    if library not in {"wgbs", "rrbs"}:
        raise SystemExit(f"methylation-v1 的 library 只接受 wgbs 或 rrbs，收到 {library}。")
    try:
        min_cov = int(_param(data, "ZS_MIN_COVERAGE", ["minCoverage", "min_coverage"], "5"))
    except ValueError as exc:
        raise SystemExit("minCoverage 需要整数。") from exc
    directional = _param(data, "ZS_METH_DIRECTIONAL", ["nonDirectional", "non_directional"]) not in {"1", "true", "yes"}
    bismark = _bin("bismark")
    binary_dir = str(_ngs_bin())
    threads = _threads()
    multicore = str(max(1, threads // 4))
    work = data / "work" / "upstream"
    logs = out / "logs"
    work.mkdir(parents=True, exist_ok=True)
    logs.mkdir(parents=True, exist_ok=True)
    stages: list[dict] = []
    qc, covs = [], []
    for slot in samples:
        name = slot["name"]
        sdir = work / name
        sdir.mkdir(parents=True, exist_ok=True)
        args = [bismark, "align", "--genome", refs["bismark"], "--path_to_bowtie2", binary_dir,
                "--samtools_path", binary_dir, "--multicore", multicore, "-o", str(sdir),
                "--temp_dir", str(sdir / "tmp")]
        if not directional:
            args.append("--non_directional")
        if slot["paired"]:
            args += ["-1", str(slot["r1"]), "-2", str(slot["r2"])]
        else:
            args += ["--single_end", str(slot["r1"])]
        _shell(_q(args) + f" > {shlex.quote(str(logs / (name + '.bismark_align.log')))} 2>&1", stages,
               f"bismark align {name}", "Bismark")
        bams = sorted(p for p in sdir.glob("*.bam") if "deduplicated" not in p.name)
        if len(bams) != 1:
            raise SystemExit(f"{name} 的 Bismark 比对产出 {len(bams)} 个 BAM，预期 1 个。作业失败。")
        bam = bams[0]
        mode = "-p" if slot["paired"] else "-s"
        if library == "wgbs":
            _shell(
                _q([bismark, "dedup", mode, "--bam", "--output_dir", str(sdir), "--samtools_path", binary_dir, str(bam)])
                + f" > {shlex.quote(str(logs / (name + '.bismark_dedup.log')))} 2>&1",
                stages, f"bismark dedup {name}", "Bismark",
            )
            dd = sorted(sdir.glob("*.deduplicated.bam"))
            if len(dd) != 1:
                raise SystemExit(f"{name} 去重后没有唯一的 deduplicated.bam。作业失败。")
            bam = dd[0]
        ext = [bismark, "extract", mode, "--bedGraph", "--gzip", "--parallel", multicore, "-o", str(sdir / "extract"),
               "--samtools_path", binary_dir, str(bam)]
        if slot["paired"]:
            ext.insert(3, "--no_overlap")
        _shell(_q(ext) + f" > {shlex.quote(str(logs / (name + '.bismark_extract.log')))} 2>&1", stages,
               f"bismark extract {name}", "Bismark")
        cov = sorted((sdir / "extract").glob("*.bismark.cov.gz"))
        if len(cov) != 1:
            raise SystemExit(f"{name} 没有生成唯一的 .bismark.cov.gz。作业失败。")
        covs.append((name, cov[0]))
        for report in sdir.glob("*report*.txt"):
            shutil.copyfile(report, logs / f"{name}.{report.name}")
        qc.append({"sample": name, **_bismark_qc(sdir), "library": library})
    beta_rows, per_sample = _beta_matrix(covs, min_cov)
    for row in qc:
        row["cpg_covered"] = per_sample.get(row["sample"], 0)
    a.write_tsv(
        out / "methylation_qc.tsv",
        ["sample", "library", "reads", "mapping_efficiency_pct", "dedup_removed_pct", "cpg_covered"],
        [[row.get(c, "") for c in ["sample", "library", "reads", "mapping_efficiency_pct", "dedup_removed_pct", "cpg_covered"]] for row in qc],
    )
    if not beta_rows:
        raise SystemExit(f"没有 CpG 在所有样本中覆盖度都 ≥ {min_cov}。作业失败，不返回空 beta 表。")
    names = [name for name, _ in covs]
    a.write_tsv(out / "beta.tsv", ["cpg", *names], beta_rows)
    a._write_stages(out, stages)
    derived = _derived(data, {"beta.tsv": out / "beta.tsv"}, meta)
    info = {
        "engine": (
            f"上游：Bismark 3.1.0 align（bowtie2，{'directional' if directional else 'non-directional'}）"
            f"{' → bismark dedup' if library == 'wgbs' else '（RRBS 不去重）'} → bismark extract（CpG）"
            f" → 每个样本覆盖度 ≥ {min_cov} 的 CpG {len(beta_rows)} 个 → Welch + BH，500 bp 内合并 DMR"
        ),
        "lines": [f"参考：{refs['species']}/{refs['build']}", "两条链的 CpG 分别计数，没有合并成一个位点；不是 methylKit/DSS。"],
    }
    outputs = downstream(derived, out, upstream=info)
    return [
        {"id": "methylation.beta", "path": "beta.tsv", "kind": "table"},
        {"id": "methylation.qc", "path": "methylation_qc.tsv", "kind": "table"},
        {"id": "methylation.stages", "path": "stages.tsv", "kind": "table"},
        *outputs,
    ]


def _bismark_qc(sdir: Path) -> dict:
    reads = eff = dedup = ""
    for report in sdir.glob("*report*.txt"):
        text = report.read_text(encoding="utf-8", errors="replace")
        m = re.search(r"Sequence (?:pairs )?analysed in total:\s*(\d+)", text)
        reads = m.group(1) if m else reads
        m = re.search(r"Mapping efficiency:\s*([\d.]+)%", text)
        eff = m.group(1) if m else eff
        m = re.search(r"Total number duplicated alignments removed:\s*\d+\s*\(([\d.]+)%\)", text)
        dedup = m.group(1) if m else dedup
    return {"reads": reads, "mapping_efficiency_pct": eff, "dedup_removed_pct": dedup}


def _beta_matrix(covs: list[tuple[str, Path]], min_cov: int) -> tuple[list[list[str]], dict[str, int]]:
    """Intersect CpGs covered >= min_cov in every sample; memory stays at the first sample's set.

    `per_sample` reports each sample's own covered-CpG count, not the running
    intersection, so the QC table says what was actually seen in that sample.
    """
    kept: dict[str, list[float]] | None = None
    per_sample: dict[str, int] = {}
    for name, path in covs:
        current: dict[str, float] = {}
        covered = 0
        with gzip.open(path, "rt", encoding="utf-8") as src:
            for line in src:
                parts = line.rstrip("\n").split("\t")
                if len(parts) < 6:
                    continue
                meth, unmeth = int(parts[4]), int(parts[5])
                depth = meth + unmeth
                if depth < min_cov:
                    continue
                covered += 1
                key = f"{parts[0]}:{int(parts[1]) - 1}-{parts[2]}"
                if kept is None or key in kept:
                    current[key] = meth / depth
        per_sample[name] = covered
        if kept is None:
            kept = {key: [value] for key, value in current.items()}
        else:
            kept = {key: values + [current[key]] for key, values in kept.items() if key in current}
        del current
        if not kept:
            break
    rows = []
    for key, values in (kept or {}).items():
        if len(values) == len(covs):
            rows.append([key, *[f"{v:.4f}" for v in values]])
    rows.sort(key=lambda row: (_chrom_key(row[0].split(":")[0]), int(row[0].split(":")[1].split("-")[0])))
    return rows, per_sample


def _chrom_key(chrom: str) -> tuple[int, str]:
    raw = chrom[3:] if chrom.lower().startswith("chr") else chrom
    return (int(raw), "") if raw.isdigit() else (1000, raw)


# ---------------------------------------------------------------- hic-v1


def hic(data: Path, out: Path, downstream) -> list[dict]:
    pipeline = "hic-v1"
    a = _analysis()
    _refuse_mixed(data, pipeline)
    method = a._norm_method(a.requested_method(data))
    refs = load_refs(data)
    if not refs.get("bwa"):
        raise SystemExit(f"{refs['species']}/{refs['build']} 没有 BWA 索引。作业失败，不返回占位结果。")
    samples = _samples(data, pipeline, allow_bam=False, need_pairs=True)
    meta = _metadata_names(data, samples, required=False, pipeline=pipeline)
    try:
        resolution = int(_param(data, "ZS_HIC_RESOLUTION", ["resolution", "binSize"], "1000000"))
    except ValueError as exc:
        raise SystemExit("resolution 需要整数 bp。") from exc
    include_trans = _param(data, "ZS_HIC_CONTACTS", ["contacts"]) == "all"
    want_hic = _param(data, "ZS_HIC_JUICER", ["juicer", "hicFile"], "1") not in {"0", "false", "no"} or method == "juicer"
    threads = str(_threads())
    work = data / "work" / "upstream"
    logs = out / "logs"
    work.mkdir(parents=True, exist_ok=True)
    logs.mkdir(parents=True, exist_ok=True)
    sizes = _chrom_sizes(refs, work)
    stages: list[dict] = []
    qc_rows, pixels_by_sample = [], []
    hic_notes = []
    for slot in samples:
        name = slot["name"]
        pairs = work / f"{name}.pairs.gz"
        stats = logs / f"{name}.dedup.stats"
        script = (
            f"{_q([_bin('bwa'), 'mem', '-SP5M', '-t', threads, refs['bwa']])} {_reads_cat(slot['r1'])} {_reads_cat(slot['r2'])}"
            f" 2> {shlex.quote(str(logs / (name + '.bwa.log')))}"
            f" | {_q([_bin('pairtools'), 'parse', '--min-mapq', '30', '--walks-policy', '5unique', '--max-inter-align-gap', '30', '--nproc-in', threads, '--nproc-out', threads, '--chroms-path', str(sizes), '--drop-sam', '--drop-seq'])}"
            f" | {_q([_bin('pairtools'), 'sort', '--nproc', threads, '--tmpdir', str(work)])}"
            f" | {_q([_bin('pairtools'), 'dedup', '--nproc-in', threads, '--nproc-out', threads, '--output-stats', str(stats), '-o', str(pairs)])}"
        )
        _shell(script, stages, f"bwa+pairtools {name}", "bwa mem -SP5M, pairtools")
        _require(pairs, f"{name} pairtools")
        cool = out / f"{name}.cool"
        _shell(
            _q([_bin("cooler"), "cload", "pairs", "-c1", "2", "-p1", "3", "-c2", "4", "-p2", "5",
                f"{sizes}:{resolution}", str(pairs), str(cool)]),
            stages, f"cooler cload {name}", "cooler",
        )
        _require(cool, f"{name} cooler")
        if want_hic:
            mem = max(4096, int(os.environ.get("ZS_MEM_MB", "16384") or 16384) // 2)
            hic_path = out / f"{name}.hic"
            juicer_in = work / f"{name}.juicer.pairs.gz"
            # Juicer Tools takes the input format from the first line alone: a first line
            # starting with '#' selects its 4DN pairs reader, but each later '#' line is
            # then read as data and crashes the parser on the column count. The copy it
            # gets therefore carries exactly one header line.
            _shell(
                "{ echo '#columns: readID chrom1 pos1 chrom2 pos2 strand1 strand2 pair_type';"
                f" gzip -dc {shlex.quote(str(pairs))} | grep -v '^#'; }} | gzip -c > {shlex.quote(str(juicer_in))}",
                stages, f"juicer input {name}", "gzip, grep",
            )
            _require(juicer_in, f"{name} juicer 输入")
            _shell(
                f"JAVA_TOOL_OPTIONS=-Xmx{mem}m {_q([_bin('juicer_tools'), 'pre', '-r', str(resolution), str(juicer_in), str(hic_path), str(sizes)])}"
                f" > {shlex.quote(str(logs / (name + '.juicer_pre.log')))} 2>&1",
                stages, f"juicer_tools pre {name}", "Juicer Tools 2.20",
            )
            _require(hic_path, f"{name} juicer_tools pre")
            hic_notes.append(f"{name}.hic")
        qc_rows.append({"sample": name, **_pairtools_stats(stats)})
        pixels_by_sample.append((name, _cooler_pixels(cool, include_trans, stages)))
    a.write_tsv(
        out / "hic_qc.tsv",
        ["sample", "total", "total_mapped", "total_dups", "total_nodups", "cis", "trans", "cis_fraction"],
        [[row.get(c, "") for c in ["sample", "total", "total_mapped", "total_dups", "total_nodups", "cis", "trans", "cis_fraction"]] for row in qc_rows],
    )
    names = [name for name, _ in pixels_by_sample]
    totals = [sum(pix.values()) for _, pix in pixels_by_sample]
    keys = sorted({key for _, pix in pixels_by_sample for key in pix})
    if not keys:
        raise SystemExit("cooler 中没有接触。作业失败，不返回空矩阵。")
    a.write_tsv(
        out / "contacts.tsv",
        ["bin_pair", *names],
        [[key, *[f"{(pix.get(key, 0) * 1e6 / tot) if tot else 0.0:.4f}" for (_, pix), tot in zip(pixels_by_sample, totals)]] for key in keys],
    )
    a._write_stages(out, stages)
    derived = _derived(data, {"contacts.tsv": out / "contacts.tsv"}, meta)
    info = {
        "engine": (
            f"上游：bwa mem -SP5M → pairtools parse（MAPQ≥30，5unique）/sort/dedup → cooler {resolution} bp"
            f" → {'全部' if include_trans else '染色体内'}接触按每百万归一 → 汇总"
            + ("与分组差异" if meta is not None else "")
        ),
        "lines": [
            f"参考：{refs['species']}/{refs['build']}",
            ("juicer_tools pre 生成 " + "、".join(hic_notes) + "（Juicer Tools，不是 CUDA Juicer 全流程）") if hic_notes else "未生成 .hic。",
            "不从 FASTQ 调用 TAD 或 loop；不是 HiC-Pro。",
        ],
    }
    outputs = downstream(derived, out, upstream=info)
    up = [
        {"id": "hic.qc", "path": "hic_qc.tsv", "kind": "table"},
        {"id": "hic.contacts", "path": "contacts.tsv", "kind": "table"},
        {"id": "hic.stages", "path": "stages.tsv", "kind": "table"},
    ]
    for name in names:
        up.append({"id": f"hic.cool.{name}", "path": f"{name}.cool", "kind": "cool"})
        if f"{name}.hic" in hic_notes:
            up.append({"id": f"hic.hic.{name}", "path": f"{name}.hic", "kind": "hic"})
    return [*up, *outputs]


def _pairtools_stats(path: Path) -> dict:
    stats: dict[str, str] = {}
    if path.is_file():
        for line in path.read_text(encoding="utf-8").splitlines():
            parts = line.split("\t")
            if len(parts) == 2 and parts[0] in {"total", "total_mapped", "total_dups", "total_nodups", "cis", "trans"}:
                stats[parts[0]] = parts[1]
    try:
        cis, trans = int(stats.get("cis", 0)), int(stats.get("trans", 0))
        stats["cis_fraction"] = f"{cis / (cis + trans):.4f}" if cis + trans else ""
    except ValueError:
        stats["cis_fraction"] = ""
    return stats


def _cooler_pixels(cool: Path, include_trans: bool, stages: list[dict]) -> dict[str, int]:
    dump = cool.with_suffix(".pixels.tsv")
    _shell(f"{_q([_bin('cooler'), 'dump', '--join', '-t', 'pixels', str(cool)])} > {shlex.quote(str(dump))}",
           stages, f"cooler dump {cool.stem}", "cooler")
    pixels: dict[str, int] = {}
    with dump.open(encoding="utf-8") as src:
        for line in src:
            p = line.rstrip("\n").split("\t")
            if len(p) < 7:
                continue
            if not include_trans and p[0] != p[3]:
                continue
            pixels[f"{p[0]}:{p[1]}-{p[2]}|{p[3]}:{p[4]}-{p[5]}"] = int(float(p[6]))
    dump.unlink()
    return pixels
