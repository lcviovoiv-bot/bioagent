#!/usr/bin/env python3
"""Regenerate the bundled demo FASTQ for `bulk-rnaseq-fastq-v1`.

Why this exists
---------------
The old demo reads were four synthetic records (384 bytes). fastp, FastQC and
STAR all passed on them, then featureCounts aborted with
`ERROR: No paired-end reads were detected` — the credits were already frozen and
the user had waited on the queue for nothing.

The Tianhe reference used by the pipeline is built from the lentiCRISPR v2
plasmid (see scripts/rebuild-star-index.sh: `--genomeFastaFiles
"$REF_DIR/plentiCRISPR.fa"`), so demo reads must come from that same sequence to
align at all. This script simulates a realistic small paired-end RNA-seq set
from it: proper `_1/_2` mates, sequencing errors, adapter contamination and
degrading 3' quality tails (so fastp actually has something to trim).

Source of the sequence: NCBI nuccore MP527395.1 ("Sequence 27 from Patent
EP3600449", 14,873 bp) — lentiCRISPR v2, Addgene #52961. Verified by the
presence of Addgene's own sequencing primers hU6-F (GAGGGCCTATTTCCCATGATT) and
LKO.1 5' (GACTATCATATGCTTACCGT). Plasmids are circular, so a different linear
start point than Addgene's file is expected and harmless.

Usage
-----
    python3 scripts/generate-demo-fastq.py [REF_FASTA] [OUT_DIR] [PAIRS]
"""
import gzip
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REF = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "data" / "demo" / "ref" / "lentiCRISPRv2.fa"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "data" / "demo"
PAIRS = int(sys.argv[3]) if len(sys.argv) > 3 else 20000

READ_LEN = 150
FRAGMENT = 320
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
    seq = read_fasta(REF)
    if len(seq) < FRAGMENT:
        raise SystemExit(f"reference too short: {len(seq)}")
    OUT.mkdir(parents=True, exist_ok=True)
    # Ship gzipped only: the pipeline globs `*_R1.f*q*` so `.fastq.gz` matches,
    # and 20k pairs compress from 6.4 MB to 2.2 MB per mate.
    r1_path = OUT / "sample_R1.fastq.gz"
    r2_path = OUT / "sample_R2.fastq.gz"
    span = len(seq) - FRAGMENT

    with gzip.open(r1_path, "wt") as f1, gzip.open(r2_path, "wt") as f2:
        for i in range(PAIRS):
            start = random.randint(0, span)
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

    print(f"wrote {PAIRS} pairs from {len(seq)} bp reference")
    for p in (r1_path, r2_path):
        print(f"  {p.name}: {p.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
