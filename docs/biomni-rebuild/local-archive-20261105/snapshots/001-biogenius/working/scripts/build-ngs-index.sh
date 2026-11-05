#!/bin/bash
# yhbatch job: build one FASTQ-upstream index for <species>/<build> under the Tianhe ref tree.
#
#   build-ngs-index.sh <species> <build> <bowtie2|bismark>
#
# Writes <ref>/<kind>/ plus a sidecar <ref>/<kind>/.index.json, and verifies the
# index by aligning simulated reads. manifest.json is deliberately not touched:
# concurrent jobs would race on it. Run scripts/merge-ngs-manifest.py afterwards.
#
# Submit one job per species and kind, e.g.:
#   for s in yeast/R64-1-1 human/GRCh38; do for k in bowtie2 bismark; do
#     yhbatch -N 1 -n 32 -p ft_test -J idx -o <logs>/$(basename $s)-$k.%j.log \
#       build-ngs-index.sh ${s%/*} ${s#*/} $k
#   done; done
set -euo pipefail
SPECIES=$1; BUILD=$2; KIND=$3
ROOT=${ZS_REF_ROOT:-/vol8/home/hnyy_lc/zhisheng-test/ref}
REF=$ROOT/$SPECIES/$BUILD
FA=$REF/fasta/genome.fa
# ngs_up is addressed by absolute path: activating it would shadow biomni_e1's python.
B=${ZS_NGS_UP_BIN:-/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/ngs_up/bin}
export PATH=$B:$PATH
CPUS=${SLURM_CPUS_ON_NODE:-${SLURM_NTASKS:-32}}
[ -s "$FA" ] || { echo "missing $FA" >&2; exit 2; }
echo "node=$(hostname) kind=$KIND ref=$REF cpus=$CPUS start=$(date -Is)"
start=$(date +%s)

# Reads simulated from the assembly itself. Two flavours: plain reads for bowtie2,
# C->T converted reads for the bisulfite index (an unconverted read cannot map there).
simulate() {
  python3 - "$FA" "$1" "$2" <<'PY'
import random, sys
fasta, out, direction = sys.argv[1], sys.argv[2], sys.argv[3]
random.seed(7)
seqs, name, buf = {}, None, []
with open(fasta) as handle:
    for line in handle:
        if line.startswith(">"):
            if name:
                seqs[name] = "".join(buf)
            name, buf = line[1:].split()[0], []
            if len(seqs) >= 5:
                break
        else:
            buf.append(line.strip())
if name and name not in seqs:
    seqs[name] = "".join(buf)
names = [n for n, s in seqs.items() if len(s) > 10000]
if not names:
    raise SystemExit(f"{fasta}: no contig longer than 10 kb")
n = 0
with open(out, "w") as handle:
    while n < 2000:
        chrom = random.choice(names)
        seq = seqs[chrom]
        pos = random.randrange(0, len(seq) - 50)
        read = seq[pos : pos + 50].upper()
        if "N" in read:
            continue
        if direction == "bisulfite":
            read = read.replace("C", "T")  # top-strand library, fully converted
        handle.write(f"@r{n}_{chrom}_{pos}\n{read}\n+\n{'I' * 50}\n")
        n += 1
PY
}

case "$KIND" in
  bowtie2)
    mkdir -p "$REF/bowtie2"
    bowtie2-build --threads "$CPUS" "$FA" "$REF/bowtie2/genome" > "$REF/bowtie2/build.log" 2>&1
    tool="bowtie2-build $(bowtie2-build --version | head -1 | awk '{print $NF}') (ngs_up)"
    path=$REF/bowtie2/genome
    simulate "$REF/bowtie2/verify.fq" plain
    rate=$(bowtie2 -p 8 -x "$path" -U "$REF/bowtie2/verify.fq" -S /dev/null 2>&1 | awk '/overall alignment rate/{print $1}')
    verify="overall_alignment_rate=$rate reads=2000"
    # A half-built index still writes .bt2 files, so the alignment rate is the real check.
    awk -v r="${rate%\%}" 'BEGIN { exit (r+0 >= 90) ? 0 : 1 }' || { echo "bowtie2 verify failed ($rate)" >&2; exit 3; }
    ;;
  bismark)
    mkdir -p "$REF/bismark"
    ln -sfn ../fasta/genome.fa "$REF/bismark/genome.fa"
    half=$(( CPUS / 2 )); [ "$half" -ge 2 ] || half=2
    bismark prepare --bowtie2 --parallel "$half" --path_to_aligner "$B" "$REF/bismark" > "$REF/bismark/build.log" 2>&1
    tool="bismark $(bismark --version 2>&1 | head -1 | grep -o 'v[0-9.]*' | head -1) Rust suite, prepare --bowtie2 (ngs_up)"
    path=$REF/bismark
    n=$(ls "$REF/bismark/Bisulfite_Genome/CT_conversion/"*.bt2* "$REF/bismark/Bisulfite_Genome/GA_conversion/"*.bt2* 2>/dev/null | wc -l)
    [ "$n" -ge 12 ] || { echo "bismark index incomplete ($n bt2 files)" >&2; exit 3; }
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    simulate "$tmp/verify.fq" bisulfite
    if bismark align --genome "$REF/bismark" --path_to_bowtie2 "$B" -o "$tmp" --single_end "$tmp/verify.fq" \
         > "$tmp/align.log" 2>&1; then
      eff=$(grep -o 'Mapping efficiency:[[:space:]]*[0-9.]*' "$tmp/align.log" | tail -1 | grep -o '[0-9.]*$')
      aligned=$(grep -o 'Sequences analysed in total:[[:space:]]*[0-9]*' "$tmp/align.log" | tail -1 | grep -o '[0-9]*$')
      verify="bt2_files=$n mapping_efficiency=${eff:-?}% converted_reads=${aligned:-?}"
      awk -v e="${eff:-0}" 'BEGIN { exit (e+0 >= 50) ? 0 : 1 }' || { echo "bismark verify failed (mapping efficiency ${eff:-0}%)" >&2; exit 3; }
    else
      tail -20 "$tmp/align.log" >&2
      echo "bismark verify align failed" >&2
      exit 3
    fi
    ;;
  *) echo "unknown kind $KIND" >&2; exit 2 ;;
esac

secs=$(( $(date +%s) - start ))
bytes=$(du -sbL "$REF/$KIND" | cut -f1)
python3 - "$REF/$KIND/.index.json" <<PY
import json, sys
json.dump({"path": "$path", "tool": "$tool", "status": "done", "verify": "$verify",
           "job": "${SLURM_JOB_ID:-local}", "seconds": $secs, "bytes": $bytes}, open(sys.argv[1], "w"), indent=2)
PY
echo "done kind=$KIND seconds=$secs verify=$verify"
