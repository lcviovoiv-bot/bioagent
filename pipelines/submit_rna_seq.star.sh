#!/bin/bash
# 智生云算 RNA-Seq 全流程（真实工具版，module/PATH 方式，无容器依赖）。
#
# 使用中心已安装的真实工具：STAR 2.7.10b + samtools 1.18 + featureCounts 2.0.3。
# REF_DIR 指向含 star_index/ 与 genes.gtf 的参考目录（Agent 环境变量传入，$9 兜底）。
#
# 参数（位置参数兜底，与 submit_rna_seq.yhbatch.sh 一致）：
#   $1=job id $2=user id $3=cpus $4=mem(MB) $5=wallclock
#   $6=queue  $7=scratch dir $8=SIF(忽略) $9=REF_DIR
set -euo pipefail

ZS_USER_ID="${ZS_USER_ID:-${2:-}}"
ZS_JOB_ID="${ZS_JOB_ID:-${1:-}}"
ZS_CPUS="${ZS_CPUS:-${3:-8}}"
ZS_MEM_MB="${ZS_MEM_MB:-${4:-16384}}"
ZS_TIME_HMS="${ZS_TIME_HMS:-${5:-01:00:00}}"
ZS_QUEUE="${ZS_QUEUE:-${6:-ft_test}}"
TASK_ID="${ZS_JOB_ID:?job id}"
TENANT_ID="${ZS_USER_ID:?user id}"

DATA_DIR="${ZS_SCRATCH_DIR:-${7:-${ZS_SCRATCH_ROOT:-/vol8/home/hnyy_lc/zhisheng-test}/${TENANT_ID}/${TASK_ID}}}"
REF_DIR="${REF_DIR:-${9:-/vol8/home/hnyy_lc/zhisheng-test/ref}}"
IN_DIR="$DATA_DIR/in"
OUT_DIR="$DATA_DIR/out"
WORK_DIR="$DATA_DIR/work"

# 中心已安装工具绝对路径（不依赖 module 登录环境）
STAR="${STAR:-/vol8/appsoftware/STAR/STAR-2.7.10b/source/bin/STAR}"
SAMTOOLS="${SAMTOOLS:-/vol8/appsoftware/samtools-1.18/samtools/bin/samtools}"
FEATURECOUNTS="${FEATURECOUNTS:-/vol8/appsoftware/featureCounts/subread-2.0.3-source/bin/featureCounts}"
FASTP="${FASTP:-fastp}"
FASTQC="${FASTQC:-fastqc}"
QC_PYTHON="${BIOGENIUS_QC_PYTHON:-python3}"
QC_HELPER="${BIOGENIUS_QC_HELPER:-/vol8/home/hnyy_lc/biogenius-agent/scripts/summarize_fastq_qc.py}"
# samtools 依赖中心共享盘上的 libcurl（计算节点系统库缺少），通过用户可写目录加载
LOCAL_LIBS=/vol8/home/hnyy_lc/zhisheng-test/libs
export LD_LIBRARY_PATH="${LOCAL_LIBS}:${LD_LIBRARY_PATH:-}"

echo "=== [$(date)] 智生云算 RNA-Seq 真实分析 ${TASK_ID} tenant=${TENANT_ID} queue=${ZS_QUEUE} cpus=${ZS_CPUS} memMb=${ZS_MEM_MB} time=${ZS_TIME_HMS} ==="
echo "node=$(hostname) arch=$(uname -m) nproc=$(nproc)"
echo "scratch=$DATA_DIR ref=$REF_DIR"

mkdir -p "$IN_DIR" "$OUT_DIR" "$WORK_DIR"

