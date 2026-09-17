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

ZS_USER_ID="${ZS_USER_ID:-${2:-}}"
ZS_JOB_ID="${ZS_JOB_ID:-${1:-}}"
ZS_CPUS="${ZS_CPUS:-8}"
ZS_MEM_MB="${ZS_MEM_MB:-16384}"
ZS_TIME_HMS="${ZS_TIME_HMS:-01:00:00}"
ZS_QUEUE="${ZS_QUEUE:-ft_test}"
TASK_ID="${ZS_JOB_ID:?job id}"
TENANT_ID="${ZS_USER_ID:?user id}"

CONTAINER_SIF="${CONTAINER_SIF:-/home/bio_platform/images/rnaseq_pipeline_v1.0.sif}"
DATA_DIR="/scratch/zhisheng/${TENANT_ID}/${TASK_ID}"
REF_DIR="${REF_DIR:-/public/ref_genomes/mm10}"

echo "=== [$(date)] 智生云算 RNA-Seq ${TASK_ID} tenant=${TENANT_ID} queue=${ZS_QUEUE} cpus=${ZS_CPUS} memMb=${ZS_MEM_MB} time=${ZS_TIME_HMS} ==="
echo "scratch=${DATA_DIR} (in/out/work)  本脚本只有在 yhbatch 真提交后才会在超算跑；仓库里执行它不等于已对接天河。"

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

echo "=== [$(date)] done ${TASK_ID} ==="
