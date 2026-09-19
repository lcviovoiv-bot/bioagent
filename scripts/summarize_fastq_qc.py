#!/usr/bin/env python3
"""Write reproducible pre/post FASTQ QC metrics and a read-retention SVG."""

from __future__ import annotations

import argparse
import gzip
from pathlib import Path
from typing import Iterator


def open_fastq(path: Path):
    return gzip.open(path, "rt") if path.suffix == ".gz" else path.open("r")


def records(path: Path) -> Iterator[tuple[str, str]]:
    with open_fastq(path) as handle:
        while True:
            header = handle.readline()
            if not header:
                return
            header = header.lstrip("\ufeff")
            seq = handle.readline().strip()
            plus = handle.readline()
            qual = handle.readline().strip()
            if not header.startswith("@") or not plus.startswith("+") or len(seq) != len(qual):
                raise ValueError(f"invalid FASTQ record in {path}")
            yield seq.upper(), qual


def metrics(path: Path) -> dict[str, float | int | str]:
    reads = bases = gc = n_bases = q30_bases = 0
    for seq, qual in records(path):
        reads += 1
        bases += len(seq)
        gc += seq.count("G") + seq.count("C")
        n_bases += seq.count("N")
        q30_bases += sum(ord(char) - 33 >= 30 for char in qual)
    return {
        "file": path.name,
        "reads": reads,
        "bases": bases,
        "mean_length": round(bases / reads, 2) if reads else 0,
        "gc_fraction": round(gc / bases, 6) if bases else 0,
        "n_fraction": round(n_bases / bases, 6) if bases else 0,
        "q30_fraction": round(q30_bases / bases, 6) if bases else 0,
    }


def write_svg(output: Path, before: int, after: int) -> None:
    max_reads = max(before, after, 1)
    before_h = round(220 * before / max_reads)
    after_h = round(220 * after / max_reads)
    retention = 100 * after / before if before else 0
    output.write_text(
        f"""<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
<rect width="640" height="360" fill="white"/>
<text x="320" y="35" text-anchor="middle" font-family="Arial" font-size="20">FASTQ read retention after cleaning</text>
<line x1="100" y1="290" x2="580" y2="290" stroke="#333" stroke-width="2"/>
<rect x="190" y="{290 - before_h}" width="100" height="{before_h}" fill="#5B8FF9"/>
<rect x="390" y="{290 - after_h}" width="100" height="{after_h}" fill="#61DDAA"/>
<text x="240" y="315" text-anchor="middle" font-family="Arial">Raw</text>
<text x="440" y="315" text-anchor="middle" font-family="Arial">Clean</text>
<text x="240" y="{282 - before_h}" text-anchor="middle" font-family="Arial">{before:,}</text>
<text x="440" y="{282 - after_h}" text-anchor="middle" font-family="Arial">{after:,}</text>
<text x="320" y="345" text-anchor="middle" font-family="Arial">Retention: {retention:.2f}%</text>
</svg>
""",
        encoding="utf-8",
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--before", nargs="+", required=True, type=Path)
    parser.add_argument("--after", nargs="+", required=True, type=Path)
    parser.add_argument("--out-dir", required=True, type=Path)
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    rows = [("raw", metrics(path)) for path in args.before] + [("clean", metrics(path)) for path in args.after]
    columns = ["stage", "file", "reads", "bases", "mean_length", "gc_fraction", "n_fraction", "q30_fraction"]
    with (args.out_dir / "qc_summary.tsv").open("w", encoding="utf-8", newline="\n") as handle:
        handle.write("\t".join(columns) + "\n")
        for stage, row in rows:
            handle.write("\t".join(str(row[column]) if column != "stage" else stage for column in columns) + "\n")

    write_svg(
        args.out_dir / "qc_read_retention.svg",
        sum(int(row["reads"]) for stage, row in rows if stage == "raw"),
        sum(int(row["reads"]) for stage, row in rows if stage == "clean"),
    )


if __name__ == "__main__":
    main()
