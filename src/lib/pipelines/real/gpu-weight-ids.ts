/**
 * Client-safe identity for SKUs that need a GPU plus model weights that are
 * not in this repo. Catalog and formalUse import this file.
 *
 * Filesystem inspection lives in gpu-weights.ts. That module uses Node `fs`
 * and must stay off the client graph (catalog.ts → Workbench).
 *
 * A success path exists only when the server sees a GPU target and a weight
 * path, then a real LigandMPNN / BindCraft / ProteinMPNN or sc foundation
 * program writes the outputs. This file cannot see the filesystem, so it
 * does not decide that the job succeeded.
 */

export const GPU_WEIGHT_SKU_IDS = ["protein-design-v1", "sc-foundation-v1"] as const;

export type GpuWeightSkuId = (typeof GPU_WEIGHT_SKU_IDS)[number];

export const GPU_WEIGHT_ENV: Record<GpuWeightSkuId, string> = {
  "protein-design-v1": "BIOGENIUS_PROTEIN_DESIGN_WEIGHTS",
  "sc-foundation-v1": "BIOGENIUS_SC_FOUNDATION_WEIGHTS",
};

/** CPU partitions on the current Tianhe account. GPU jobs must not land here. */
const NOT_GPU_PARTITIONS = new Set([
  "ft_test",
  "mt_test",
  "normal",
  "debug",
  "cpu",
  "bio",
  "hpc_test",
  "local",
  "none",
]);

export function isGpuWeightSku(id: string): id is GpuWeightSkuId {
  return id === "protein-design-v1" || id === "sc-foundation-v1";
}

export function gpuWeightSubject(id: GpuWeightSkuId): { name: string; tools: string } {
  if (id === "protein-design-v1") {
    return { name: "蛋白设计", tools: "LigandMPNN / BindCraft / ProteinMPNN" };
  }
  return { name: "单细胞基础模型注释", tools: "scGPT / scFoundation / Geneformer" };
}

/** Operator named a device. An empty or cpu mask is not a GPU. */
export function gpuDeviceReady(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.BIOGENIUS_GPU_PRESENT !== "1") return false;
  const devices = (env.CUDA_VISIBLE_DEVICES || env.BIOGENIUS_GPU_DEVICES || "").trim();
  if (!devices || /^(none|cpu|void|-1)$/i.test(devices)) return false;
  return true;
}

/**
 * The Next.js host is about 1.9 GB and must not load CUDA weights unless an
 * operator sets BIOGENIUS_GPU_IN_PROCESS=1 on a machine that can hold them.
 */
export function localProcessCanHoldCuda(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BIOGENIUS_GPU_IN_PROCESS === "1" && gpuDeviceReady(env);
}

export function readTianheGpuQueue(env: NodeJS.ProcessEnv = process.env): { queue: string | null; error: string | null } {
  const raw = (env.BIOGENIUS_TIANHE_GPU_QUEUE || "").trim();
  if (!raw) return { queue: null, error: null };
  if (NOT_GPU_PARTITIONS.has(raw)) {
    return {
      queue: null,
      error: `BIOGENIUS_TIANHE_GPU_QUEUE=${raw} 不是 GPU 分区。不会把作业改投 ft_test 或 mt_test`,
    };
  }
  return { queue: raw, error: null };
}

/** Env snapshot staged as code/gpu.json. yhbatch does not always forward the submit environment. */
export function gpuJobEnvSnapshot(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const keys = [
    "BIOGENIUS_GPU_PRESENT",
    "CUDA_VISIBLE_DEVICES",
    "BIOGENIUS_GPU_DEVICES",
    "BIOGENIUS_GPU_IN_PROCESS",
    "BIOGENIUS_TIANHE_GPU_QUEUE",
    "BIOGENIUS_TIANHE_GPU_GRES",
    "BIOGENIUS_PROTEIN_DESIGN_WEIGHTS",
    "BIOGENIUS_SC_FOUNDATION_WEIGHTS",
    "BIOGENIUS_LIGANDMPNN",
    "BIOGENIUS_BINDCRAFT",
    "BIOGENIUS_BINDCRAFT_SETTINGS",
    "BIOGENIUS_BINDCRAFT_FILTERS",
    "BIOGENIUS_BINDCRAFT_ADVANCED",
    "BIOGENIUS_BINDCRAFT_CLI",
    "BIOGENIUS_BINDCRAFT_CHAINS",
    "BIOGENIUS_BINDCRAFT_LENGTHS",
    "BIOGENIUS_BINDCRAFT_NUM_DESIGNS",
    "BIOGENIUS_PROTEIN_MPNN",
    "BIOGENIUS_PROTEIN_DESIGN_TOOL",
    "BIOGENIUS_LIGANDMPNN_BATCHES",
    "BIOGENIUS_SC_FOUNDATION",
    "BIOGENIUS_SC_FOUNDATION_TASK",
    "BIOGENIUS_GPU_INFER_TIMEOUT_SEC",
  ];
  const out: Record<string, string> = {};
  for (const key of keys) {
    const value = (env[key] || "").trim();
    if (value) out[key] = value;
  }
  return out;
}

/**
 * Shown by the client catalog. It does not stat weight paths and it does not
 * block submit: the server gate in gpu-weights.ts does that.
 */
export function gpuWeightCatalogRefusal(id: string): string | null {
  if (!isGpuWeightSku(id)) return null;
  const { name, tools } = gpuWeightSubject(id);
  return `${name}（${id}）需要 GPU（BIOGENIUS_GPU_PRESENT=1）与 ${tools} 权重。缺 GPU、权重或推理程序时拒绝执行，不返回占位结果。`;
}

/** In-process runner must not start CUDA on the production host. */
export function localCudaHoldRefusal(id: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!isGpuWeightSku(id) || localProcessCanHoldCuda(env)) return null;
  const { name } = gpuWeightSubject(id);
  const gpu = readTianheGpuQueue(env);
  const queue = gpu.queue
    ? `已设置 BIOGENIUS_TIANHE_GPU_QUEUE=${gpu.queue}，应由天河适配器提交，而不是在本进程里加载模型。`
    : "未设置 BIOGENIUS_TIANHE_GPU_QUEUE。";
  const invalid = gpu.error ? `${gpu.error}。` : "";
  return `${name}（${id}）的本进程不能加载 CUDA（生产机约 1.9 GB；只有 BIOGENIUS_GPU_IN_PROCESS=1 且设备可见时才在本机启动推理）。${queue}${invalid}请把作业交到天河 GPU 分区，不要改投 ft_test。拒绝执行，不返回占位结果。`;
}
