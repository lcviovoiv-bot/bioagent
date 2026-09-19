#!/usr/bin/env python3
"""Build a tiny but real RNA-seq test on the HPC node.

1. Reads a small reference FASTA (plentiCRISPR plasmid).
2. Writes a minimal GTF with one gene/transcript.
3. Simulates paired-end reads sampled from the reference with ~2% mutations,
   periodic adapter contamination, and low-quality 3' tails.

Real toolchain (STAR/samtools/featureCounts) then runs against these files.
"""
import gzip
import random
import re
import sys
from pathlib import Path

random.seed(7)
HOME = Path.home()
REF_DIR = HOME / "zhisheng-test" / "ref"
REF_DIR.mkdir(parents=True, exist_ok=True)
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else HOME / "biogenius-agent" / "plentiCRISPR.fa"

# --- read reference FASTA (single contig expected) ---
seq = ""
with SRC.open() as fh:
    for line in fh:
        line = line.strip()
        if line.startswith(">"):
            name = line[1:].split()[0]
            continue
        seq += line.upper()
seq = seq.replace("N", random.choice("ACGT"))
print(f"reference={name} length={len(seq)}")

# --- minimal GTF ---
gtf = REF_DIR / "genes.gtf"
gene_len = min(3000, len(seq))
with gtf.open("w") as fh:
    fh.write(f"{name}\tmini\tgene\t1\t{gene_len}\t.\t+\t.\tgene_id \"g1\"; gene_name \"plasmid_gene\";\n")
    fh.write(f"{name}\tmini\ttranscript\t1\t{gene_len}\t.\t+\t.\tgene_id \"g1\"; transcript_id \"t1\";\n")
    exon = 0
    for start in range(1, gene_len + 1, 500):
        end = min(start + 499, gene_len)
        exon += 1
        fh.write(
            f"{name}\tmini\texon\t{start}\t{end}\t.\t+\t.\tgene_id \"g1\"; transcript_id \"t1\"; "
            f"exon_number \"{exon}\";\n"
        )
print(f"gtf={gtf}")

# --- simulate paired reads from the reference (2% mutation) ---
def mutate(s: str) -> str:
    out = []
    for c in s:
        if random.random() < 0.02:
            out.append(random.choice([b for b in "ACGT" if b != c]))
        else:
            out.append(c)
    return "".join(out)


def revcomp(s: str) -> str:
    return s.translate(str.maketrans("ACGT", "TGCA"))[::-1]


N = 2000
RL = 100
ADAPTER_R1 = "AGATCGGAAGAGCACACGTCTGAACTCCAGTCA"
ADAPTER_R2 = "AGATCGGAAGAGCGTCGTGTAGGGAAAGAGTGT"
outdir = HOME / "zhisheng-test" / "input"
outdir.mkdir(parents=True, exist_ok=True)
with gzip.open(outdir / "demo_R1.fastq.gz", "wt") as f1, gzip.open(outdir / "demo_R2.fastq.gz", "wt") as f2:
    for i in range(N):
        start = random.randint(0, len(seq) - 2 * RL)
        frag = seq[start : start + 2 * RL]
        r1 = mutate(frag[:RL])
        r2 = mutate(revcomp(frag[RL:]))
        if i % 4 == 0:
            r1 += ADAPTER_R1
            r2 += ADAPTER_R2
        q1 = "I" * len(r1)
        q2 = "I" * len(r2)
        if i % 5 == 0:
            q1 = q1[:-12] + "#" * 12
            q2 = q2[:-12] + "#" * 12
        f1.write(f"@sim_{i}\n{r1}\n+\n{q1}\n")
        f2.write(f"@sim_{i}\n{r2}\n+\n{q2}\n")
print(f"fastq={N} pairs, core_readlen={RL}, adapter_contaminated={N // 4}, low_quality_tail={N // 5}")
print("OK")
