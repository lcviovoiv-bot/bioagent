#!/bin/bash
# 天河新一代作业模板（首期不自动提交）。
# 实际命令为 yhbatch，不是通用 sbatch。登录需 VPN + SSH 私钥，只能跑在长沙侧 HPC Gateway。
# Usage (on login node): yhbatch -N 1 -n 16 -p <partition> submit_rna_seq.yhbatch.sh

#SBATCH --job-name=Zhisheng_RNASeq
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=16
#SBATCH --mem=64G
#SBATCH --time=04:00:00

TASK_ID="${1:?task id}"
TENANT_ID="${2:?tenant id}"
CONTAINER_SIF="${CONTAINER_SIF:-/home/bio_platform/images/rnaseq_pipeline_v1.0.sif}"
DATA_DIR="/scratch/jobs/${TASK_ID}"
REF_DIR="/public/ref_genomes/hg38"

echo "=== [$(date)] 智生云算 RNA-Seq ${TASK_ID} tenant=${TENANT_ID} ==="

# 天河侧请用 yhbatch 提交；singularity/apptainer 版本以中心手册为准。
singularity exec \
  --containall \
  --bind ${REF_DIR}:/ref:ro \
  --bind ${DATA_DIR}:/workspace:rw \
  ${CONTAINER_SIF} \
  bash -c "
    fastp -i /workspace/input_R1.fq.gz -I /workspace/input_R2.fq.gz \
          -o /workspace/clean_R1.fq.gz -O /workspace/clean_R2.fq.gz
    hisat2 -p 16 -x /ref/hisat2_index/genome \
           -1 /workspace/clean_R1.fq.gz -2 /workspace/clean_R2.fq.gz \
           | samtools sort -@ 16 -o /workspace/aligned.bam
    featureCounts -T 16 -a /ref/genes.gtf -o /workspace/counts.txt /workspace/aligned.bam
  "

echo "=== [$(date)] done ${TASK_ID} ==="
