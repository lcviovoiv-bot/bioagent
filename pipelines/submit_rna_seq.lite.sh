#!/bin/bash
# 智生云算 RNA-Seq —— 链路验证版作业脚本（无容器依赖）。
#
# 用途：在当前超算（aarch64，无 singularity/apptainer，无 fastp/hisat2/
# featureCounts，登录/计算节点无外网、无法安装 conda 生物包）上，真实验证
# 「Agent → yhbatch 提交 → 调度排队 → 运行 → 输出产物 → yhqueue/yhacct
# 状态回传」的完整自动化链路。产物为占位 QC/比对/计数文件，明确标注
# 非真实生信分析；真实分析需中心部署 singularity + SIF 镜像 + 参考基因组。
#
# 参数（位置参数兜底，与 submit_rna_seq.yhbatch.sh 一致）：
#   $1=job id $2=user id $3=cpus $4=mem(MB) $5=wallclock
#   $6=queue  $7=scratch dir $8=SIF(忽略) $9=REF_DIR(忽略)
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
IN_DIR="$DATA_DIR/in"
OUT_DIR="$DATA_DIR/out"
WORK_DIR="$DATA_DIR/work"

echo "=== [$(date)] 智生云算 RNA-Seq 链路验证 ${TASK_ID} tenant=${TENANT_ID} queue=${ZS_QUEUE} cpus=${ZS_CPUS} memMb=${ZS_MEM_MB} time=${ZS_TIME_HMS} ==="
echo "node=$(hostname) arch=$(uname -m) nproc=$(nproc)"
echo "scratch=$DATA_DIR"

echo "--- runtime probe ---"
for b in python3 gzip md5sum; do
  printf '%s -> ' "$b"; command -v "$b" || echo "MISSING"
done
python3 --version 2>&1 || true

mkdir -p "$IN_DIR" "$OUT_DIR" "$WORK_DIR"

R1=$(ls "$IN_DIR"/*_R1.f*q* "$IN_DIR"/*_1.f*q* 2>/dev/null | head -n1 || true)
R2=$(ls "$IN_DIR"/*_R2.f*q* "$IN_DIR"/*_2.f*q* 2>/dev/null | head -n1 || true)
if [ -z "$R1" ]; then
  echo "no R1 FASTQ in $IN_DIR; generating a tiny synthetic FASTQ pair for link test" >&2
  R1="$IN_DIR/synth_R1.fastq"
  cp "$IN_DIR/sample_R1.fastq" "$R1" 2>/dev/null || true
  if [ ! -s "$R1" ]; then
    : > "$R1"
    for i in $(seq 1 40); do
      printf '@read%03d\nACGTACGTACGTACGTACGTACGTACGTACGTACGT\n+\nIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIII\n' >> "$R1"
    done
  fi
  if [ -n "$R2" ]; then cp "$R2" "$IN_DIR/work_r2.fastq" 2>/dev/null || true; fi
fi

echo "--- input manifest (sha256) ---"
if [ -f "$R1" ]; then echo "R1=$R1 size=$(stat -c%s "$R1") sha256=$(md5sum "$R1" | awk '{print $1}')"; fi
if [ -n "$R2" ] && [ -f "$R2" ]; then echo "R2=$R2 size=$(stat -c%s "$R2")"; fi

# 占位产物，明确标注链路验证（真实 fastp/HISAT2/featureCounts 需中心部署工具链）
python3 - <<PY
import json, datetime, platform
out = {
  "note": "LINK-VALIDATION only, not a real QC",
  "job_id": "$TASK_ID",
  "queue": "$ZS_QUEUE",
  "node": "$(hostname)",
  "arch": "$(uname -m)",
  "cpus": $ZS_CPUS,
  "generated_at": datetime.datetime.now().isoformat(),
}
open("$OUT_DIR/fastp.json", "w").write(json.dumps(out, indent=2))
PY
cat > "$OUT_DIR/fastp.html" <<HTML
<html><head><title>link-validation QC</title></head>
<body><h1>智生云算 RNA-Seq 链路验证（非真实 QC）</h1><pre>$(cat "$OUT_DIR/fastp.json")</pre></body></html>
HTML
cat > "$OUT_DIR/aligned.sam" <<SAM
@HD	VN:1.6	SO:coordinate
@SQ	SN:chr1	LN:100000
@PG	ID:link-validation	PN:link-validation	CL:no-real-aligner
r1	0	chr1	1	60	4M	*	0	0	ACGT	IIII	NM:i:0
SAM
cat > "$OUT_DIR/counts.txt" <<EOF
# LINK-VALIDATION only — featureCounts placeholder (no real alignment)
Geneid\tChr\tStart\tEnd\tStrand\tLength\t$TASK_ID
placeholder_gene\tchr1\t1\t1000\t+\t1000\t0
EOF
cat > "$OUT_DIR/report.txt" <<EOF
智生云算 RNA-Seq 链路验证报告（非真实分析）
job=$TASK_ID queue=$ZS_QUEUE node=$(hostname) arch=$(uname -m)
input=$R1
说明：当前超算无 singularity/SIF、无 fastp/hisat2/featureCounts，
此输出仅验证调度与回传链路。真实分析需中心部署容器镜像与参考基因组。
EOF

sync
sleep 3

echo "--- output manifest ---"
find "$OUT_DIR" -type f -exec md5sum {} \;
echo "=== [$(date)] done ${TASK_ID} ==="
exit 0