R1=$(ls "$IN_DIR"/*_R1.f*q* "$IN_DIR"/*_1.f*q* 2>/dev/null | head -n1 || true)
R2=$(ls "$IN_DIR"/*_R2.f*q* "$IN_DIR"/*_2.f*q* 2>/dev/null | head -n1 || true)
if [ -z "$R1" ]; then
  echo "no R1 FASTQ in $IN_DIR" >&2
  exit 1
fi

echo "--- input manifest ---"
for f in "$R1" "$R2"; do
  if [ -n "$f" ] && [ -f "$f" ]; then echo "$f size=$(stat -c%s "$f") sha256=$(sha256sum "$f" | awk '{print $1}')"; fi
done

echo "--- 1. mandatory quality control and cleaning ---"
if ! command -v "$FASTP" >/dev/null 2>&1 || ! command -v "$FASTQC" >/dev/null 2>&1; then
  echo "fastp and FastQC are required for user FASTQ data; refusing to skip cleaning" >&2
  exit 1
fi
if [ ! -f "$QC_HELPER" ]; then
  echo "missing QC summary helper: $QC_HELPER" >&2
  exit 1
fi

mkdir -p "$OUT_DIR/fastqc_raw" "$OUT_DIR/fastqc_clean" "$OUT_DIR/processed"
RAW_READS=("$R1")
if [ -n "$R2" ] && [ -f "$R2" ]; then RAW_READS+=("$R2"); fi
"$FASTQC" -t "$ZS_CPUS" -o "$OUT_DIR/fastqc_raw" "${RAW_READS[@]}"

R1C="$WORK_DIR/clean_R1.fq.gz"
R2C=""
if [ -n "$R2" ] && [ -f "$R2" ]; then
  R2C="$WORK_DIR/clean_R2.fq.gz"
  "$FASTP" -w "$ZS_CPUS" -i "$R1" -I "$R2" -o "$R1C" -O "$R2C" \
    --detect_adapter_for_pe --cut_tail --cut_window_size 4 --cut_mean_quality 20 --length_required 36 \
    -j "$OUT_DIR/fastp.json" -h "$OUT_DIR/fastp.html"
else
  "$FASTP" -w "$ZS_CPUS" -i "$R1" -o "$R1C" \
    --cut_tail --cut_window_size 4 --cut_mean_quality 20 --length_required 36 \
    -j "$OUT_DIR/fastp.json" -h "$OUT_DIR/fastp.html"
fi
test -s "$R1C"
if [ -n "$R2C" ]; then test -s "$R2C"; fi

CLEAN_READS=("$R1C")
if [ -n "$R2C" ]; then CLEAN_READS+=("$R2C"); fi
"$FASTQC" -t "$ZS_CPUS" -o "$OUT_DIR/fastqc_clean" "${CLEAN_READS[@]}"
"$QC_PYTHON" "$QC_HELPER" --before "${RAW_READS[@]}" --after "${CLEAN_READS[@]}" --out-dir "$OUT_DIR"
cp "$R1C" "$OUT_DIR/processed/clean_R1.fq.gz"
if [ -n "$R2C" ]; then cp "$R2C" "$OUT_DIR/processed/clean_R2.fq.gz"; fi

echo "--- 2. align with STAR ---"
if [ -n "$R2C" ]; then
  "$STAR" --genomeDir "$REF_DIR/star_index" \
    --readFilesIn "$R1C" "$R2C" \
    --readFilesCommand zcat \
    --runThreadN "$ZS_CPUS" \
    --outSAMtype BAM Unsorted \
    --outFileNamePrefix "$WORK_DIR/star." \
    --outSAMstrandField intronMotif \
    > "$OUT_DIR/star.log" 2>&1
else
  "$STAR" --genomeDir "$REF_DIR/star_index" \
    --readFilesIn "$R1C" \
    --readFilesCommand zcat \
    --runThreadN "$ZS_CPUS" \
    --outSAMtype BAM Unsorted \
    --outFileNamePrefix "$WORK_DIR/star." \
    --outSAMstrandField intronMotif \
    > "$OUT_DIR/star.log" 2>&1
fi
echo "STAR done; log tail:"; tail -8 "$OUT_DIR/star.log"

echo "--- 3. sort BAM ---"
"$SAMTOOLS" sort -@ "$ZS_CPUS" -o "$WORK_DIR/aligned.bam" "$WORK_DIR/star.Aligned.out.bam"
echo "--- 4. index BAM ---"
"$SAMTOOLS" index "$WORK_DIR/aligned.bam"
echo "--- 5. count with featureCounts ---"
FEATURECOUNTS_PAIR_ARGS=()
if [ -n "$R2C" ]; then
  FEATURECOUNTS_PAIR_ARGS=(-p --countReadPairs)
fi
# Minimal references (e.g. the plasmid GTF used for the demo data) annotate a
# single `gene` line and no `exon`. Counting with -t exon then yields an empty
# matrix — fall back to the feature the GTF actually declares.
GTF_FEATURE="exon"
if ! awk -F'\t' '$3=="exon"{found=1} END{exit !found}' "$REF_DIR/genes.gtf"; then
  GTF_FEATURE="gene"
  echo "genes.gtf has no exon rows; counting with -t gene"
fi
"$FEATURECOUNTS" -T "$ZS_CPUS" "${FEATURECOUNTS_PAIR_ARGS[@]}" -t "$GTF_FEATURE" -g gene_id \
  -a "$REF_DIR/genes.gtf" \
  -o "$OUT_DIR/counts.txt" \
  "$WORK_DIR/aligned.bam" > "$OUT_DIR/featurecounts.log" 2>&1

echo "--- alignment summary ---"
grep -E "Number of input reads|Uniquely mapped|Unmapped" "$WORK_DIR/star.Log.final.out" 2>/dev/null | head -10 || true

echo "--- output manifest ---"
find "$OUT_DIR" "$WORK_DIR" -type f \( -name "*.txt" -o -name "*.tsv" -o -name "*.log" -o -name "*.bam*" -o -name "*.html" -o -name "*.json" -o -name "*.svg" -o -name "*.zip" \) -exec sha256sum {} \;

echo "--- counts preview ---"
head -8 "$OUT_DIR/counts.txt" 2>/dev/null || true

echo "=== [$(date)] done ${TASK_ID} ==="
exit 0
