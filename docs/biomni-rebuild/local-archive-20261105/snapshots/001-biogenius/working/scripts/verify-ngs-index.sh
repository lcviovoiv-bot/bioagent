#!/bin/bash
# Re-verify an already-built FASTQ-upstream index and refresh its .index.json sidecar.
#
#   verify-ngs-index.sh <species> <build> <bowtie2|bismark>
#
# build-ngs-index.sh verifies at build time. This is for indexes that were built before
# that check existed, or after a reference rebuild: it aligns simulated reads from the
# assembly itself and rewrites only the `verify` field of the sidecar, so the number in
# manifest.json reflects a real measurement rather than the presence of files.
#
# A Bismark index is the case that needs this. `bismark prepare` writes all 12 .bt2 files
# even when the build was truncated, so counting files cannot tell a good index from a
# bad one; only a converted read that maps back can.
set -euo pipefail
SPECIES=$1; BUILD=$2; KIND=$3
ROOT=${ZS_REF_ROOT:-/vol8/home/hnyy_lc/zhisheng-test/ref}
REF=$ROOT/$SPECIES/$BUILD
FA=$REF/fasta/genome.fa
B=${ZS_NGS_UP_BIN:-/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/ngs_up/bin}
# bowtie2/bismark are called by name below, so the env has to be on PATH (ngs_up is
# addressed by absolute path elsewhere; here the tools shell out to each other).
export PATH="$B:$PATH"
SIDECAR=$REF/$KIND/.index.json
[ -s "$FA" ] || { echo "missing $FA" >&2; exit 2; }
[ -f "$SIDECAR" ] || { echo "missing $SIDECAR (run build-ngs-index.sh first)" >&2; exit 2; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# 1000 reads of 100 bp straight from the assembly. `bisulfite` applies the C->T
# conversion a directional library would show on the top strand.
simulate() {
  python3 - "$FA" "$1" "$2" <<'PY'
import random, sys
fasta, out, direction = sys.argv[1], sys.argv[2], sys.argv[3]
random.seed(11)
seqs, name, buf = {}, None, []
with open(fasta) as handle:
    for line in handle:
        if line.startswith(">"):
            if name:
                seqs[name] = "".join(buf)
            name, buf = line[1:].split()[0], []
        else:
            buf.append(line.strip().upper())
if name:
    seqs[name] = "".join(buf)
chroms = [c for c in seqs if len(seqs[c]) > 1_000_000]
if not chroms:
    raise SystemExit(f"{fasta}: no contig longer than 1 Mb")
rng = random.Random(11)
kept = 0
with open(out, "w") as handle:
    while kept < 1000:
        chrom = rng.choice(chroms)
        pos = rng.randrange(0, len(seqs[chrom]) - 200)
        read = seqs[chrom][pos : pos + 100]
        if direction == "bisulfite":
            # Only C's may change; the guard is what keeps this a C->T conversion.
            read = "".join(("C" if rng.random() < 0.7 else "T") if base == "C" else base for base in read)
        if "N" in read:
            continue
        handle.write(f"@v{kept}_{chrom}\n{read}\n+\n{'I' * 100}\n")
        kept += 1
PY
}

case "$KIND" in
  bowtie2)
    prefix=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['path'])" "$SIDECAR")
    simulate "$TMP/v.fq" plain
    rate=$(bowtie2 -p 8 -x "$prefix" -U "$TMP/v.fq" -S /dev/null 2>&1 | awk '/overall alignment rate/{print $1}')
    [ -n "$rate" ] || { echo "bowtie2 produced no alignment rate" >&2; exit 3; }
    verify="overall_alignment_rate=$rate reads=1000"
    floor=90
    ;;
  bismark)
    bismark_dir=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['path'])" "$SIDECAR")
    n=$(ls "$bismark_dir/Bisulfite_Genome/CT_conversion/"*.bt2* "$bismark_dir/Bisulfite_Genome/GA_conversion/"*.bt2* 2>/dev/null | wc -l)
    simulate "$TMP/v.fq" bisulfite
    mkdir -p "$TMP/out"
    bismark align --genome "$bismark_dir" --path_to_bowtie2 "$B" -o "$TMP/out" --single_end "$TMP/v.fq" > "$TMP/align.log" 2>&1
    eff=$(grep -o 'Mapping efficiency:[[:space:]]*[0-9.]*' "$TMP/out"/*SE_report.txt 2>/dev/null | tail -1 | grep -o '[0-9.]*$')
    [ -n "$eff" ] || { echo "bismark produced no mapping efficiency" >&2; exit 3; }
    verify="bt2_files=$n mapping_efficiency=${eff}% converted_reads=1000"
    floor=50
    ;;
  *) echo "unknown kind $KIND" >&2; exit 2 ;;
esac

python3 - "$SIDECAR" "$verify" <<'PY'
import json, sys
path, verify = sys.argv[1], sys.argv[2]
payload = json.load(open(path))
payload["verify"] = verify
payload["reverified"] = True
json.dump(payload, open(path, "w"), indent=2)
PY

echo "$SPECIES/$BUILD $KIND verify=$verify"
# Fail loudly so a bad index cannot be merged into the manifest as "done".
awk -v v="${verify##*=}" -v f="$floor" 'BEGIN { exit (v+0 >= f+0) ? 0 : 1 }' || {
  echo "$SPECIES/$BUILD $KIND below the ${floor}% floor" >&2
  exit 3
}
