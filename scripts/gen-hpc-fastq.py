#!/usr/bin/env python3
"""Generate a small synthetic paired-end FASTQ pair on the HPC login node."""
import gzip
import random
from pathlib import Path

random.seed(42)
bases = "ACGT"
out = Path.home() / "zhisheng-test" / "input"
out.mkdir(parents=True, exist_ok=True)


def reads(n: int, prefix: str) -> None:
    with gzip.open(out / f"{prefix}_R1.fastq.gz", "wt") as f1, gzip.open(out / f"{prefix}_R2.fastq.gz", "wt") as f2:
        for i in range(n):
            seq1 = "".join(random.choice(bases) for _ in range(150))
            seq2 = "".join(random.choice(bases) for _ in range(150))
            q = "I" * 150
            f1.write(f"@synth_{i}\n{seq1}\n+\n{q}\n")
            f2.write(f"@synth_{i}\n{seq2}\n+\n{q}\n")


reads(2000, "demo")
for p in sorted(out.iterdir()):
    print(f"{p.name} {p.stat().st_size}")
print("OK")
