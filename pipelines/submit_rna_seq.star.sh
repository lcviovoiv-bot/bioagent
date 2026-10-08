#!/bin/bash
# 智生云算 RNA-Seq 全流程（真实工具版，module/PATH 方式，无容器依赖）。
#
# 使用中心已安装的真实工具：STAR 2.7.10b + samtools 1.18 + featureCounts 2.0.3。
# 参考不是写死的大肠杆菌。物种与版本来自 ZS_SPECIES / ZS_GENOME_BUILD、
# $10/$11，以及 scratch/code/genome.json。解析脚本读取
# $ZS_REF_ROOT/<species>/<build>/manifest.json 里的 star 与 gtf。
# 索引缺失时非 0 退出，并写入 out/task.log，不会偷偷改用 K-12。
#
# 参数（位置参数兜底，与 submit_rna_seq.yhbatch.sh 一致）：
#   $1=job id $2=user id $3=cpus $4=mem(MB) $5=wallclock
#   $6=queue  $7=scratch dir $8=SIF(忽略) $9=ref root
#   $10=species $11=genome build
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
export ZS_REF_ROOT="${ZS_REF_ROOT:-${REF_DIR:-${9:-/vol8/home/hnyy_lc/zhisheng-test/ref}}}"
export ZS_SPECIES="${ZS_SPECIES:-${10:-}}"
export ZS_GENOME_BUILD="${ZS_GENOME_BUILD:-${11:-}}"
export ZS_SCRATCH_DIR="$DATA_DIR"
IN_DIR="$DATA_DIR/in"
OUT_DIR="$DATA_DIR/out"
WORK_DIR="$DATA_DIR/work"
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
RESOLVER="${BIOGENIUS_REF_RESOLVER:-$SCRIPT_DIR/tianhe/reference.py}"

mkdir -p "$IN_DIR" "$OUT_DIR" "$WORK_DIR"
touch "$OUT_DIR/task.log"
# 站点验收要 out/task.log。从这里开始，stdout/stderr 都进该文件（含参考缺失）。
exec > >(tee -a "$OUT_DIR/task.log") 2>&1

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
echo "scratch=$DATA_DIR ref_root=$ZS_REF_ROOT species=${ZS_SPECIES:-from-genome.json} build=${ZS_GENOME_BUILD:-from-genome.json}"

if [[ ! -f "$RESOLVER" ]]; then
  echo "缺少参考解析脚本：$RESOLVER" >&2
  exit 1
fi
if ! resolved=$(python3 "$RESOLVER" --data-dir "$DATA_DIR" --format shell); then
  echo "参考基因组解析失败，见上方信息。作业停止，不会改用大肠杆菌索引。" >&2
  exit 1
fi
# shellcheck disable=SC1090
eval "$resolved"
echo "STAR genomeDir=$STAR_GENOME"
echo "GTF=$GTF"
if [[ "${ZS_RESOLVE_ONLY:-}" == "1" ]]; then
  echo "ZS_RESOLVE_ONLY=1，解析完成后退出"
  exit 0
fi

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
  # SRR390728 is human 36 bp. length_required 36 drops a read that loses one base.
  "$FASTP" -w "$ZS_CPUS" -i "$R1" -I "$R2" -o "$R1C" -O "$R2C" \
    --detect_adapter_for_pe --cut_tail --cut_window_size 4 --cut_mean_quality 20 --length_required 20 \
    -j "$OUT_DIR/fastp.json" -h "$OUT_DIR/fastp.html"
else
  "$FASTP" -w "$ZS_CPUS" -i "$R1" -o "$R1C" \
    --cut_tail --cut_window_size 4 --cut_mean_quality 20 --length_required 20 \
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
  "$STAR" --genomeDir "$STAR_GENOME" \
    --readFilesIn "$R1C" "$R2C" \
    --readFilesCommand zcat \
    --runThreadN "$ZS_CPUS" \
    --outSAMtype BAM Unsorted \
    --outFileNamePrefix "$WORK_DIR/star." \
    --outSAMstrandField intronMotif \
    > "$OUT_DIR/star.log" 2>&1
else
  "$STAR" --genomeDir "$STAR_GENOME" \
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
if ! awk -F'\t' '$3=="exon"{found=1} END{exit !found}' "$GTF"; then
  GTF_FEATURE="gene"
  echo "GTF has no exon rows; counting with -t gene"
fi
"$FEATURECOUNTS" -T "$ZS_CPUS" "${FEATURECOUNTS_PAIR_ARGS[@]}" -t "$GTF_FEATURE" -g gene_id \
  -a "$GTF" \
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
