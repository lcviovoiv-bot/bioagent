#!/bin/bash
# 天河新一代作业模板（首期不自动提交；接口预留 ≠ 已对接）。
# 实际命令为 yhbatch，不是通用 sbatch。登录需 VPN + SSH 私钥，只能跑在长沙侧 HPC Gateway。
# 用户从不 SSH。平台账号提交。
#
# 环境变量（由 TianheYhAdapter / 计划写入，禁止写死全租户 16 核 64G 4h）：
#   ZS_USER_ID ZS_JOB_ID ZS_CPUS ZS_MEM_MB ZS_TIME_HMS ZS_QUEUE
#   CONTAINER_SIF  REF_DIR
# scratch：/scratch/zhisheng/{userId}/{jobId}/{in,out,work}
#
# Usage (on login node, after HIS is actually connected):
#   yhbatch -N 1 -n "${ZS_CPUS}" -p "${ZS_QUEUE}" pipelines/submit_rna_seq.yhbatch.sh

set -euo pipefail

# 位置参数兜底（Agent 提交时显式传入，不依赖 yhbatch 是否 export 环境变量）：
#   $1 = job id, $2 = user id, $3 = cpus, $4 = mem Mb, $5 = wallclock,
#   $6 = queue, $7 = scratch dir, $8 = SIF, $9 = reference dir
ZS_USER_ID="${ZS_USER_ID:-${2:-}}"
ZS_JOB_ID="${ZS_JOB_ID:-${1:-}}"
ZS_CPUS="${ZS_CPUS:-${3:-8}}"
ZS_MEM_MB="${ZS_MEM_MB:-${4:-16384}}"
ZS_TIME_HMS="${ZS_TIME_HMS:-${5:-01:00:00}}"
ZS_QUEUE="${ZS_QUEUE:-${6:-ft_test}}"
TASK_ID="${ZS_JOB_ID:?job id}"
TENANT_ID="${ZS_USER_ID:?user id}"

DATA_DIR="${ZS_SCRATCH_DIR:-${7:-${ZS_SCRATCH_ROOT:-/scratch/zhisheng}/${TENANT_ID}/${TASK_ID}}}"
CONTAINER_SIF="${CONTAINER_SIF:-${8:-/home/bio_platform/images/rnaseq_pipeline_v1.0.sif}}"
REF_DIR="${REF_DIR:-${9:-/public/ref_genomes/mm10}}"

echo "=== [$(date)] 智生云算 RNA-Seq ${TASK_ID} tenant=${TENANT_ID} queue=${ZS_QUEUE} cpus=${ZS_CPUS} memMb=${ZS_MEM_MB} time=${ZS_TIME_HMS} ==="
echo "scratch=${DATA_DIR} (in/out/work)  本脚本只有在 yhbatch 真提交后才会在超算跑；仓库里执行它不等于已对接天河。"

# 锁定计划生成的分析脚本。由适配器以 ZS_ANALYSIS_SCRIPT 传入，不占用 $3（$3 仍是 CPU 兜底）。
run_locked_analysis() {
  if [[ -n "${ZS_ANALYSIS_SCRIPT:-}" && -f "${ZS_ANALYSIS_SCRIPT}" ]]; then
    echo "=== running analysis script ${ZS_ANALYSIS_SCRIPT} ==="
    python3 "${ZS_ANALYSIS_SCRIPT}"
  fi
}

# 没有 FASTQ 时 RNA-seq 容器无输入。若已带上分析脚本，直接跑脚本并成功退出。
shopt -s nullglob
host_r1=(${DATA_DIR}/in/*_R1.f*q* ${DATA_DIR}/in/*_1.f*q*)
if [[ ${#host_r1[@]} -eq 0 && -n "${ZS_ANALYSIS_SCRIPT:-}" && -f "${ZS_ANALYSIS_SCRIPT}" ]]; then
  run_locked_analysis
  echo "=== [$(date)] done ${TASK_ID} (analysis script, no FASTQ) ==="
  exit 0
fi

# 天河侧请用 yhbatch 提交；singularity/apptainer 版本以中心手册为准。
singularity exec \
  --containall \
  --bind ${REF_DIR}:/ref:ro \
  --bind ${DATA_DIR}:/workspace:rw \
  ${CONTAINER_SIF} \
  bash -c "
    set -euo pipefail
    CPUS=${ZS_CPUS}
    R1=\$(ls /workspace/in/*_R1.f*q* /workspace/in/*_1.f*q* 2>/dev/null | head -n1 || true)
    R2=\$(ls /workspace/in/*_R2.f*q* /workspace/in/*_2.f*q* 2>/dev/null | head -n1 || true)
    if [[ -z \"\$R1\" ]]; then
      echo 'no FASTQ in scratch in/' >&2
      exit 1
    fi
    mkdir -p /workspace/work /workspace/out
    if [[ -n \"\$R2\" ]]; then
      fastp -i \"\$R1\" -I \"\$R2\" \
            -o /workspace/work/clean_R1.fq.gz -O /workspace/work/clean_R2.fq.gz \
            -j /workspace/out/fastp.json -h /workspace/out/fastp.html
      hisat2 -p \$CPUS -x /ref/hisat2_index/genome \
             -1 /workspace/work/clean_R1.fq.gz -2 /workspace/work/clean_R2.fq.gz \
             | samtools sort -@ \$CPUS -o /workspace/work/aligned.bam
    else
      fastp -i \"\$R1\" -o /workspace/work/clean_R1.fq.gz \
            -j /workspace/out/fastp.json -h /workspace/out/fastp.html
      hisat2 -p \$CPUS -x /ref/hisat2_index/genome -U /workspace/work/clean_R1.fq.gz \
             | samtools sort -@ \$CPUS -o /workspace/work/aligned.bam
    fi
    featureCounts -T \$CPUS -a /ref/genes.gtf -o /workspace/out/counts.txt /workspace/work/aligned.bam
  "

run_locked_analysis

echo "=== [$(date)] done ${TASK_ID} ==="
