#!/usr/bin/env bash
# 本地等价于 pipelines/submit_rna_seq.yhbatch.sh：fastp → HISAT2 → featureCounts。
# 不是天河、不是 yhbatch。缺工具或索引时 exit 2，由 Node lite 路径接棒。
set -euo pipefail

WORK="${1:?workDir}"
CPUS="${ZS_CPUS:-4}"
IN="$WORK/in"
OUT="$WORK/out"
WORKDIR="$WORK/work"
mkdir -p "$OUT" "$WORKDIR"

echo "[local-fastq] NOT Tianhe / NOT yhbatch  work=$WORK cpus=$CPUS"

if ! command -v fastp >/dev/null 2>&1 || ! command -v hisat2 >/dev/null 2>&1 || ! command -v featureCounts >/dev/null 2>&1 || ! command -v samtools >/dev/null 2>&1; then
  echo "[local-fastq] missing fastp/hisat2/samtools/featureCounts" >&2
  exit 2
fi
if [[ -z "${HISAT2_INDEX:-}" || -z "${RNASEQ_GTF:-}" ]]; then
  echo "[local-fastq] HISAT2_INDEX or RNASEQ_GTF unset" >&2
  exit 2
fi

R1="$(ls "$IN"/*_R1.f*q* "$IN"/*_1.f*q* 2>/dev/null | head -n1 || true)"
R2="$(ls "$IN"/*_R2.f*q* "$IN"/*_2.f*q* 2>/dev/null | head -n1 || true)"
if [[ -z "$R1" ]]; then
  R1="$(ls "$IN"/*.f*q* 2>/dev/null | head -n1 || true)"
fi
if [[ -z "$R1" ]]; then
  echo "[local-fastq] no FASTQ in $IN" >&2
  exit 2
fi

CLEAN1="$WORKDIR/clean_R1.fq.gz"
CLEAN2="$WORKDIR/clean_R2.fq.gz"
if [[ -n "$R2" ]]; then
  fastp -i "$R1" -I "$R2" -o "$CLEAN1" -O "$CLEAN2" -j "$OUT/fastp.json" -h "$OUT/fastp.html"
  hisat2 -p "$CPUS" -x "$HISAT2_INDEX" -1 "$CLEAN1" -2 "$CLEAN2" | samtools sort -@ "$CPUS" -o "$WORKDIR/aligned.bam"
else
  fastp -i "$R1" -o "$CLEAN1" -j "$OUT/fastp.json" -h "$OUT/fastp.html"
  hisat2 -p "$CPUS" -x "$HISAT2_INDEX" -U "$CLEAN1" | samtools sort -@ "$CPUS" -o "$WORKDIR/aligned.bam"
fi
featureCounts -T "$CPUS" -a "$RNASEQ_GTF" -o "$OUT/counts.txt" "$WORKDIR/aligned.bam"
echo "[local-fastq] tools path done"
