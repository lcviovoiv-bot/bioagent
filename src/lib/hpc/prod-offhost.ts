/**
 * Production compute stays off the web host.
 *
 * NODE_ENV=production turns the policy on. BIOGENIUS_FORCE_TIANHE=1 turns it
 * on for a staging process whose NODE_ENV is not production. Setting
 * BIOGENIUS_FORCE_TIANHE=0 does not turn a production process back into an
 * in-process calculator.
 *
 * This module does not import the catalog (that import cycle would pull the
 * client bundle into the adapter). SKU identity lives here as plain strings.
 * GPU SKUs stay on the existing weight gate: this account has no NVIDIA
 * partition, and ft_test / mt_test must not be used as a substitute.
 */
import { isGpuWeightSku } from "@/lib/pipelines/real/gpu-weight-ids";

export class ProductionComputeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProductionComputeError";
  }
}

/** analysis.py runners that already lived in pipelines/tianhe/analysis.py. */
export const ANALYSIS_PY_RUNNER_IDS = [
  "enrichment-v1",
  "plot-pro-v1",
  "proteomics-v1",
  "multiomics-grn-v1",
  "enzyme-kinetics-v1",
  "glycoengineering-v1",
  "molbio-clone-v1",
  "scrna-seq-v1",
  "trajectory-v1",
  "cell-comm-v1",
  "flow-cyto-v1",
  "immunology-assay-v1",
  "bulk-bridge-v1",
  "chipseq-v1",
  "atac-bulk-v1",
  "mirna-seq-v1",
  "methylation-v1",
  "sc-annotation-v1",
  "sc-batch-v1",
  "spatial-tx-v1",
  "spatial-neighbors-v1",
  "spatial-stats-v1",
  "spatial-domains-v1",
  "spatial-comm-v1",
  "perturb-seq-v1",
  "spatial-deconv-v1",
  "cancer-cnv-v1",
  "enhancer-gene-v1",
  "chromatin-state-v1",
  "infercnv-v1",
  "hic-v1",
  "scatac-multiome-v1",
  "longread-v1",
  "gwas-v1",
  "wgs-v1",
  "wes-v1",
] as const;

/** Runners added in pipelines/tianhe/host_offload.py for former in-process SKUs. */
export const HOST_OFFLOAD_RUNNER_IDS = [
  "physiology-v1",
  "tf-motif-v1",
  "crispr-edit-v1",
  "bioengineering-v1",
  "tcr-bcr-v1",
  "metagenome-v1",
  "tumor-mut-pack-v1",
  "bacterial-genome-v1",
  "cell-free-tx-v1",
  "heritability-v1",
  "protocols-lookup-v1",
  "tme-immune-v1",
  "synbio-circuit-v1",
  "lab-liquid-handler-v1",
  "pathology-image-v1",
  "bioimaging-seg-v1",
  "plot-agent-v1",
  "bulk-rnaseq-v1",
  "ngs-analysis-v1",
  "st-agent-v1",
  "spatial-agent-v1",
  "sc-cellagent-v1",
  "tooluniverse-bus-v1",
  "fba-metabolic-v1",
] as const;

export const TIANHE_FASTQ_SCRIPT_ID = "bulk-rnaseq-fastq-v1";

export const SIDECAR_PIPELINE_ID = "biogenius-v1";

/**
 * Public HTTP APIs. Compute nodes have no internet, and the production host
 * must not call them either once the off-host policy is on.
 */
export const INTERNET_BLOCKED: Record<string, string> = {
  "literature-search-v1":
    "literature-search-v1 只读 PubMed E-utilities。天河计算节点没有外网，生产机也不再代为检索。没有可在集群上完成的离线文献库。",
  "database-query-v1":
    "database-query-v1 只读 UniProt、GEO、ClinVar。天河计算节点没有外网，生产机也不再代为查询。没有可在集群上完成的离线库。",
  "structure-query-v1":
    "structure-query-v1 只读 PDB 与 AlphaFold。天河计算节点没有外网，对接引擎也不在节点上。生产机不再代为查询。",
  "pharmacology-admet-v1":
    "pharmacology-admet-v1 只读 openFDA。天河计算节点没有外网，本地 ADMET 模型也未安装。生产机不再代为查询。",
};

const RUN_TASK = new Set<string>([...ANALYSIS_PY_RUNNER_IDS, ...HOST_OFFLOAD_RUNNER_IDS]);

export function productionOffHostCompute(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === "production") return true;
  return env.BIOGENIUS_FORCE_TIANHE === "1";
}

export function hasTianheRunTask(pipelineId: string): boolean {
  return RUN_TASK.has(pipelineId);
}

export function isTianheFastqScript(pipelineId: string): boolean {
  return pipelineId === TIANHE_FASTQ_SCRIPT_ID;
}

/**
 * SKUs that cannot finish on this cluster. Null means the caller may submit
 * (or, when the policy is off, keep the local/dev path). GPU weight SKUs are
 * left to gpuWeightRefusal so a real GPU partition can still be wired later
 * without inventing ft_test as a GPU queue.
 */
export function productionClusterBlocker(pipelineId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!productionOffHostCompute(env)) return null;
  return INTERNET_BLOCKED[pipelineId] ?? null;
}

/** In-process entry points throw this while the off-host policy is on. */
export function productionInProcessRefusal(pipelineId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!productionOffHostCompute(env)) return null;
  const internet = INTERNET_BLOCKED[pipelineId];
  if (internet) return internet;
  if (isGpuWeightSku(pipelineId)) {
    return (
      `${pipelineId} 的推理脚本在 pipelines/tianhe/gpu_infer.py，但当前账号只有 ft_test / mt_test，没有 NVIDIA GPU 分区，权重也不在仓库里。` +
      "生产机不加载 CUDA。不会把作业改投 CPU 队列。"
    );
  }
  if (pipelineId === SIDECAR_PIPELINE_ID) {
    return "biogenius-v1 走多智能体 sidecar，不在生产机进程里做分析计算。";
  }
  if (hasTianheRunTask(pipelineId) || isTianheFastqScript(pipelineId)) {
    return `${pipelineId} 的计算提交到天河。生产机只批准、冻结、提交、轮询和取回，不在本进程内分析。`;
  }
  return `${pipelineId} 在生产环境没有可执行的天河入口，也不会改在生产机进程内计算。`;
}
