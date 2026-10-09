import { existsSync, readdirSync, statSync } from "fs";

/**
 * SKUs whose only honest path is a GPU plus model weights that are not in
 * this repo. Missing either one refuses the job. Seeing both still refuses:
 * LigandMPNN / BindCraft and scGPT / scFoundation inference are not wired,
 * so the process must not invent sequences or cell-type labels.
 */
export const GPU_WEIGHT_SKU_IDS = ["protein-design-v1", "sc-foundation-v1"] as const;

const WEIGHT_ENV: Record<(typeof GPU_WEIGHT_SKU_IDS)[number], string> = {
  "protein-design-v1": "BIOGENIUS_PROTEIN_DESIGN_WEIGHTS",
  "sc-foundation-v1": "BIOGENIUS_SC_FOUNDATION_WEIGHTS",
};

export function isGpuWeightSku(id: string): id is (typeof GPU_WEIGHT_SKU_IDS)[number] {
  return id === "protein-design-v1" || id === "sc-foundation-v1";
}

function subject(id: (typeof GPU_WEIGHT_SKU_IDS)[number]): { name: string; tools: string } {
  if (id === "protein-design-v1") {
    return { name: "蛋白设计", tools: "LigandMPNN / BindCraft" };
  }
  return { name: "单细胞基础模型注释", tools: "scGPT / scFoundation / Geneformer" };
}

/** Operator must name a real device. An empty or cpu mask is not a GPU. */
export function gpuDeviceReady(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.BIOGENIUS_GPU_PRESENT !== "1") return false;
  const devices = (env.CUDA_VISIBLE_DEVICES || env.BIOGENIUS_GPU_DEVICES || "").trim();
  if (!devices || /^(none|cpu|void|-1)$/i.test(devices)) return false;
  return true;
}

export function weightsReady(
  id: (typeof GPU_WEIGHT_SKU_IDS)[number],
  env: NodeJS.ProcessEnv = process.env,
): { ok: boolean; detail: string } {
  const key = WEIGHT_ENV[id];
  const raw = (env[key] || "").trim();
  if (!raw) return { ok: false, detail: `未设置 ${key}（${subject(id).tools} 权重未随仓库捆绑）` };
  if (!existsSync(raw)) return { ok: false, detail: `${key} 指向的路径不存在` };
  let info: ReturnType<typeof statSync>;
  try {
    info = statSync(raw);
  } catch {
    return { ok: false, detail: `${key} 无法读取` };
  }
  if (info.isFile()) {
    if (info.size <= 0) return { ok: false, detail: `${key} 指向空文件` };
    return { ok: true, detail: raw };
  }
  if (info.isDirectory()) {
    const entries = readdirSync(raw).filter((name) => name && !name.startsWith("."));
    if (!entries.length) return { ok: false, detail: `${key} 目录是空的` };
    return { ok: true, detail: raw };
  }
  return { ok: false, detail: `${key} 不是权重文件或目录` };
}

/** Null when the SKU is not in this gate. Otherwise a refusal; there is no success path. */
export function gpuWeightRefusal(id: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!isGpuWeightSku(id)) return null;
  const { name, tools } = subject(id);
  const gpu = gpuDeviceReady(env);
  const weights = weightsReady(id, env);
  if (!gpu || !weights.ok) {
    const missing: string[] = [];
    if (!gpu) {
      missing.push("GPU（生产机没有 GPU；需要 BIOGENIUS_GPU_PRESENT=1 且 CUDA_VISIBLE_DEVICES 为具体设备）");
    }
    if (!weights.ok) missing.push(weights.detail);
    return `${name}（${id}）需要 GPU 与 ${tools} 权重，当前缺少：${missing.join("；")}。拒绝执行，不返回占位结果。`;
  }
  return `${name}（${id}）已看到 GPU 与权重路径，但 ${tools} 推理未接入本进程。拒绝执行，不返回占位结果。`;
}
