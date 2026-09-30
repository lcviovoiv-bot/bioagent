#!/usr/bin/env python3
"""Regenerate the bundled demo FASTQ for `bulk-rnaseq-fastq-v1`.

Why this exists
---------------
The old demo reads were four synthetic records (384 bytes). fastp, FastQC and
STAR all passed on them, then featureCounts aborted with
`ERROR: No paired-end reads were detected` — credits already frozen, user waiting
on the queue for nothing.

What the Tianhe reference actually is
-------------------------------------
Read the index, not the old scripts: `ref/star_index/genomeParameters.txt` shows
the index was built from `/vol8/home/hnyy_lc/zhisheng-test/qc-incoming/ecoli.fna`
with `ecoli.gtf` — **E. coli K-12 MG1655 (NC_000913.3)**, NOT the lentiCRISPR
plasmid that `scripts/rebuild-star-index.sh` still mentions. Demo reads must come
from that exact FASTA or they align to nothing and every gene counts 0.

So: sample fragments from the annotated exons of that genome (kept in
data/demo/ref/), mutate them, add adapter read-through and degrading 3' quality
so fastp actually has work to do. Reads fall inside genes, so featureCounts
returns a non-zero matrix — the demo shows a real result, not an empty table.

Usage
-----
    python3 scripts/generate-demo-fastq.py [GENOME_FASTA] [GTF] [OUT_DIR] [PAIRS]
"""
import gzip
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REF_DIR = ROOT / "data" / "demo" / "ref"
GENOME = Path(sys.argv[1]) if len(sys.argv) > 1 else REF_DIR / "ecoli.fna"
GTF = Path(sys.argv[2]) if len(sys.argv) > 2 else REF_DIR / "ecoli.gtf"
OUT = Path(sys.argv[3]) if len(sys.argv) > 3 else ROOT / "data" / "demo"
PAIRS = int(sys.argv[4]) if len(sys.argv) > 4 else 20000

READ_LEN = 150
FRAGMENT = 320
# Most reads come from genes; a minority from anywhere on the genome so the
# alignment rate is not a giveaway-perfect 100%.
INTERGENIC_SHARE = 0.15
ADAPTER = "AGATCGGAAGAGCACACGTCTGAACTCCAGTCA"
MUTATION_RATE = 0.02
ADAPTER_RATE = 0.03

random.seed(20260930)

COMP = {"A": "T", "C": "G", "G": "C", "T": "A", "N": "N"}


def revcomp(s: str) -> str:
    return "".join(COMP[b] for b in reversed(s))


def read_fasta(path: Path) -> str:
    seq = []
    for line in path.read_text().splitlines():
        if line.startswith(">"):
            continue
        seq.append(line.strip())
    return "".join(seq).upper()


def read_exons(path: Path) -> list[tuple[int, int]]:
    """Exon intervals (0-based, half-open) long enough to hold a fragment."""
    spans: list[tuple[int, int]] = []
    for line in path.read_text().splitlines():
        if line.startswith("#"):
            continue
        f = line.split("\t")
        if len(f) < 8 or f[2] != "exon":
            continue
        start, end = int(f[3]) - 1, int(f[4])
        if end - start >= FRAGMENT + 20:
            spans.append((start, end))
    return spans


def mutate(seq: str) -> str:
    out = list(seq)
    for i in range(len(out)):
        if random.random() < MUTATION_RATE:
            out[i] = random.choice("ACGT")
    return "".join(out)


def quals(length: int) -> str:
    """High quality up front, degrading 3' tail — fastp's cut_tail has work to do."""
    scores = []
    for i in range(length):
        if i < length * 0.75:
            scores.append(random.randint(35, 40))
        else:
            scores.append(random.randint(12, 30))
    return "".join(chr(33 + q) for q in scores)


def main() -> None:
    seq = read_fasta(GENOME)
    exons = read_exons(GTF)
    if not exons:
        raise SystemExit(f"no usable exons in {GTF}")
    OUT.mkdir(parents=True, exist_ok=True)
    r1_path = OUT / "sample_R1.fastq.gz"
    r2_path = OUT / "sample_R2.fastq.gz"
    weights = [e - s for s, e in exons]
    span = len(seq) - FRAGMENT

    with gzip.open(r1_path, "wt") as f1, gzip.open(r2_path, "wt") as f2:
        for i in range(PAIRS):
            if random.random() < INTERGENIC_SHARE:
                start = random.randint(0, span)
            else:
                s, e = random.choices(exons, weights=weights, k=1)[0]
                start = random.randint(s, e - FRAGMENT - 1)
            frag = seq[start : start + FRAGMENT]
            r1 = mutate(frag[:READ_LEN])
            r2 = mutate(revcomp(frag[-READ_LEN:]))
            # A few reads carry adapter read-through at the 3' end.
            if random.random() < ADAPTER_RATE:
                cut = random.randint(20, 40)
                r1 = r1[:-cut] + ADAPTER[:cut]
            if random.random() < ADAPTER_RATE:
                cut = random.randint(20, 40)
                r2 = r2[:-cut] + ADAPTER[:cut]
            name = f"@DEMO.{i + 1}"
            f1.write(f"{name}/1\n{r1}\n+\n{quals(len(r1))}\n")
            f2.write(f"{name}/2\n{r2}\n+\n{quals(len(r2))}\n")

    print(f"wrote {PAIRS} pairs from {len(seq)} bp genome, {len(exons)} exons")
    for p in (r1_path, r2_path):
        print(f"  {p.name}: {p.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
